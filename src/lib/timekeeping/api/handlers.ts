// Public API (v1) — the one function BlueStep hosts: handleApiRequest(request, deps) -> response.
//
// For every call, in this order: find the route, check the bearer token, load the client (must be active and from the
// token's community), count the request against the client's rate limit, check the scope, run the route against the
// token's community only, and write one audit entry no matter how it ended.

import { sha256Hex } from '../payroll.ts'
import { PAY_CODES } from '../types.ts'
import type { CodeTotals } from '../types.ts'
import { base64url, fromBase64url, constantTimeEqual, hmacHex, issueToken, parseBasicAuth, TOKEN_LIFETIME_SECONDS, verifySecret, verifyToken } from './auth.ts'
import { buildOpenApi } from './openapi.ts'
import { matchRoute, ROUTES } from './routes.ts'
import type { RouteDef } from './routes.ts'
import type { ApiStore } from './store.ts'
import { API_PREFIX, ALL_SCOPES } from './types.ts'
import type { ApiAdjustment, ApiClient, ApiEmployee, ApiRequest, ApiResponse, Scope } from './types.ts'

export interface ApiDeps {
  store: ApiStore
  /** The secret that signs tokens and cursors. Server-side only. */
  signingKey: string
  /** Epoch milliseconds. */
  now(): number
  /** Makes a request id. Defaults to a random one. */
  newRequestId?(): string
}

export const DEFAULT_LIMIT = 50
export const MAX_LIMIT = 200
/** Token requests per client id per minute (slows password guessing). */
export const TOKEN_REQUESTS_PER_MINUTE = 20

class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly headers: Record<string, string>

  constructor(status: number, code: string, message: string, headers: Record<string, string> = {}) {
    super(message)
    this.status = status
    this.code = code
    this.headers = headers
  }
}

const fail = (status: number, code: string, message: string, headers?: Record<string, string>): never => {
  throw new ApiError(status, code, message, headers)
}

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString())

const lowerHeaders = (h: Record<string, string> | undefined): Record<string, string> => Object.fromEntries(Object.entries(h ?? {}).map(([k, v]) => [k.toLowerCase(), v]))

const codesList = (t: CodeTotals): Array<{ code: string; hours: number; amount: number }> => PAY_CODES.filter((c) => t[c]).map((c) => ({ code: c, hours: t[c]!.hours, amount: t[c]!.amount }))

// ---------------------------------------------------------------- paging

interface CursorPayload {
  r: string
  c: string
  k: string
}

async function makeCursor(p: CursorPayload, key: string): Promise<string> {
  const body = base64url(new TextEncoder().encode(JSON.stringify(p)))
  return `${body}.${(await hmacHex(key, `cursor.${body}`)).slice(0, 24)}`
}

async function readCursor(cursor: string, key: string, route: RouteDef, communityId: string): Promise<string> {
  const bad = () => fail(400, 'invalid_cursor', 'That cursor is not valid. Use the next_cursor from the previous page exactly as given.')
  const [body, sig] = cursor.split('.')
  if (!body || !sig) return bad()
  if (!constantTimeEqual((await hmacHex(key, `cursor.${body}`)).slice(0, 24), sig)) return bad()
  const raw = fromBase64url(body)
  if (!raw) return bad()
  let p: CursorPayload
  try {
    p = JSON.parse(new TextDecoder().decode(raw)) as CursorPayload
  } catch {
    return bad()
  }
  // A cursor only works for the route and community it was made for.
  if (p.r !== route.id || p.c !== communityId || typeof p.k !== 'string') return bad()
  return p.k
}

function readLimit(query: Record<string, string>): number {
  if (query.limit === undefined || query.limit === '') return DEFAULT_LIMIT
  if (!/^\d+$/.test(query.limit)) return fail(400, 'invalid_limit', `limit must be a whole number from 1 to ${MAX_LIMIT}.`)
  const n = Number(query.limit)
  if (n < 1 || n > MAX_LIMIT) return fail(400, 'invalid_limit', `limit must be a whole number from 1 to ${MAX_LIMIT}.`)
  return n
}

