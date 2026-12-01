// Tests for the public API (src/lib/timekeeping/api/): auth, community isolation, paging, idempotency, rate limits, audit
// log, webhooks, the OpenAPI spec and the payroll connectors. Plain Node, no platform.
//
// Run from `villas-manager-dashboard`:
//   node_modules/.bin/rolldown tests/api.test.ts --format cjs --platform node --file "$TEMP/api.test.cjs" && node "$TEMP/api.test.cjs"

import assert from 'node:assert/strict'
import { base64url, constantTimeEqual, generateCredentials, hashSecret, hmacHex, issueToken, verifySecret, verifyToken } from '../src/lib/timekeeping/api/auth.ts'
import { clearConnectors, FakeConnector, FileExportConnector, getConnector, listConnectors, registerConnector } from '../src/lib/timekeeping/api/connector.ts'
import { handleApiRequest, MAX_LIMIT, TOKEN_REQUESTS_PER_MINUTE } from '../src/lib/timekeeping/api/handlers.ts'
import type { ApiDeps } from '../src/lib/timekeeping/api/handlers.ts'
import { buildOpenApi, SCHEMAS } from '../src/lib/timekeeping/api/openapi.ts'
import { ROUTES } from '../src/lib/timekeeping/api/routes.ts'
import { MemoryApiStore } from '../src/lib/timekeeping/api/store.ts'
import type { ApiClient, ApiEmployee, ApiExportRecord, ApiResponse, Scope, WebhookSubscription } from '../src/lib/timekeeping/api/types.ts'
import { ALL_SCOPES } from '../src/lib/timekeeping/api/types.ts'
import { applyResult, buildRequest, deliverEvent, dispatch, makeEvent, MAX_ATTEMPTS, MAX_CONSECUTIVE_FAILURES, nextAttemptAt, RETRY_DELAYS_SECONDS, retryDue, SIGNATURE_HEADER, signPayload, verifySignature, WEBHOOK_EVENTS } from '../src/lib/timekeeping/api/webhooks.ts'
import type { WebhookRequest, WebhookTransport } from '../src/lib/timekeeping/api/webhooks.ts'
import { buildSnapshot, DEFAULT_COLUMNS } from '../src/lib/timekeeping/payroll.ts'
import type { CodeMapEntry, ExportCard, ExportProfile } from '../src/lib/timekeeping/payroll.ts'
import { PAY_CODES } from '../src/lib/timekeeping/types.ts'
import type { CodeTotals, PayCode } from '../src/lib/timekeeping/types.ts'