/** Stable keyset paging: items are sorted by a string key; the cursor is the last key returned. */
async function paginate<T>(items: T[], keyOf: (t: T) => string, ctx: Ctx): Promise<{ page: T[]; next: string | null }> {
  const limit = readLimit(ctx.query)
  const sorted = [...items].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0))
  let start = 0
  if (ctx.query.cursor) {
    const after = await readCursor(ctx.query.cursor, ctx.deps.signingKey, ctx.route, ctx.communityId)
    start = sorted.findIndex((t) => keyOf(t) > after)
    if (start < 0) start = sorted.length
  }
  const page = sorted.slice(start, start + limit)
  const more = start + limit < sorted.length
  const next = more && page.length > 0 ? await makeCursor({ r: ctx.route.id, c: ctx.communityId, k: keyOf(page[page.length - 1]) }, ctx.deps.signingKey) : null
  return { page, next }
}

// ---------------------------------------------------------------- the handlers

interface Ctx {
  deps: ApiDeps
  route: RouteDef
  params: Record<string, string>
  query: Record<string, string>
  headers: Record<string, string>
  body: unknown
  req: ApiRequest
  client: ApiClient
  /** From the verified token. The ONLY community any query uses. */
  communityId: string
}

type Handler = (ctx: Ctx) => Promise<{ status: number; body: unknown; headers?: Record<string, string> }>

const ok = (body: unknown, headers?: Record<string, string>) => ({ status: 200, body, headers })

async function requirePeriod(ctx: Ctx, id: string) {
  const period = await ctx.deps.store.getPeriod(ctx.communityId, id)
  if (!period || period.communityId !== ctx.communityId) return fail(404, 'not_found', 'There is no such pay period.')
  return period
}

const employeeOut = (e: ApiEmployee) => ({ id: e.id, payroll_id: e.payrollId, name: e.name, position: e.position, rate: e.rate, status: e.status, updated_at: iso(e.updatedAt) })

const adjustmentOut = (a: ApiAdjustment) => ({
  id: a.id,
  employee_id: a.employeeId,
  payroll_id: a.payrollId,
  name: a.employeeName,
  original_period_id: a.originalPeriodId,
  target_period_id: a.targetPeriodId,
  pay_code: a.payCode,
  hours: a.hours,
  amount: a.amount,
  reason: a.reason,
  exported: a.exportId !== null,
})

const HANDLERS: Record<Exclude<RouteDef['id'], 'token' | 'openapi'>, Handler> = {
  async listPeriods(ctx) {
    const periods = await ctx.deps.store.listPeriods(ctx.communityId)
    const { page, next } = await paginate(periods.filter((p) => p.communityId === ctx.communityId), (p) => `${p.start}|${p.id}`, ctx)
    const data = []
    for (const p of page) {
      const exports = await ctx.deps.store.listExports(ctx.communityId, p.id)
      const latest = exports.filter((e) => e.communityId === ctx.communityId).sort((a, b) => b.version - a.version)[0]
      data.push({ id: p.id, start: p.start, end: p.end, status: p.status, latest_export_version: latest?.version ?? null, acknowledged: latest?.acknowledgedAt != null })
    }
    return ok({ data, next_cursor: next })
  },

  async periodPayroll(ctx) {
    const period = await requirePeriod(ctx, ctx.params.id)
    const exports = (await ctx.deps.store.listExports(ctx.communityId, period.id)).filter((e) => e.communityId === ctx.communityId)
    if (exports.length === 0) return fail(409, 'not_exported', 'This pay period has not been exported yet.')
    let chosen = [...exports].sort((a, b) => b.version - a.version)[0]
    if (ctx.query.version !== undefined && ctx.query.version !== '') {
      if (!/^\d+$/.test(ctx.query.version)) return fail(400, 'invalid_version', 'version must be a whole number.')
      const found = exports.find((e) => e.version === Number(ctx.query.version))
      if (!found) return fail(404, 'version_not_found', 'There is no such export version for this pay period.')
      chosen = found
    }
    const snap = chosen.snapshot
    const { page, next } = await paginate(snap.employees, (e) => `${e.name}|${e.employeeId}`, ctx)
    return ok({
      period: { id: period.id, start: period.start, end: period.end },
      export: { version: chosen.version, file_name: chosen.fileName, checksum: chosen.checksum, rows: chosen.rows, total_hours: chosen.totalHours, total_amount: chosen.totalAmount, sent_at: iso(chosen.sentAt), acknowledged_at: iso(chosen.acknowledgedAt) },
      data: page.map((e) => ({
        employee_id: e.employeeId,
        payroll_id: e.payrollId,
        name: e.name,
        position: e.position,
        paid_hours: e.paidHours,
        gross_pay: e.grossPay,
        pay_codes: codesList(e.totals),
        supervisor_approved_by: e.supervisorBy,
        director_approved_by: e.directorBy,
      })),
      adjustments: snap.adjustments.map((a) => ({ employee_id: a.employeeId, payroll_id: a.payrollId, name: a.employeeName, pay_code: a.payCode, hours: a.hours, amount: a.amount, reason: a.reason, for_period_start: a.originalPeriod })),
      next_cursor: next,
    })
  },

  async periodTimecards(ctx) {
    const period = await requirePeriod(ctx, ctx.params.id)
    const cards = (await ctx.deps.store.listTimecards(ctx.communityId, period.id)).filter((t) => t.communityId === ctx.communityId)
    const { page, next } = await paginate(cards, (t) => `${t.employeeName}|${t.employeeId}`, ctx)
    return ok({
      data: page.map((t) => ({
        employee_id: t.employeeId,
        payroll_id: t.payrollId,
        name: t.employeeName,
        position: t.position,
        status: t.status,
        paid_hours: t.paidHours,
        gross_pay: t.grossPay,
        days: [...t.lines].sort((a, b) => a.date.localeCompare(b.date)).map((l) => ({ date: l.date, pay_codes: codesList(l.codes) })),
      })),
      next_cursor: next,
    })
  },

  async listEmployees(ctx) {
    let list = (await ctx.deps.store.listEmployees(ctx.communityId)).filter((e) => e.communityId === ctx.communityId)
    if (ctx.query.changed_since !== undefined && ctx.query.changed_since !== '') {
      const since = Date.parse(ctx.query.changed_since)
      if (Number.isNaN(since)) return fail(400, 'invalid_changed_since', 'changed_since must be a date and time like 2026-11-30T00:00:00Z.')
      list = list.filter((e) => e.updatedAt !== null && e.updatedAt > since)
    }
    if (ctx.query.status) list = list.filter((e) => e.status.toLowerCase() === ctx.query.status.toLowerCase())
    const { page, next } = await paginate(list, (e) => `${e.name}|${e.id}`, ctx)
    return ok({ data: page.map(employeeOut), next_cursor: next })
  },

  async listAdjustments(ctx) {
    let list = (await ctx.deps.store.listAdjustments(ctx.communityId)).filter((a) => a.communityId === ctx.communityId)
    if (ctx.query.period_id) {
      const period = await requirePeriod(ctx, ctx.query.period_id)
      list = list.filter((a) => a.targetPeriodId === period.id)
    }
    const { page, next } = await paginate(list, (a) => `${String(a.createdAt ?? 0).padStart(15, '0')}|${a.id}`, ctx)
    return ok({ data: page.map(adjustmentOut), next_cursor: next })
  },

  async acknowledge(ctx) {
    const key = ctx.headers['idempotency-key']
    if (!key || key.length > 255) return fail(400, 'idempotency_key_required', 'Send an Idempotency-Key header (1 to 255 characters).')
    const input = ctx.body === undefined || ctx.body === null || ctx.body === '' ? {} : ctx.body
    if (typeof input !== 'object' || Array.isArray(input)) return fail(400, 'invalid_body', 'The body must be a JSON object.')
    const { version, reference } = input as { version?: unknown; reference?: unknown }
    if (version !== undefined && (typeof version !== 'number' || !Number.isInteger(version) || version < 1)) return fail(400, 'invalid_body', 'version must be a whole number of 1 or more.')
    if (reference !== undefined && (typeof reference !== 'string' || reference.length > 200)) return fail(400, 'invalid_body', 'reference must be text of up to 200 characters.')

    const scopeKey = `${ctx.communityId}|${ctx.client.clientId}|${key}`
    const fingerprint = await sha256Hex(`${ctx.req.method.toUpperCase()} ${ctx.params.id}\n${JSON.stringify({ version: version ?? null, reference: reference ?? null })}`)
    const seen = await ctx.deps.store.getIdempotency(scopeKey)
    if (seen) {
      if (seen.fingerprint !== fingerprint) return fail(422, 'idempotency_key_reused', 'That Idempotency-Key was already used for a different request.')
      return { status: seen.status, body: seen.body, headers: { 'Idempotent-Replayed': 'true' } }
    }

    const period = await requirePeriod(ctx, ctx.params.id)
    const exports = (await ctx.deps.store.listExports(ctx.communityId, period.id)).filter((e) => e.communityId === ctx.communityId)
    if (exports.length === 0) return fail(409, 'not_exported', 'This pay period has not been exported yet.')
    const target = version === undefined ? [...exports].sort((a, b) => b.version - a.version)[0] : exports.find((e) => e.version === version)
    if (!target) return fail(404, 'version_not_found', 'There is no such export version for this pay period.')

    let result
    if (target.acknowledgedAt !== null) {
      result = { period_id: period.id, version: target.version, acknowledged_at: iso(target.acknowledgedAt), reference: target.acknowledgementReference, already_acknowledged: true }
    } else {
      const saved = await ctx.deps.store.saveAcknowledgement(ctx.communityId, target.id, (reference as string | undefined) ?? null, ctx.deps.now())
      if (!saved) return fail(404, 'version_not_found', 'There is no such export version for this pay period.')
      result = { period_id: period.id, version: saved.version, acknowledged_at: iso(saved.acknowledgedAt), reference: saved.acknowledgementReference, already_acknowledged: false }
    }
    await ctx.deps.store.putIdempotency({ scopeKey, fingerprint, status: 200, body: result, at: ctx.deps.now() })
    return ok(result)
  },
}