let passed = 0
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (err) {
    console.error(`FAIL  ${name}\n      ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}

// ---------------------------------------------------------------- fixtures

const KEY = 'test-signing-key'
let now = Date.UTC(2026, 11, 1, 12, 0, 0)
let rid = 0

const totals = (c: Partial<Record<PayCode, [number, number]>>): CodeTotals => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { hours: v![0], amount: v![1] }])) as CodeTotals

const CODE_MAP: CodeMapEntry[] = PAY_CODES.map((c) => ({ ourCode: c, earningCode: `E_${c}`, earningName: c, active: true }))
const PROFILE: ExportProfile = { name: 'Generic CSV', provider: 'Generic CSV', granularity: 'per_employee', valueType: 'both', columns: DEFAULT_COLUMNS, dateFormat: 'MM/DD/YYYY', decimals: 2, fileNamePattern: 'payroll_{period_start}_{period_end}_v{version}.csv', delimiter: ',', headerRow: true }

function card(id: string, name: string, payrollId: string, amount: number): ExportCard {
  const t = totals({ REG: [40, amount], EVE: [20, 30] })
  return {
    employeeId: id, employeeName: name, payrollId, position: 'CNA', isAgency: false, status: 'director_approved', paidHours: 40, grossPay: amount + 30, totals: t,
    lines: [{ date: '2026-11-17', codes: totals({ REG: [20, amount / 2], EVE: [10, 15] }) }, { date: '2026-11-16', codes: totals({ REG: [20, amount / 2], EVE: [10, 15] }) }],
    supervisorBy: 'Cara Crane', supervisorSig: 'ES-S', directorBy: 'Community Director', directorSig: 'ES-D',
  }
}

const period = (communityId: string, id: string, start: string, end: string, status: 'open' | 'closed' | 'exported' = 'exported') => ({ id, communityId, start, end, status, deadline: null })

function exportRecord(communityId: string, periodId: string, version: number, cards: ExportCard[], over: Partial<ApiExportRecord> = {}): ApiExportRecord {
  const snapshot = buildSnapshot({ community: communityId, period: { id: periodId, start: '2026-11-15', end: '2026-11-28', status: 'exported' }, takenAt: 1, cards, adjustments: [], payrollIds: {} })
  return { id: `x-${communityId}-${periodId}-${version}`, communityId, periodId, version, fileName: `payroll_v${version}.csv`, checksum: `sum-${communityId}-${version}`, rows: cards.length * 2, totalHours: 40 * cards.length, totalAmount: cards.reduce((s, c) => s + c.grossPay, 0), sentAt: now - 86_400_000, acknowledgedAt: null, acknowledgementReference: null, snapshot, ...over }
}

const employee = (communityId: string, id: string, name: string, over: Partial<ApiEmployee> = {}): ApiEmployee => ({ id, communityId, payrollId: `PAY-${id}`, name, position: 'CNA', rate: 20, status: 'Active', updatedAt: null, ...over })

interface World {
  store: MemoryApiStore
  a: { clientId: string; secret: string }
  b: { clientId: string; secret: string }
}

async function client(communityId: string, name: string, scopes: Scope[] = ALL_SCOPES, rate = 100): Promise<{ client: ApiClient; creds: { clientId: string; secret: string } }> {
  const c = await generateCredentials()
  return { client: { id: `row-${c.clientId}`, clientId: c.clientId, name, communityId, secretHash: c.secretHash, scopes, rateLimitPerMinute: rate, active: true, createdAt: now, lastUsedAt: null }, creds: { clientId: c.clientId, secret: c.secret } }
}

/**
 * Two communities with deliberately overlapping ids: both have a pay period "P1", employees "e1", "e2" and an export, but
 * different people and money, plus things that exist only in one.
 */
async function world(): Promise<World> {
  const A = await client('villas', 'Payroll system A')
  const B = await client('oakwood', 'Payroll system B')
  const store = new MemoryApiStore({
    clients: [A.client, B.client],
    periods: [period('villas', 'P1', '2026-11-15', '2026-11-28'), period('villas', 'P2', '2026-11-29', '2026-12-12', 'open'), period('oakwood', 'P1', '2026-11-15', '2026-11-28'), period('oakwood', 'B-ONLY', '2026-11-01', '2026-11-14')],
    exports: [
      exportRecord('villas', 'P1', 1, [card('e1', 'Ana Ruiz', 'A-100', 1000), card('e2', 'Ben Okoro', 'A-200', 900)]),
      exportRecord('oakwood', 'P1', 1, [card('e1', 'Zoe Park', 'B-100', 2000), card('e2', 'Yan Wu', 'B-200', 1800)]),
      exportRecord('oakwood', 'B-ONLY', 1, [card('e9', 'Xavier Lee', 'B-900', 700)]),
    ],
    timecards: [
      { communityId: 'villas', periodId: 'P1', employeeId: 'e1', employeeName: 'Ana Ruiz', payrollId: 'A-100', position: 'CMA', status: 'director_approved', paidHours: 40, grossPay: 1030, totals: totals({ REG: [40, 1000] }), lines: [{ date: '2026-11-17', codes: totals({ REG: [8, 200] }) }, { date: '2026-11-16', codes: totals({ REG: [8, 200] }) }] },
      { communityId: 'oakwood', periodId: 'P1', employeeId: 'e1', employeeName: 'Zoe Park', payrollId: 'B-100', position: 'RN', status: 'director_approved', paidHours: 40, grossPay: 2030, totals: totals({ REG: [40, 2000] }), lines: [] },
    ],
    employees: [employee('villas', 'e1', 'Ana Ruiz'), employee('villas', 'e2', 'Ben Okoro', { status: 'Terminated' }), employee('oakwood', 'e1', 'Zoe Park'), employee('oakwood', 'e2', 'Yan Wu')],
    adjustments: [
      { id: 'adj1', communityId: 'villas', employeeId: 'e1', employeeName: 'Ana Ruiz', payrollId: 'A-100', originalPeriodId: 'P1', targetPeriodId: 'P2', payCode: 'REG', hours: 2, amount: 40, reason: 'Missed hours', exportId: null, createdAt: 1000 },
      { id: 'adj1', communityId: 'oakwood', employeeId: 'e1', employeeName: 'Zoe Park', payrollId: 'B-100', originalPeriodId: 'P1', targetPeriodId: 'B-ONLY', payCode: 'OT', hours: 1, amount: 60, reason: 'Other community', exportId: null, createdAt: 1000 },
    ],
  })
  return { store, a: A.creds, b: B.creds }
}

const deps = (store: MemoryApiStore): ApiDeps => ({ store, signingKey: KEY, now: () => now, newRequestId: () => `r${++rid}` })

interface Opts {
  token?: string
  query?: Record<string, string>
  body?: unknown
  headers?: Record<string, string>
}

const call = (store: MemoryApiStore, method: string, path: string, o: Opts = {}): Promise<ApiResponse> =>
  handleApiRequest({ method, path, query: o.query, body: o.body, headers: { ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}), ...o.headers } }, deps(store))

async function tokenFor(store: MemoryApiStore, creds: { clientId: string; secret: string }, scope?: string): Promise<string> {
  const r = await call(store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'client_credentials', client_id: creds.clientId, client_secret: creds.secret, ...(scope ? { scope } : {}) } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return (r.body as { access_token: string }).access_token
}

const get = (store: MemoryApiStore, path: string, token: string, query?: Record<string, string>) => call(store, 'GET', path, { token, query })
const errCode = (r: ApiResponse): string => (r.body as { error: { code: string } }).error.code
const bodyOf = <T = any>(r: ApiResponse): T => r.body as T

async function main() {
  console.log('Public API')

  // ================================================================ secrets and tokens
  await test('a secret is stored as salt:hash only, never the secret; the same secret hashes differently each time', async () => {
    const h1 = await hashSecret('s3cret')
    const h2 = await hashSecret('s3cret')
    assert.ok(!h1.includes('s3cret'))
    assert.match(h1, /^[0-9a-f]{32}:[0-9a-f]{64}$/)
    assert.notEqual(h1, h2)
  })
  await test('verifySecret accepts the right secret and refuses a wrong, empty or malformed one', async () => {
    const h = await hashSecret('s3cret')
    assert.equal(await verifySecret('s3cret', h), true)
    assert.equal(await verifySecret('s3cre', h), false)
    assert.equal(await verifySecret('', h), false)
    assert.equal(await verifySecret('s3cret', 'nocolon'), false)
    assert.equal(await verifySecret('s3cret', ':abc'), false)
  })
  await test('constantTimeEqual compares by content and length', () => {
    assert.equal(constantTimeEqual('abc', 'abc'), true)
    assert.equal(constantTimeEqual('abc', 'abd'), false)
    assert.equal(constantTimeEqual('abc', 'abcd'), false)
    assert.equal(constantTimeEqual('', ''), true)
  })
  await test('generated credentials are unique and the hash matches the secret', async () => {
    const a = await generateCredentials()
    const b = await generateCredentials()
    assert.notEqual(a.clientId, b.clientId)
    assert.notEqual(a.secret, b.secret)
    assert.match(a.clientId, /^tc_/)
    assert.equal(await verifySecret(a.secret, a.secretHash), true)
    assert.equal(await verifySecret(b.secret, a.secretHash), false)
  })
  await test('a token verifies, carries client, community and scopes, and expires after an hour', async () => {
    const { token } = await issueToken({ clientId: 'tc_1', communityId: 'villas', scopes: ['payroll:read'] }, KEY, now)
    const ok = await verifyToken(token, KEY, now + 1000)
    assert.ok(ok.ok && ok.payload.cid === 'tc_1' && ok.payload.com === 'villas' && ok.payload.scopes[0] === 'payroll:read')
    assert.deepEqual(await verifyToken(token, KEY, now + 3600_000), { ok: false, reason: 'expired' })
    assert.equal((await verifyToken(token, KEY, now + 3599_000)).ok, true)
  })
  await test('a token with a changed payload, a changed signature, another key or no dot is refused', async () => {
    const { token } = await issueToken({ clientId: 'tc_1', communityId: 'villas', scopes: ['payroll:read'] }, KEY, now)
    const [body, sig] = token.split('.')
    const evil = base64url(new TextEncoder().encode(JSON.stringify({ cid: 'tc_1', com: 'oakwood', scopes: ALL_SCOPES, iat: 0, exp: 9999999999 })))
    assert.deepEqual(await verifyToken(`${evil}.${sig}`, KEY, now), { ok: false, reason: 'bad_signature' })
    assert.deepEqual(await verifyToken(`${body}.${'0'.repeat(64)}`, KEY, now), { ok: false, reason: 'bad_signature' })
    assert.deepEqual(await verifyToken(token, 'other-key', now), { ok: false, reason: 'bad_signature' })
    assert.deepEqual(await verifyToken('nodot', KEY, now), { ok: false, reason: 'malformed' })
    assert.deepEqual(await verifyToken('.', KEY, now), { ok: false, reason: 'malformed' })
  })
  await test('a validly signed token whose payload is not a token is "malformed"', async () => {
    const body = base64url(new TextEncoder().encode('{"hello":1}'))
    assert.deepEqual(await verifyToken(`${body}.${await hmacHex(KEY, body)}`, KEY, now), { ok: false, reason: 'malformed' })
  })

  // ================================================================ the token endpoint
  await test('token endpoint: client credentials in the body give a bearer token and the granted scopes', async () => {
    const w = await world()
    const r = await call(w.store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'client_credentials', client_id: w.a.clientId, client_secret: w.a.secret } })
    assert.equal(r.status, 200)
    const b = bodyOf(r)
    assert.equal(b.token_type, 'Bearer')
    assert.equal(b.expires_in, 3600)
    assert.equal(b.scope, ALL_SCOPES.join(' '))
    assert.equal(r.headers['Cache-Control'], 'no-store')
  })
  await test('token endpoint: HTTP Basic credentials work', async () => {
    const w = await world()
    const basic = `Basic ${btoa(`${w.a.clientId}:${w.a.secret}`)}`
    const r = await call(w.store, 'POST', '/oauth/token', { body: { grant_type: 'client_credentials' }, headers: { authorization: basic } })
    assert.equal(r.status, 200)
  })
  await test('token endpoint: a wrong secret and an unknown client get the same answer', async () => {
    const w = await world()
    const wrong = await call(w.store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'client_credentials', client_id: w.a.clientId, client_secret: 'nope' } })
    const unknown = await call(w.store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'client_credentials', client_id: 'tc_missing', client_secret: 'nope' } })
    assert.equal(wrong.status, 401)
    assert.equal(unknown.status, 401)
    assert.deepEqual(wrong.body, unknown.body)
    assert.equal(errCode(wrong), 'invalid_client')
  })
  await test('token endpoint: an inactive client cannot get a token, and missing credentials are refused', async () => {
    const w = await world()
    w.store.clients[0].active = false
    assert.equal((await call(w.store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'client_credentials', client_id: w.a.clientId, client_secret: w.a.secret } })).status, 401)
    assert.equal((await call(w.store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'client_credentials' } })).status, 401)
  })
  await test('token endpoint: another grant type is refused with 400', async () => {
    const w = await world()
    const r = await call(w.store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'password', client_id: w.a.clientId, client_secret: w.a.secret } })
    assert.equal(r.status, 400)
    assert.equal(errCode(r), 'unsupported_grant_type')
  })
  await test('token endpoint: a token can ask for fewer scopes, never for ones the client does not have', async () => {
    const A = await client('villas', 'Limited', ['employees:read'])
    const store = new MemoryApiStore({ clients: [A.client] })
    const ok = await call(store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'client_credentials', client_id: A.creds.clientId, client_secret: A.creds.secret, scope: 'employees:read' } })
    assert.equal(bodyOf(ok).scope, 'employees:read')
    const bad = await call(store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'client_credentials', client_id: A.creds.clientId, client_secret: A.creds.secret, scope: 'payroll:read' } })
    assert.equal(bad.status, 400)
    assert.equal(errCode(bad), 'invalid_scope')
    const junk = await call(store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'client_credentials', client_id: A.creds.clientId, client_secret: A.creds.secret, scope: 'admin' } })
    assert.equal(junk.status, 400)
  })
  await test('token endpoint: getting a token marks the client as used', async () => {
    const w = await world()
    assert.equal(w.store.clients[0].lastUsedAt, null)
    await tokenFor(w.store, w.a)
    assert.equal(w.store.clients[0].lastUsedAt, now)
  })
  await test('token endpoint: guessing is slowed: after 20 attempts a minute the answer is 429, the next minute it is open again', async () => {
    const w = await world()
    const bad = () => call(w.store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'client_credentials', client_id: w.a.clientId, client_secret: 'guess' } })
    for (let i = 0; i < TOKEN_REQUESTS_PER_MINUTE; i++) assert.equal((await bad()).status, 401)
    const limited = await bad()
    assert.equal(limited.status, 429)
    assert.ok(Number(limited.headers['Retry-After']) >= 1)
    now += 60_000
    assert.equal((await bad()).status, 401)
  })

  // ================================================================ using a token
  await test('no token: 401 with WWW-Authenticate; a garbage or non-bearer header too', async () => {
    const w = await world()
    const none = await call(w.store, 'GET', '/api/v1/pay-periods')
    assert.equal(none.status, 401)
    assert.equal(none.headers['WWW-Authenticate'], 'Bearer')
    assert.equal(errCode(none), 'unauthorized')
    assert.equal((await call(w.store, 'GET', '/api/v1/pay-periods', { headers: { Authorization: 'Basic abc' } })).status, 401)
    assert.equal((await get(w.store, '/api/v1/pay-periods', 'garbage')).status, 401)
  })
  await test('an expired token is refused with token_expired', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    now += 3601_000
    const r = await get(w.store, '/api/v1/pay-periods', token)
    assert.equal(r.status, 401)
    assert.equal(errCode(r), 'token_expired')
  })
  await test('a tampered token is refused', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    const [body, sig] = token.split('.')
    const flipped = `${body.slice(0, -2)}${body.endsWith('AA') ? 'BB' : 'AA'}.${sig}`
    assert.equal(errCode(await get(w.store, '/api/v1/pay-periods', flipped)), 'invalid_token')
  })
  await test('a token signed with a different key is refused', async () => {
    const w = await world()
    const { token } = await issueToken({ clientId: w.a.clientId, communityId: 'villas', scopes: ALL_SCOPES }, 'attacker-key', now)
    assert.equal((await get(w.store, '/api/v1/pay-periods', token)).status, 401)
  })
  await test('deactivating a client stops tokens it already has', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    assert.equal((await get(w.store, '/api/v1/pay-periods', token)).status, 200)
    w.store.clients[0].active = false
    assert.equal((await get(w.store, '/api/v1/pay-periods', token)).status, 401)
  })
  await test('a token naming a community the client does not belong to is refused', async () => {
    const w = await world()
    const { token } = await issueToken({ clientId: w.a.clientId, communityId: 'oakwood', scopes: ALL_SCOPES }, KEY, now)
    assert.equal(errCode(await get(w.store, '/api/v1/pay-periods', token)), 'invalid_token')
  })
  await test('scopes: a token without the scope gets 403, and each route needs its own scope', async () => {
    const w = await world()
    const onlyEmployees = await tokenFor(w.store, w.a, 'employees:read')
    assert.equal((await get(w.store, '/api/v1/employees', onlyEmployees)).status, 200)
    for (const path of ['/api/v1/pay-periods', '/api/v1/pay-periods/P1/payroll', '/api/v1/pay-periods/P1/timecards', '/api/v1/adjustments']) {
      const r = await get(w.store, path, onlyEmployees)
      assert.equal(r.status, 403, path)
      assert.equal(errCode(r), 'insufficient_scope')
    }
    const ack = await call(w.store, 'POST', '/api/v1/pay-periods/P1/acknowledge', { token: onlyEmployees, headers: { 'Idempotency-Key': 'k' } })
    assert.equal(ack.status, 403)
  })
  await test('scopes: a client that lost a scope after the token was issued loses it at once', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    assert.equal((await get(w.store, '/api/v1/adjustments', token)).status, 200)
    w.store.clients[0].scopes = w.store.clients[0].scopes.filter((s) => s !== 'adjustments:read')
    assert.equal((await get(w.store, '/api/v1/adjustments', token)).status, 403)
  })
  await test('the published spec needs no token', async () => {
    const w = await world()
    const r = await call(w.store, 'GET', '/api/v1/openapi.json')
    assert.equal(r.status, 200)
    assert.equal(bodyOf(r).openapi, '3.0.3')
  })
  await test('unknown path is 404, wrong method is 405, and a trailing slash or a missing prefix still routes', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    assert.equal((await get(w.store, '/api/v1/nope', token)).status, 404)
    assert.equal((await call(w.store, 'DELETE', '/api/v1/pay-periods', { token })).status, 405)
    assert.equal((await call(w.store, 'POST', '/api/v1/employees', { token })).status, 405)
    assert.equal((await get(w.store, '/api/v1/pay-periods/', token)).status, 200)
    assert.equal((await get(w.store, '/pay-periods', token)).status, 200)
  })

  // ================================================================ what the routes return
  await test('GET pay-periods lists the community\'s periods oldest first with export and acknowledgement state', async () => {
    const w = await world()
    const r = await get(w.store, '/api/v1/pay-periods', await tokenFor(w.store, w.a))
    assert.equal(r.status, 200)
    assert.deepEqual(bodyOf(r).data.map((p: any) => [p.id, p.status, p.latest_export_version, p.acknowledged]), [['P1', 'exported', 1, false], ['P2', 'open', null, false]])
    assert.equal(bodyOf(r).next_cursor, null)
  })
  await test('GET payroll returns the approved snapshot by employee and pay code, with the export details', async () => {
    const w = await world()
    const r = await get(w.store, '/api/v1/pay-periods/P1/payroll', await tokenFor(w.store, w.a))
    assert.equal(r.status, 200)
    const b = bodyOf(r)
    assert.deepEqual(b.period, { id: 'P1', start: '2026-11-15', end: '2026-11-28' })
    assert.equal(b.export.version, 1)
    assert.equal(b.export.checksum, 'sum-villas-1')
    assert.deepEqual(b.data.map((e: any) => e.name), ['Ana Ruiz', 'Ben Okoro'])
    assert.deepEqual(b.data[0].pay_codes, [{ code: 'REG', hours: 40, amount: 1000 }, { code: 'EVE', hours: 20, amount: 30 }])
    assert.equal(b.data[0].payroll_id, 'A-100')
    assert.equal(b.data[0].gross_pay, 1030)
    assert.equal(b.data[0].director_approved_by, 'Community Director')
  })
  await test('GET payroll for a period that was not exported is 409, not 404', async () => {
    const w = await world()
    const r = await get(w.store, '/api/v1/pay-periods/P2/payroll', await tokenFor(w.store, w.a))
    assert.equal(r.status, 409)
    assert.equal(errCode(r), 'not_exported')
  })
  await test('GET payroll picks the latest version by default and a given version on request', async () => {
    const w = await world()
    w.store.exports.push(exportRecord('villas', 'P1', 2, [card('e1', 'Ana Ruiz', 'A-100', 1500)]))
    const token = await tokenFor(w.store, w.a)
    assert.equal(bodyOf(await get(w.store, '/api/v1/pay-periods/P1/payroll', token)).export.version, 2)
    assert.equal(bodyOf(await get(w.store, '/api/v1/pay-periods/P1/payroll', token, { version: '1' })).export.version, 1)
    assert.equal((await get(w.store, '/api/v1/pay-periods/P1/payroll', token, { version: '9' })).status, 404)
    assert.equal((await get(w.store, '/api/v1/pay-periods/P1/payroll', token, { version: 'x' })).status, 400)
  })
  await test('GET payroll lists the adjustments frozen into the snapshot', async () => {
    const w = await world()
    const snap = w.store.exports[0].snapshot
    snap.adjustments.push({ id: 'a1', employeeId: 'e1', payrollId: 'A-100', employeeName: 'Ana Ruiz', originalPeriod: '2026-11-01', payCode: 'REG', hours: 1, amount: 20, reason: 'Late punch' })
    const b = bodyOf(await get(w.store, '/api/v1/pay-periods/P1/payroll', await tokenFor(w.store, w.a)))
    assert.deepEqual(b.adjustments.map((a: any) => [a.pay_code, a.amount, a.for_period_start]), [['REG', 20, '2026-11-01']])
  })
  await test('GET timecards returns daily lines in date order', async () => {
    const w = await world()
    const r = await get(w.store, '/api/v1/pay-periods/P1/timecards', await tokenFor(w.store, w.a))
    assert.equal(r.status, 200)
    const t = bodyOf(r).data[0]
    assert.equal(t.name, 'Ana Ruiz')
    assert.deepEqual(t.days.map((d: any) => d.date), ['2026-11-16', '2026-11-17'])
    assert.deepEqual(t.days[0].pay_codes, [{ code: 'REG', hours: 8, amount: 200 }])
  })
  await test('GET employees returns payroll id, name, position, rate and status; status filter works', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    const all = bodyOf(await get(w.store, '/api/v1/employees', token))
    assert.deepEqual(all.data.map((e: any) => [e.id, e.payroll_id, e.rate, e.status]), [['e1', 'PAY-e1', 20, 'Active'], ['e2', 'PAY-e2', 20, 'Terminated']])
    assert.deepEqual(bodyOf(await get(w.store, '/api/v1/employees', token, { status: 'terminated' })).data.map((e: any) => e.id), ['e2'])
  })
  await test('GET employees changed_since returns only records changed after that time; unknown change times are left out', async () => {
    const w = await world()
    w.store.employees[0].updatedAt = Date.UTC(2026, 10, 30, 12)
    w.store.employees[1].updatedAt = Date.UTC(2026, 10, 1)
    const token = await tokenFor(w.store, w.a)
    const r = bodyOf(await get(w.store, '/api/v1/employees', token, { changed_since: '2026-11-15T00:00:00Z' }))
    assert.deepEqual(r.data.map((e: any) => e.id), ['e1'])
    assert.equal(r.data[0].updated_at, '2026-11-30T12:00:00.000Z')
    assert.equal((await get(w.store, '/api/v1/employees', token, { changed_since: 'yesterday-ish' })).status, 400)
  })
  await test('GET adjustments returns the community\'s adjustments and filters by the period they go into', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    const all = bodyOf(await get(w.store, '/api/v1/adjustments', token))
    assert.deepEqual(all.data.map((a: any) => [a.id, a.pay_code, a.amount, a.exported]), [['adj1', 'REG', 40, false]])
    assert.equal(bodyOf(await get(w.store, '/api/v1/adjustments', token, { period_id: 'P2' })).data.length, 1)
    assert.equal(bodyOf(await get(w.store, '/api/v1/adjustments', token, { period_id: 'P1' })).data.length, 0)
  })

  // ================================================================ one community can never see another
  await test('ISOLATION: client A lists only its own periods, employees and adjustments (ids overlap with B)', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    const text = JSON.stringify([await get(w.store, '/api/v1/pay-periods', token), await get(w.store, '/api/v1/employees', token), await get(w.store, '/api/v1/adjustments', token)])
    for (const secret of ['Zoe Park', 'Yan Wu', 'B-100', 'B-ONLY', 'Other community', 'oakwood']) assert.ok(!text.includes(secret), `leaked ${secret}`)
    assert.ok(text.includes('Ana Ruiz'))
  })
  await test('ISOLATION: the same period id "P1" gives each community its own payroll and timecards', async () => {
    const w = await world()
    const a = await tokenFor(w.store, w.a)
    const b = await tokenFor(w.store, w.b)
    const pa = bodyOf(await get(w.store, '/api/v1/pay-periods/P1/payroll', a))
    const pb = bodyOf(await get(w.store, '/api/v1/pay-periods/P1/payroll', b))
    assert.deepEqual(pa.data.map((e: any) => e.name), ['Ana Ruiz', 'Ben Okoro'])
    assert.deepEqual(pb.data.map((e: any) => e.name), ['Yan Wu', 'Zoe Park'])
    assert.equal(pa.export.checksum, 'sum-villas-1')
    assert.equal(pb.export.checksum, 'sum-oakwood-1')
    assert.equal(bodyOf(await get(w.store, '/api/v1/pay-periods/P1/timecards', a)).data[0].name, 'Ana Ruiz')
    assert.equal(bodyOf(await get(w.store, '/api/v1/pay-periods/P1/timecards', b)).data[0].name, 'Zoe Park')
  })
  await test('ISOLATION: another community\'s period id looks exactly like one that does not exist (404, same body)', async () => {
    const w = await world()
    const a = await tokenFor(w.store, w.a)
    for (const suffix of ['payroll', 'timecards']) {
      const foreign = await get(w.store, `/api/v1/pay-periods/B-ONLY/${suffix}`, a)
      const missing = await get(w.store, `/api/v1/pay-periods/NOPE/${suffix}`, a)
      assert.equal(foreign.status, 404)
      assert.deepEqual(foreign.body, missing.body)
    }
    assert.equal((await get(w.store, '/api/v1/adjustments', a, { period_id: 'B-ONLY' })).status, 404)
  })
  await test('ISOLATION: client A cannot acknowledge community B\'s period, and B\'s export stays unacknowledged', async () => {
    const w = await world()
    const a = await tokenFor(w.store, w.a)
    const r = await call(w.store, 'POST', '/api/v1/pay-periods/B-ONLY/acknowledge', { token: a, headers: { 'Idempotency-Key': 'k1' }, body: {} })
    assert.equal(r.status, 404)
    assert.ok(w.store.exports.filter((e) => e.communityId === 'oakwood').every((e) => e.acknowledgedAt === null))
  })
  await test('ISOLATION: acknowledging "P1" as A changes A\'s export only, never B\'s "P1"', async () => {
    const w = await world()
    const a = await tokenFor(w.store, w.a)
    assert.equal((await call(w.store, 'POST', '/api/v1/pay-periods/P1/acknowledge', { token: a, headers: { 'Idempotency-Key': 'k1' } })).status, 200)
    assert.notEqual(w.store.exports.find((e) => e.communityId === 'villas' && e.periodId === 'P1')!.acknowledgedAt, null)
    assert.equal(w.store.exports.find((e) => e.communityId === 'oakwood' && e.periodId === 'P1')!.acknowledgedAt, null)
  })
  await test('ISOLATION: B sees the mirror image: nothing of A\'s', async () => {
    const w = await world()
    const b = await tokenFor(w.store, w.b)
    const text = JSON.stringify([await get(w.store, '/api/v1/pay-periods', b), await get(w.store, '/api/v1/pay-periods/P1/payroll', b), await get(w.store, '/api/v1/pay-periods/P1/timecards', b), await get(w.store, '/api/v1/employees', b), await get(w.store, '/api/v1/adjustments', b)])
    for (const secret of ['Ana Ruiz', 'Ben Okoro', 'A-100', 'Missed hours', 'villas', 'P2']) assert.ok(!text.includes(secret), `leaked ${secret}`)
    assert.equal((await get(w.store, '/api/v1/pay-periods/P2/payroll', b)).status, 404)
  })
  await test('ISOLATION: the community comes from the token only; a community in the query or headers is ignored', async () => {
    const w = await world()
    const a = await tokenFor(w.store, w.a)
    const r = await call(w.store, 'GET', '/api/v1/pay-periods', { token: a, query: { community_id: 'oakwood', communityId: 'oakwood' }, headers: { 'X-Community-Id': 'oakwood' } })
    assert.deepEqual(bodyOf(r).data.map((p: any) => p.id), ['P1', 'P2'])
  })
  await test('ISOLATION: even if a store returned another community\'s rows, the handler filters them out', async () => {
    const w = await world()
    const leaky = new MemoryApiStore({ clients: w.store.clients, periods: w.store.periods, exports: w.store.exports, timecards: w.store.timecards, employees: w.store.employees, adjustments: w.store.adjustments })
    leaky.listEmployees = async () => w.store.employees
    leaky.listPeriods = async () => w.store.periods
    leaky.listAdjustments = async () => w.store.adjustments
    const a = await tokenFor(leaky, w.a)
    assert.deepEqual(bodyOf(await get(leaky, '/api/v1/pay-periods', a)).data.map((p: any) => p.id), ['P1', 'P2'])
    assert.deepEqual(bodyOf(await get(leaky, '/api/v1/employees', a)).data.map((e: any) => e.name), ['Ana Ruiz', 'Ben Okoro'])
    assert.deepEqual(bodyOf(await get(leaky, '/api/v1/adjustments', a)).data.map((x: any) => x.name), ['Ana Ruiz'])
  })
  await test('ISOLATION: a cursor made for one community or one route does not work for another', async () => {
    const w = await world()
    const a = await tokenFor(w.store, w.a)
    const b = await tokenFor(w.store, w.b)
    const page1 = bodyOf(await get(w.store, '/api/v1/employees', a, { limit: '1' }))
    assert.ok(page1.next_cursor)
    assert.equal((await get(w.store, '/api/v1/employees', b, { limit: '1', cursor: page1.next_cursor })).status, 400)
    assert.equal((await get(w.store, '/api/v1/pay-periods', a, { limit: '1', cursor: page1.next_cursor })).status, 400)
  })
  await test('ISOLATION: idempotency keys are per community and client: the same key and request in two communities each do their own work', async () => {
    const w = await world()
    const a = await tokenFor(w.store, w.a)
    const b = await tokenFor(w.store, w.b)
    const ra = await call(w.store, 'POST', '/api/v1/pay-periods/P1/acknowledge', { token: a, headers: { 'Idempotency-Key': 'same-key' }, body: { reference: 'batch-1' } })
    const rb = await call(w.store, 'POST', '/api/v1/pay-periods/P1/acknowledge', { token: b, headers: { 'Idempotency-Key': 'same-key' }, body: { reference: 'batch-1' } })
    assert.equal(ra.headers['Idempotent-Replayed'], undefined)
    assert.equal(rb.headers['Idempotent-Replayed'], undefined)
    assert.equal(bodyOf(rb).already_acknowledged, false)
    assert.notEqual(w.store.exports.find((e) => e.communityId === 'oakwood' && e.periodId === 'P1')!.acknowledgedAt, null)
  })
  await test('ISOLATION: two clients of the same community do not share idempotency keys either', async () => {
    const A2 = await client('villas', 'Second client')
    const w = await world()
    w.store.clients.push(A2.client)
    const t1 = await tokenFor(w.store, w.a)
    const t2 = await tokenFor(w.store, A2.creds)
    await call(w.store, 'POST', '/api/v1/pay-periods/P1/acknowledge', { token: t1, headers: { 'Idempotency-Key': 'K' }, body: { reference: 'one' } })
    const r = await call(w.store, 'POST', '/api/v1/pay-periods/P1/acknowledge', { token: t2, headers: { 'Idempotency-Key': 'K' }, body: { reference: 'two' } })
    assert.equal(r.status, 200)
    assert.equal(r.headers['Idempotent-Replayed'], undefined)
    assert.equal(bodyOf(r).already_acknowledged, true)
  })
  await test('ISOLATION: one client using up its rate limit does not slow another community', async () => {
    const A = await client('villas', 'A', ALL_SCOPES, 2)
    const B = await client('oakwood', 'B', ALL_SCOPES, 2)
    const store = new MemoryApiStore({ clients: [A.client, B.client], periods: [period('villas', 'P1', '2026-11-15', '2026-11-28'), period('oakwood', 'P1', '2026-11-15', '2026-11-28')] })
    const ta = await tokenFor(store, A.creds)
    const tb = await tokenFor(store, B.creds)
    for (let i = 0; i < 3; i++) await get(store, '/api/v1/pay-periods', ta)
    assert.equal((await get(store, '/api/v1/pay-periods', ta)).status, 429)
    assert.equal((await get(store, '/api/v1/pay-periods', tb)).status, 200)
  })

  // ================================================================ paging
  const bigStore = async (n: number) => {
    const A = await client('villas', 'A')
    const store = new MemoryApiStore({ clients: [A.client], employees: Array.from({ length: n }, (_, i) => employee('villas', `e${String(i).padStart(3, '0')}`, `Person ${String(i).padStart(3, '0')}`)) })
    return { store, token: await tokenFor(store, A.creds) }
  }
  await test('paging: pages of 2 walk all 5 employees once, in order, with no duplicates and no gaps; the last page has no cursor', async () => {
    const { store, token } = await bigStore(5)
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const r: ApiResponse = await get(store, '/api/v1/employees', token, { limit: '2', ...(cursor ? { cursor } : {}) })
      assert.equal(r.status, 200)
      seen.push(...bodyOf(r).data.map((e: any) => e.id))
      cursor = bodyOf(r).next_cursor
      pages++
    } while (cursor && pages < 10)
    assert.equal(pages, 3)
    assert.deepEqual(seen, ['e000', 'e001', 'e002', 'e003', 'e004'])
  })
  await test('paging: an exact multiple ends cleanly (no empty last page)', async () => {
    const { store, token } = await bigStore(4)
    const p1 = bodyOf(await get(store, '/api/v1/employees', token, { limit: '2' }))
    const p2 = bodyOf(await get(store, '/api/v1/employees', token, { limit: '2', cursor: p1.next_cursor }))
    assert.equal(p2.data.length, 2)
    assert.equal(p2.next_cursor, null)
  })
  await test('paging: the default page is 50 and the maximum is 200', async () => {
    const { store, token } = await bigStore(60)
    const r = bodyOf(await get(store, '/api/v1/employees', token))
    assert.equal(r.data.length, 50)
    assert.ok(r.next_cursor)
    assert.equal((await get(store, '/api/v1/employees', token, { limit: String(MAX_LIMIT) })).status, 200)
  })
  await test('paging: a bad limit (0, 201, text, negative, fractional) is 400', async () => {
    const { store, token } = await bigStore(3)
    for (const limit of ['0', '201', 'abc', '-1', '1.5']) assert.equal((await get(store, '/api/v1/employees', token, { limit })).status, 400, limit)
  })
  await test('paging: a tampered, truncated or invented cursor is 400', async () => {
    const { store, token } = await bigStore(5)
    const cursor = bodyOf(await get(store, '/api/v1/employees', token, { limit: '2' })).next_cursor as string
    const [body, sig] = cursor.split('.')
    assert.equal((await get(store, '/api/v1/employees', token, { cursor: `${body}.${'a'.repeat(sig.length)}` })).status, 400)
    assert.equal((await get(store, '/api/v1/employees', token, { cursor: body })).status, 400)
    assert.equal((await get(store, '/api/v1/employees', token, { cursor: cursor.slice(0, -3) })).status, 400)
    assert.equal((await get(store, '/api/v1/employees', token, { cursor: 'invented' })).status, 400)
    const forged = base64url(new TextEncoder().encode(JSON.stringify({ r: 'listEmployees', c: 'villas', k: '' })))
    assert.equal(errCode(await get(store, '/api/v1/employees', token, { cursor: `${forged}.${sig}` })), 'invalid_cursor')
  })
  await test('paging: it is keyset paging, so a new employee added between pages does not repeat or skip anyone', async () => {
    const { store, token } = await bigStore(4)
    const p1 = bodyOf(await get(store, '/api/v1/employees', token, { limit: '2' }))
    store.employees.push(employee('villas', 'e000a', 'Person 000a'))
    store.employees.push(employee('villas', 'e999', 'Person 999'))
    const p2 = bodyOf(await get(store, '/api/v1/employees', token, { limit: '10', cursor: p1.next_cursor }))
    const ids = [...p1.data, ...p2.data].map((e: any) => e.id)
    assert.equal(new Set(ids).size, ids.length)
    assert.ok(ids.includes('e002') && ids.includes('e003') && ids.includes('e999'))
  })
  await test('paging works on payroll employees and timecards as well', async () => {
    const A = await client('villas', 'A')
    const cards = Array.from({ length: 5 }, (_, i) => card(`e${i}`, `Person ${i}`, `A-${i}`, 100 + i))
    const store = new MemoryApiStore({ clients: [A.client], periods: [period('villas', 'P1', '2026-11-15', '2026-11-28')], exports: [exportRecord('villas', 'P1', 1, cards)] })
    const token = await tokenFor(store, A.creds)
    const p1 = bodyOf(await get(store, '/api/v1/pay-periods/P1/payroll', token, { limit: '3' }))
    const p2 = bodyOf(await get(store, '/api/v1/pay-periods/P1/payroll', token, { limit: '3', cursor: p1.next_cursor }))
    assert.deepEqual([...p1.data, ...p2.data].map((e: any) => e.name), ['Person 0', 'Person 1', 'Person 2', 'Person 3', 'Person 4'])
    assert.equal(p2.next_cursor, null)
  })

  // ================================================================ idempotency
  const ack = (w: World, token: string, key: string | undefined, body?: unknown, path = '/api/v1/pay-periods/P1/acknowledge') => call(w.store, 'POST', path, { token, body, headers: key === undefined ? {} : { 'Idempotency-Key': key } })
  await test('acknowledge needs an Idempotency-Key header', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    const r = await ack(w, token, undefined)
    assert.equal(r.status, 400)
    assert.equal(errCode(r), 'idempotency_key_required')
    assert.equal((await ack(w, token, 'x'.repeat(256))).status, 400)
  })
  await test('acknowledge records the time and the payroll system\'s reference', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    const r = await ack(w, token, 'k1', { reference: 'BATCH-77' })
    assert.equal(r.status, 200)
    assert.deepEqual({ ...bodyOf(r), acknowledged_at: 'x' }, { period_id: 'P1', version: 1, acknowledged_at: 'x', reference: 'BATCH-77', already_acknowledged: false })
    const e = w.store.exports.find((x) => x.communityId === 'villas')!
    assert.equal(e.acknowledgedAt, now)
    assert.equal(e.acknowledgementReference, 'BATCH-77')
    assert.equal(bodyOf(await get(w.store, '/api/v1/pay-periods', token)).data[0].acknowledged, true)
  })
  await test('the same key with the same body replays the first answer without doing anything again', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    const first = await ack(w, token, 'k1', { reference: 'B1' })
    now += 5000
    const again = await ack(w, token, 'k1', { reference: 'B1' })
    assert.equal(again.status, 200)
    assert.deepEqual(again.body, first.body)
    assert.equal(again.headers['Idempotent-Replayed'], 'true')
    assert.equal(w.store.exports.find((x) => x.communityId === 'villas')!.acknowledgedAt, now - 5000)
    assert.equal(first.headers['Idempotent-Replayed'], undefined)
  })
  await test('the same key with a different body or a different period is refused with 422', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    await ack(w, token, 'k1', { reference: 'B1' })
    const r = await ack(w, token, 'k1', { reference: 'B2' })
    assert.equal(r.status, 422)
    assert.equal(errCode(r), 'idempotency_key_reused')
    assert.equal((await ack(w, token, 'k1', { reference: 'B1' }, '/api/v1/pay-periods/P2/acknowledge')).status, 422)
  })
  await test('a new key on an already acknowledged version changes nothing and says so', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    await ack(w, token, 'k1', { reference: 'first' })
    now += 60_000
    const r = await ack(w, token, 'k2', { reference: 'second' })
    assert.equal(r.status, 200)
    assert.equal(bodyOf(r).already_acknowledged, true)
    assert.equal(bodyOf(r).reference, 'first')
    assert.equal(w.store.exports.find((x) => x.communityId === 'villas')!.acknowledgementReference, 'first')
  })
  await test('acknowledging a given version targets that version; an unknown version is 404; a period never exported is 409', async () => {
    const w = await world()
    w.store.exports.push(exportRecord('villas', 'P1', 2, [card('e1', 'Ana Ruiz', 'A-100', 1500)]))
    const token = await tokenFor(w.store, w.a)
    assert.equal(bodyOf(await ack(w, token, 'k1', { version: 1 })).version, 1)
    assert.equal(w.store.exports.find((x) => x.version === 2 && x.communityId === 'villas')!.acknowledgedAt, null)
    assert.equal((await ack(w, token, 'k2', { version: 9 })).status, 404)
    const notYet = await ack(w, token, 'k3', {}, '/api/v1/pay-periods/P2/acknowledge')
    assert.equal(notYet.status, 409)
    assert.equal(errCode(notYet), 'not_exported')
  })
  await test('acknowledge without a version uses the latest', async () => {
    const w = await world()
    w.store.exports.push(exportRecord('villas', 'P1', 2, [card('e1', 'Ana Ruiz', 'A-100', 1500)]))
    const token = await tokenFor(w.store, w.a)
    assert.equal(bodyOf(await ack(w, token, 'k1')).version, 2)
  })
  await test('acknowledge rejects a bad body: not an object, version 0 or text, a very long reference', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    for (const [i, body] of [[1, 'text'], [2, [1]], [3, { version: 0 }], [4, { version: '1' }], [5, { version: 1.5 }], [6, { reference: 5 }], [7, { reference: 'x'.repeat(201) }]] as Array<[number, unknown]>) {
      assert.equal((await ack(w, token, `bad${i}`, body)).status, 400, JSON.stringify(body))
    }
  })
  await test('only successful answers are remembered: a 409 is not replayed once the period has been exported', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    const p2 = '/api/v1/pay-periods/P2/acknowledge'
    assert.equal((await ack(w, token, 'k1', {}, p2)).status, 409)
    w.store.exports.push(exportRecord('villas', 'P2', 1, [card('e1', 'Ana Ruiz', 'A-100', 1500)]))
    const r = await ack(w, token, 'k1', {}, p2)
    assert.equal(r.status, 200)
    assert.equal(r.headers['Idempotent-Replayed'], undefined)
  })

  // ================================================================ rate limits
  await test('rate limit: every answer carries the limit, what is left and when the window resets', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    const r1 = await get(w.store, '/api/v1/pay-periods', token)
    const r2 = await get(w.store, '/api/v1/pay-periods', token)
    assert.equal(r1.headers['X-RateLimit-Limit'], '100')
    assert.equal(r1.headers['X-RateLimit-Remaining'], '99')
    assert.equal(r2.headers['X-RateLimit-Remaining'], '98')
    assert.equal(Number(r1.headers['X-RateLimit-Reset']), Math.ceil((Math.floor(now / 60_000) * 60_000 + 60_000) / 1000))
  })
  await test('rate limit: past the limit the answer is 429 with Retry-After; the next minute starts fresh', async () => {
    const A = await client('villas', 'A', ALL_SCOPES, 3)
    const store = new MemoryApiStore({ clients: [A.client], periods: [period('villas', 'P1', '2026-11-15', '2026-11-28')] })
    const token = await tokenFor(store, A.creds)
    for (let i = 0; i < 3; i++) assert.equal((await get(store, '/api/v1/pay-periods', token)).status, 200)
    const limited = await get(store, '/api/v1/pay-periods', token)
    assert.equal(limited.status, 429)
    assert.equal(errCode(limited), 'rate_limited')
    assert.equal(limited.headers['X-RateLimit-Remaining'], '0')
    const retry = Number(limited.headers['Retry-After'])
    assert.ok(retry >= 1 && retry <= 60)
    now += 60_000
    assert.equal((await get(store, '/api/v1/pay-periods', token)).status, 200)
  })
  await test('rate limit: the limit comes from each client\'s own setting', async () => {
    const A = await client('villas', 'A', ALL_SCOPES, 1)
    const B = await client('villas', 'B', ALL_SCOPES, 5)
    const store = new MemoryApiStore({ clients: [A.client, B.client] })
    const ta = await tokenFor(store, A.creds)
    const tb = await tokenFor(store, B.creds)
    await get(store, '/api/v1/pay-periods', ta)
    assert.equal((await get(store, '/api/v1/pay-periods', ta)).status, 429)
    for (let i = 0; i < 5; i++) assert.equal((await get(store, '/api/v1/pay-periods', tb)).status, 200)
    assert.equal((await get(store, '/api/v1/pay-periods', tb)).status, 429)
  })

  // ================================================================ audit log
  await test('audit: every call is logged with time, request id, client, community, method, path and status', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    await call(w.store, 'GET', '/api/v1/pay-periods', { token })
    const last = w.store.audit[w.store.audit.length - 1]
    assert.equal(last.method, 'GET')
    assert.equal(last.path, '/pay-periods')
    assert.equal(last.status, 200)
    assert.equal(last.communityId, 'villas')
    assert.equal(last.clientId, w.a.clientId)
    assert.equal(last.at, now)
    assert.match(last.requestId, /^r\d+$/)
    const withIp = await handleApiRequest({ method: 'GET', path: '/api/v1/pay-periods', headers: { Authorization: `Bearer ${token}` }, ip: '203.0.113.9' }, deps(w.store))
    assert.equal(withIp.status, 200)
    assert.equal(w.store.audit[w.store.audit.length - 1].ip, '203.0.113.9')
  })
  await test('audit: refused calls are logged too: 401 (no client), 403, 404, 405, 429, token errors', async () => {
    const A = await client('villas', 'A', ['employees:read'], 3)
    const store = new MemoryApiStore({ clients: [A.client] })
    await call(store, 'GET', '/api/v1/employees')
    const token = await tokenFor(store, A.creds)
    await get(store, '/api/v1/pay-periods', token)
    await get(store, '/api/v1/nope', token)
    await call(store, 'DELETE', '/api/v1/employees', { token })
    for (let i = 0; i < 3; i++) await get(store, '/api/v1/employees', token)
    await call(store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'client_credentials', client_id: A.creds.clientId, client_secret: 'bad' } })
    const statuses = store.audit.map((e) => e.status)
    for (const s of [401, 200, 403, 404, 405, 429]) assert.ok(statuses.includes(s), `missing ${s} in ${statuses}`)
    assert.equal(store.audit[0].clientId, null)
    assert.equal(store.audit[0].status, 401)
    assert.ok(store.audit.every((e) => typeof e.requestId === 'string' && e.at === now))
  })
  await test('audit: a rate limited call is attributed to its client; request ids are unique', async () => {
    const A = await client('villas', 'A', ALL_SCOPES, 1)
    const store = new MemoryApiStore({ clients: [A.client] })
    const token = await tokenFor(store, A.creds)
    await get(store, '/api/v1/pay-periods', token)
    await get(store, '/api/v1/pay-periods', token)
    const limited = store.audit.find((e) => e.status === 429)!
    assert.equal(limited.clientId, A.creds.clientId)
    assert.equal(new Set(store.audit.map((e) => e.requestId)).size, store.audit.length)
  })
  await test('audit: the token endpoint logs who asked, and the response carries the request id', async () => {
    const w = await world()
    const r = await call(w.store, 'POST', '/api/v1/oauth/token', { body: { grant_type: 'client_credentials', client_id: w.a.clientId, client_secret: w.a.secret } })
    const e = w.store.audit[w.store.audit.length - 1]
    assert.equal(e.path, '/oauth/token')
    assert.equal(e.clientId, w.a.clientId)
    assert.equal(r.headers['X-Request-Id'], e.requestId)
  })
  await test('audit entries never contain tokens, secrets or response data', async () => {
    const w = await world()
    const token = await tokenFor(w.store, w.a)
    await get(w.store, '/api/v1/employees', token)
    const text = JSON.stringify(w.store.audit)
    assert.ok(!text.includes(token) && !text.includes(w.a.secret) && !text.includes('Ana Ruiz'))
  })

  // ================================================================ webhooks: signing
  const SECRET = 'whsec_test_secret'
  const BODY = '{"id":"evt_1","type":"pay_period.exported"}'
  const T0 = Math.floor(now / 1000)
  await test('webhook signature: header looks like t=<unix>,v1=<hex> and is an HMAC of "t.body"', async () => {
    const h = await signPayload(SECRET, BODY, T0)
    assert.match(h, /^t=\d+,v1=[0-9a-f]{64}$/)
    assert.equal(h, `t=${T0},v1=${await hmacHex(SECRET, `${T0}.${BODY}`)}`)
  })
  await test('webhook signature: a correct signature verifies', async () => {
    assert.deepEqual(await verifySignature(SECRET, BODY, await signPayload(SECRET, BODY, T0), now), { ok: true })
  })
  await test('webhook signature: the wrong secret, a changed body or a changed timestamp fails', async () => {
    const h = await signPayload(SECRET, BODY, T0)
    assert.deepEqual(await verifySignature('other', BODY, h, now), { ok: false, reason: 'bad_signature' })
    assert.deepEqual(await verifySignature(SECRET, BODY + ' ', h, now), { ok: false, reason: 'bad_signature' })
    assert.deepEqual(await verifySignature(SECRET, BODY, h.replace(`t=${T0}`, `t=${T0 + 1}`), now), { ok: false, reason: 'bad_signature' })
  })
  await test('webhook signature: older or newer than five minutes is refused (replay protection); inside five minutes is fine', async () => {
    const h = await signPayload(SECRET, BODY, T0)
    assert.deepEqual(await verifySignature(SECRET, BODY, h, now + 301_000), { ok: false, reason: 'timestamp_out_of_range' })
    assert.deepEqual(await verifySignature(SECRET, BODY, h, now - 301_000), { ok: false, reason: 'timestamp_out_of_range' })
    assert.deepEqual(await verifySignature(SECRET, BODY, h, now + 299_000), { ok: true })
    assert.deepEqual(await verifySignature(SECRET, BODY, h, now + 10 * 60_000, 900), { ok: true })
  })
  await test('webhook signature: a missing or malformed header is refused', async () => {
    for (const h of [undefined, '', 'garbage', `t=${T0}`, `v1=abc`, `t=abc,v1=${'0'.repeat(64)}`]) assert.deepEqual(await verifySignature(SECRET, BODY, h, now), { ok: false, reason: 'malformed' }, String(h))
  })
  await test('webhook signature: during a secret change both v1 signatures are accepted if either matches', async () => {
    const newH = await signPayload('new-secret', BODY, T0)
    const oldH = await signPayload(SECRET, BODY, T0)
    const both = `${newH},${oldH.split(',')[1]}`
    assert.deepEqual(await verifySignature(SECRET, BODY, both, now), { ok: true })
    assert.deepEqual(await verifySignature('new-secret', BODY, both, now), { ok: true })
    assert.equal((await verifySignature('third', BODY, both, now)).ok, false)
  })
  await test('events have an id, type, created time, community and data; there are five event types', () => {
    const e = makeEvent('pay_period.exported', 'villas', { period_id: 'P1' }, now)
    assert.match(e.id, /^evt_/)
    assert.equal(e.created, Math.floor(now / 1000))
    assert.equal(e.community_id, 'villas')
    assert.deepEqual(e.data, { period_id: 'P1' })
    assert.deepEqual(WEBHOOK_EVENTS.map((x) => x.type), ['timecard.approved', 'pay_period.ready_for_export', 'pay_period.exported', 'employee.updated', 'employee.terminated'])
    assert.notEqual(makeEvent('employee.updated', 'villas', {}, now).id, makeEvent('employee.updated', 'villas', {}, now).id)
  })

  // ================================================================ webhooks: delivery and retries
  const sub = (over: Partial<WebhookSubscription> = {}): WebhookSubscription => ({ id: 's1', communityId: 'villas', name: 'Payroll', url: 'https://payroll.example/hook', events: ['pay_period.exported', 'timecard.approved'], secret: SECRET, active: true, consecutiveFailures: 0, lastDeliveryAt: null, lastStatus: null, ...over })
  const recorder = (answers: Array<number | Error> = [200]) => {
    const sent: WebhookRequest[] = []
    let i = 0
    const transport: WebhookTransport = {
      async send(req) {
        sent.push(req)
        const a = answers[Math.min(i++, answers.length - 1)]
        if (a instanceof Error) throw a
        return { status: a }
      },
    }
    return { transport, sent }
  }
  const event = () => makeEvent('pay_period.exported', 'villas', { period_id: 'P1' }, now, 'evt_fixed')

  await test('a delivery is signed so the receiver can verify it with the shared secret (end to end)', async () => {
    const { transport, sent } = recorder()
    const d = await deliverEvent(sub(), event(), transport, now)
    assert.equal(d.status, 'delivered')
    assert.equal(d.nextAttemptAt, null)
    const r = sent[0]
    assert.equal(r.url, 'https://payroll.example/hook')
    assert.equal(r.headers['X-TimeClock-Event'], 'pay_period.exported')
    assert.equal(r.headers['X-TimeClock-Event-Id'], 'evt_fixed')
    assert.deepEqual(await verifySignature(SECRET, r.body, r.headers[SIGNATURE_HEADER], now), { ok: true })
    assert.deepEqual(JSON.parse(r.body), event())
  })
  await test('a 500 answer, a 404 answer and a network error are all failures that schedule the first retry for one minute later', async () => {
    for (const answer of [500, 404, 302, new Error('connect timeout')]) {
      const { transport } = recorder([answer])
      const d = await deliverEvent(sub(), event(), transport, now)
      assert.equal(d.status, 'failed', String(answer))
      assert.equal(d.nextAttemptAt, now + 60_000)
      assert.ok(d.error)
    }
  })
  await test('the retry schedule is 1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours, then the delivery is given up', async () => {
    assert.deepEqual(RETRY_DELAYS_SECONDS, [60, 300, 1800, 7200, 21600])
    assert.equal(MAX_ATTEMPTS, 6)
    for (let attempt = 1; attempt <= 5; attempt++) assert.equal(nextAttemptAt(attempt, now), now + RETRY_DELAYS_SECONDS[attempt - 1] * 1000)
    assert.equal(nextAttemptAt(6, now), null)
    const { transport } = recorder([500])
    const last = await deliverEvent(sub(), event(), transport, now, 6)
    assert.equal(last.status, 'gave_up')
    assert.equal(last.nextAttemptAt, null)
    assert.equal((await deliverEvent(sub(), event(), transport, now, 5)).status, 'failed')
  })
  await test('the retry job resends the SAME body only when it is due, signs it again, and counts the attempt', async () => {
    const store = new MemoryApiStore({ subscriptions: [sub()] })
    const fail = recorder([500])
    const first = await dispatch(store, event(), fail.transport, now)
    assert.equal(first[0].status, 'failed')
    assert.equal((await retryDue(store, recorder().transport, now + 30_000)).length, 0)
    const ok = recorder([200])
    const later = now + 61_000
    const retried = await retryDue(store, ok.transport, later)
    assert.equal(retried.length, 1)
    assert.equal(retried[0].status, 'delivered')
    assert.equal(retried[0].attempt, 2)
    assert.equal(ok.sent[0].body, fail.sent[0].body)
    assert.notEqual(ok.sent[0].headers[SIGNATURE_HEADER], fail.sent[0].headers[SIGNATURE_HEADER])
    assert.deepEqual(await verifySignature(SECRET, ok.sent[0].body, ok.sent[0].headers[SIGNATURE_HEADER], later), { ok: true })
    assert.equal((await retryDue(store, recorder().transport, later + 1000)).length, 0)
  })
  await test('a delivery that keeps failing is tried 6 times in all and then dropped, not retried forever', async () => {
    const store = new MemoryApiStore({ subscriptions: [sub()] })
    const { transport, sent } = recorder([500])
    let t = now
    await dispatch(store, event(), transport, t)
    for (let i = 0; i < 10; i++) {
      t += 7 * 3600 * 1000
      await retryDue(store, transport, t)
    }
    assert.equal(sent.length, MAX_ATTEMPTS)
    assert.deepEqual(store.deliveries.map((d) => d.status), ['failed', 'failed', 'failed', 'failed', 'failed', 'gave_up'])
  })
  await test('dispatch sends only to active subscriptions of the event\'s own community that asked for that event', async () => {
    const store = new MemoryApiStore({
      subscriptions: [
        sub({ id: 'a' }),
        sub({ id: 'off', active: false }),
        sub({ id: 'other-event', events: ['employee.updated'] }),
        sub({ id: 'b', communityId: 'oakwood', url: 'https://b.example/hook' }),
      ],
    })
    const { transport, sent } = recorder()
    const out = await dispatch(store, event(), transport, now)
    assert.deepEqual(out.map((d) => d.subscriptionId), ['a'])
    assert.deepEqual(sent.map((s) => s.url), ['https://payroll.example/hook'])
  })
  await test('dispatch never delivers one community\'s event to another community\'s subscription, even with the same url and events', async () => {
    const store = new MemoryApiStore({ subscriptions: [sub({ id: 'v', communityId: 'villas' }), sub({ id: 'o', communityId: 'oakwood' })] })
    const { transport, sent } = recorder()
    await dispatch(store, makeEvent('pay_period.exported', 'oakwood', { period_id: 'P1' }, now), transport, now)
    assert.equal(sent.length, 1)
    assert.deepEqual(store.deliveries.map((d) => [d.subscriptionId, d.communityId]), [['o', 'oakwood']])
    assert.equal(JSON.parse(sent[0].body).community_id, 'oakwood')
  })
  await test('a failure count goes up with every failed delivery and back to zero on a success', async () => {
    const store = new MemoryApiStore({ subscriptions: [sub()] })
    await dispatch(store, event(), recorder([500]).transport, now)
    await dispatch(store, event(), recorder([500]).transport, now)
    assert.equal(store.subscriptions[0].consecutiveFailures, 2)
    assert.match(store.subscriptions[0].lastStatus ?? '', /500/)
    await dispatch(store, event(), recorder([200]).transport, now)
    assert.equal(store.subscriptions[0].consecutiveFailures, 0)
    assert.match(store.subscriptions[0].lastStatus ?? '', /Delivered \(200\)/)
    assert.equal(store.subscriptions[0].lastDeliveryAt, now)
  })
  await test('after 10 failures in a row the subscription is switched off and gets no more events', async () => {
    const store = new MemoryApiStore({ subscriptions: [sub()] })
    const { transport, sent } = recorder([500])
    for (let i = 0; i < MAX_CONSECUTIVE_FAILURES; i++) await dispatch(store, event(), transport, now)
    assert.equal(store.subscriptions[0].active, false)
    assert.equal(sent.length, MAX_CONSECUTIVE_FAILURES)
    await dispatch(store, event(), transport, now)
    assert.equal(sent.length, MAX_CONSECUTIVE_FAILURES)
  })
  await test('a success in the middle keeps a flaky subscription alive; applyResult never switches an inactive one back on', async () => {
    const s9 = sub({ consecutiveFailures: 9 })
    const okDelivery = await deliverEvent(s9, event(), recorder([200]).transport, now)
    assert.equal(applyResult(s9, okDelivery).active, true)
    assert.equal(applyResult(s9, okDelivery).consecutiveFailures, 0)
    const failDelivery = await deliverEvent(s9, event(), recorder([500]).transport, now)
    assert.equal(applyResult(s9, failDelivery).active, false)
    assert.equal(applyResult(sub({ active: false }), okDelivery).active, false)
  })
  await test('the retry job skips deliveries whose subscription was switched off or removed', async () => {
    const store = new MemoryApiStore({ subscriptions: [sub()] })
    await dispatch(store, event(), recorder([500]).transport, now)
    store.subscriptions[0].active = false
    const { transport, sent } = recorder()
    assert.equal((await retryDue(store, transport, now + 120_000)).length, 0)
    assert.equal(sent.length, 0)
    const store2 = new MemoryApiStore({ subscriptions: [sub()] })
    await dispatch(store2, event(), recorder([500]).transport, now)
    store2.subscriptions = []
    assert.equal((await retryDue(store2, transport, now + 120_000)).length, 0)
  })
  await test('buildRequest signs with the time of the attempt', async () => {
    const r = await buildRequest(sub(), event(), 'body', now)
    assert.match(r.headers[SIGNATURE_HEADER], new RegExp(`^t=${Math.floor(now / 1000)},v1=`))
  })

  // ================================================================ the OpenAPI spec
  const spec = buildOpenApi() as any
  const op = (route: { path: string; method: string }) => spec.paths[route.path]?.[route.method.toLowerCase()]
  await test('openapi: every route in the table is in the spec with the same method, and nothing else is', () => {
    for (const r of ROUTES) assert.ok(op(r), `${r.method} ${r.path} missing from the spec`)
    const specOps = Object.entries(spec.paths).flatMap(([p, ops]) => Object.keys(ops as object).map((m) => `${m.toUpperCase()} ${p}`))
    assert.deepEqual(specOps.sort(), ROUTES.map((r) => `${r.method} ${r.path}`).sort())
    assert.equal(spec.openapi, '3.0.3')
    assert.equal(spec.servers[0].url, '/api/v1')
  })
  await test('openapi: operation ids are unique and equal the route ids', () => {
    const ids = ROUTES.map((r) => op(r).operationId)
    assert.deepEqual(ids, ROUTES.map((r) => r.id))
    assert.equal(new Set(ids).size, ids.length)
  })
  await test('openapi: every {path parameter} is declared, and every paged route has limit and cursor', () => {
    for (const r of ROUTES) {
      const params = op(r).parameters as Array<{ name: string; in: string }>
      for (const m of r.path.matchAll(/\{(\w+)\}/g)) assert.ok(params.some((p) => p.in === 'path' && p.name === m[1]), `${r.path} {${m[1]}}`)
      if (r.paged) for (const n of ['limit', 'cursor']) assert.ok(params.some((p) => p.in === 'query' && p.name === n), `${r.path} ${n}`)
    }
  })
  await test('openapi: protected routes need the bearer token with their scope; the token and spec routes need none', () => {
    for (const r of ROUTES) {
      if (r.scope) assert.deepEqual(op(r).security, [{ bearerAuth: [r.scope] }], r.path)
      else assert.deepEqual(op(r).security, [], r.path)
    }
    assert.equal(spec.components.securitySchemes.bearerAuth.scheme, 'bearer')
    for (const s of ALL_SCOPES) assert.ok(spec.components.securitySchemes.bearerAuth.description.includes(s), s)
  })
  await test('openapi: the acknowledge call documents the required Idempotency-Key and its 409 and 422 answers', () => {
    const ackOp = spec.paths['/pay-periods/{id}/acknowledge'].post
    const key = ackOp.parameters.find((p: any) => p.name === 'Idempotency-Key')
    assert.ok(key && key.in === 'header' && key.required === true)
    assert.ok(ackOp.responses['409'] && ackOp.responses['422'] && ackOp.responses['429'])
    assert.ok(!spec.paths['/pay-periods'].get.parameters.some((p: any) => p.name === 'Idempotency-Key'))
  })
  await test('openapi: every $ref points at a schema that exists, and error answers use the Error schema', () => {
    const refs: string[] = []
    const walk = (x: unknown): void => {
      if (Array.isArray(x)) x.forEach(walk)
      else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) k === '$ref' ? refs.push(String(v)) : walk(v)
    }
    walk(spec)
    assert.ok(refs.length > 10)
    for (const r of refs) assert.ok(spec.components.schemas[r.replace('#/components/schemas/', '')], r)
    assert.equal(spec.paths['/employees'].get.responses['401'].content['application/json'].schema.$ref, '#/components/schemas/Error')
    for (const r of ROUTES) assert.ok(SCHEMAS[r.response], `${r.response} schema`)
  })
  await test('openapi: the webhook section lists the same five events the code sends and explains the signature', () => {
    assert.deepEqual(spec['x-webhooks'].events.map((e: any) => e.type), WEBHOOK_EVENTS.map((e) => e.type))
    assert.match(spec['x-webhooks'].signature, /X-TimeClock-Signature/)
    assert.deepEqual(SCHEMAS.WebhookEvent.properties && (SCHEMAS.WebhookEvent as any).properties.type.enum, WEBHOOK_EVENTS.map((e) => e.type))
  })
  await test('openapi: the served spec is the same document the builder makes', async () => {
    const w = await world()
    assert.deepEqual((await call(w.store, 'GET', '/api/v1/openapi.json')).body, buildOpenApi())
  })

  // ================================================================ connectors
  const w0 = await world()
  const snapshot = w0.store.exports[0].snapshot
  await test('FileExportConnector makes the Generic CSV from the snapshot, with a checksum and a reference', async () => {
    const c = new FileExportConnector()
    const r = await c.push(snapshot, { profile: PROFILE, codeMap: CODE_MAP, version: 1 })
    assert.equal(r.ok, true)
    assert.equal(r.fileName, 'payroll_20261115_20261128_v1.csv')
    assert.match(r.contents ?? '', /^Employee ID,Payroll ID,Employee Name/)
    assert.ok((r.contents ?? '').includes('Ana Ruiz'))
    assert.equal(r.rows, 4)
    assert.match(r.checksum ?? '', /^[0-9a-f]{64}$/)
    assert.match(r.reference, /^file:payroll_20261115_20261128_v1\.csv:/)
  })
  await test('FileExportConnector status: unknown reference, then delivered, then acknowledged once payroll confirms', async () => {
    const c = new FileExportConnector()
    assert.equal((await c.status('file:nope')).state, 'unknown')
    const r = await c.push(snapshot, { profile: PROFILE, codeMap: CODE_MAP, version: 1 })
    assert.equal((await c.status(r.reference)).state, 'delivered')
    assert.equal(c.markAcknowledged(r.reference), true)
    assert.equal((await c.status(r.reference)).state, 'acknowledged')
    assert.equal(c.markAcknowledged('file:nope'), false)
  })
  await test('FileExportConnector refuses a snapshot whose rows do not add up to its timecards', async () => {
    const c = new FileExportConnector()
    const bad = JSON.parse(JSON.stringify(snapshot))
    bad.employees[0].grossPay += 500
    const r = await c.push(bad, { profile: PROFILE, codeMap: CODE_MAP, version: 1 })
    assert.equal(r.ok, false)
    assert.match(r.message, /adds up to/)
    assert.equal(r.reference, '')
  })
  await test('FileExportConnector does not change the snapshot it is given', async () => {
    const before = JSON.stringify(snapshot)
    await new FileExportConnector().push(snapshot, { profile: PROFILE, codeMap: CODE_MAP, version: 2 })
    assert.equal(JSON.stringify(snapshot), before)
  })
  await test('FakeConnector records pushes, returns a reference and reports the status it is told to', async () => {
    const f = new FakeConnector()
    const r = await f.push(snapshot)
    assert.equal(r.ok, true)
    assert.equal(f.pushed.length, 1)
    assert.equal((await f.status(r.reference)).state, 'pending')
    f.states.set(r.reference, { state: 'acknowledged', message: 'Imported' })
    assert.equal((await f.status(r.reference)).state, 'acknowledged')
    f.nextPush = { ok: false, message: 'Provider is down' }
    const bad = await f.push(snapshot)
    assert.deepEqual([bad.ok, bad.reference, bad.message], [false, '', 'Provider is down'])
    assert.equal((await f.status('x')).state, 'unknown')
  })
  await test('the connector registry has the file connector built in, accepts new ones by name, and knows nothing else', () => {
    assert.ok(getConnector('file'))
    assert.equal(getConnector('everee'), null)
    registerConnector(new FakeConnector('everee'))
    assert.equal(getConnector('everee')?.name, 'everee')
    assert.deepEqual(listConnectors(), ['everee', 'file'])
    clearConnectors()
    assert.deepEqual(listConnectors(), [])
  })

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
}

void main()