// ---------------------------------------------------------------- the token endpoint

const DUMMY_HASH = `${'0'.repeat(32)}:${'0'.repeat(64)}`

async function handleToken(req: ApiRequest, deps: ApiDeps, headers: Record<string, string>): Promise<{ response: ApiResponse; clientId: string | null; communityId: string | null }> {
  const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>
  const basic = parseBasicAuth(headers.authorization)
  const clientId = String(basic?.clientId ?? body.client_id ?? '')
  const secret = String(basic?.secret ?? body.client_secret ?? '')
  const respond = (status: number, b: unknown, h: Record<string, string> = {}) => ({ status, headers: h, body: b })
  const err = (status: number, code: string, message: string, h?: Record<string, string>) => ({ response: respond(status, { error: { code, message } }, h), clientId: null as string | null, communityId: null as string | null })

  if (body.grant_type !== 'client_credentials') return err(400, 'unsupported_grant_type', 'grant_type must be client_credentials.')
  if (!clientId || !secret) return err(401, 'invalid_client', 'The client id or secret is not right.')

  const windowStart = Math.floor(deps.now() / 60_000) * 60_000
  const count = await deps.store.incrementRate(`token|${clientId}`, windowStart)
  if (count > TOKEN_REQUESTS_PER_MINUTE) return err(429, 'rate_limited', 'Too many token requests. Wait a minute.', { 'Retry-After': String(Math.max(1, Math.ceil((windowStart + 60_000 - deps.now()) / 1000))) })

  const client = await deps.store.clientByClientId(clientId)
  // Always do the same work, so a missing client takes as long as a wrong secret.
  const secretOk = await verifySecret(secret, client?.secretHash ?? DUMMY_HASH)
  if (!client || !client.active || !secretOk) return err(401, 'invalid_client', 'The client id or secret is not right.')

  let scopes: Scope[] = client.scopes
  if (typeof body.scope === 'string' && body.scope.trim()) {
    const asked = body.scope.trim().split(/\s+/)
    if (asked.some((s) => !ALL_SCOPES.includes(s as Scope) || !client.scopes.includes(s as Scope))) return err(400, 'invalid_scope', 'That scope is not one this client has.')
    scopes = asked as Scope[]
  }
  const { token, expiresIn } = await issueToken({ clientId: client.clientId, communityId: client.communityId, scopes }, deps.signingKey, deps.now(), TOKEN_LIFETIME_SECONDS)
  await deps.store.touchClient(client.communityId, client.clientId, deps.now())
  return { response: respond(200, { access_token: token, token_type: 'Bearer', expires_in: expiresIn, scope: scopes.join(' ') }), clientId: client.clientId, communityId: client.communityId }
}

// ---------------------------------------------------------------- the front door

export async function handleApiRequest(req: ApiRequest, deps: ApiDeps): Promise<ApiResponse> {
  const requestId = deps.newRequestId ? deps.newRequestId() : `req_${Math.random().toString(36).slice(2, 12)}`
  const headers = lowerHeaders(req.headers)
  const baseHeaders: Record<string, string> = { 'Content-Type': 'application/json', 'X-Request-Id': requestId, 'Cache-Control': 'no-store' }
  const method = req.method.toUpperCase()
  const rel = (req.path.startsWith(API_PREFIX) ? req.path.slice(API_PREFIX.length) : req.path).replace(/\/+$/, '') || '/'
  // Filled in as soon as they are known, so even a rejected call is audited with who it was.
  const who: { clientId: string | null; communityId: string | null } = { clientId: null, communityId: null }

  const run = async (): Promise<ApiResponse> => {
    const { match, methodNotAllowed } = matchRoute(method, rel)
    if (!match) {
      if (methodNotAllowed) return finish(405, baseHeaders, { error: { code: 'method_not_allowed', message: 'That method is not allowed here.' } })
      return finish(404, baseHeaders, { error: { code: 'not_found', message: 'There is no such endpoint.' } })
    }
    const { route, params } = match
    if (route.id === 'openapi') return finish(200, baseHeaders, buildOpenApi())
    if (route.id === 'token') {
      const t = await handleToken(req, deps, headers)
      who.clientId = t.clientId
      who.communityId = t.communityId
      return finish(t.response.status, { ...baseHeaders, ...t.response.headers }, t.response.body)
    }

    // ---- everything else needs a token
    const bearer = /^bearer\s+(.+)$/i.exec(headers.authorization ?? '')?.[1]?.trim()
    if (!bearer) throw new ApiError(401, 'unauthorized', 'Send an access token: Authorization: Bearer <token>.', { 'WWW-Authenticate': 'Bearer' })
    const checked = await verifyToken(bearer, deps.signingKey, deps.now())
    if (!checked.ok) {
      const expired = checked.reason === 'expired'
      throw new ApiError(401, expired ? 'token_expired' : 'invalid_token', expired ? 'The token has expired. Get a new one.' : 'The token is not valid.', { 'WWW-Authenticate': 'Bearer error="invalid_token"' })
    }
    const client = await deps.store.clientByClientId(checked.payload.cid)
    if (!client || !client.active || client.communityId !== checked.payload.com) throw new ApiError(401, 'invalid_token', 'The token is not valid.', { 'WWW-Authenticate': 'Bearer error="invalid_token"' })
    who.clientId = client.clientId
    who.communityId = client.communityId

    // ---- rate limit
    const windowStart = Math.floor(deps.now() / 60_000) * 60_000
    const count = await deps.store.incrementRate(`${client.communityId}|${client.clientId}`, windowStart)
    const limit = client.rateLimitPerMinute
    const rateHeaders = { 'X-RateLimit-Limit': String(limit), 'X-RateLimit-Remaining': String(Math.max(0, limit - count)), 'X-RateLimit-Reset': String(Math.ceil((windowStart + 60_000) / 1000)) }
    if (count > limit) throw new ApiError(429, 'rate_limited', 'Too many requests. Wait before trying again.', { ...rateHeaders, 'Retry-After': String(Math.max(1, Math.ceil((windowStart + 60_000 - deps.now()) / 1000))) })

    // ---- scope: what the token was issued for AND what the client still has
    const effective = checked.payload.scopes.filter((s) => client.scopes.includes(s))
    if (route.scope && !effective.includes(route.scope)) throw new ApiError(403, 'insufficient_scope', `This token does not have the ${route.scope} scope.`, rateHeaders)

    const result = await HANDLERS[route.id as keyof typeof HANDLERS]({ deps, route, params, query: req.query ?? {}, headers, body: req.body, req, client, communityId: client.communityId })
    return finish(result.status, { ...baseHeaders, ...rateHeaders, ...result.headers }, result.body)
  }

  let response: ApiResponse
  try {
    response = await run()
  } catch (e) {
    response = e instanceof ApiError ? finish(e.status, { ...baseHeaders, ...e.headers }, { error: { code: e.code, message: e.message } }) : finish(500, baseHeaders, { error: { code: 'server_error', message: 'Something went wrong on our side.' } })
  }
  // Every call is audited, including the ones that were refused.
  await deps.store.appendAudit({ at: deps.now(), requestId, communityId: who.communityId, clientId: who.clientId, method, path: rel, status: response.status, ip: req.ip ?? null })
  return response
}

function finish(status: number, headers: Record<string, string>, body: unknown): ApiResponse {
  return { status, headers, body }
}

export { ROUTES }
