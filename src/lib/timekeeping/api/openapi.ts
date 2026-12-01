// Public API (v1) — the published OpenAPI 3.0.3 description, built from the same route table the handler uses.

import { ROUTES } from './routes.ts'
import type { RouteDef } from './routes.ts'
import { API_PREFIX, SCOPE_LABEL } from './types.ts'
import { WEBHOOK_EVENTS } from './webhooks.ts'

type Json = Record<string, unknown>

const str = (description?: string): Json => ({ type: 'string', ...(description ? { description } : {}) })
const num = (description?: string): Json => ({ type: 'number', ...(description ? { description } : {}) })
const arr = (items: Json): Json => ({ type: 'array', items })
const ref = (name: string): Json => ({ $ref: `#/components/schemas/${name}` })
const obj = (properties: Record<string, Json>, required?: string[]): Json => ({ type: 'object', properties, ...(required ? { required } : {}) })
const page = (item: string): Json => obj({ data: arr(ref(item)), next_cursor: { type: 'string', nullable: true, description: 'Pass as cursor to get the next page; null on the last page.' } }, ['data', 'next_cursor'])

const PAY_CODE: Json = { type: 'string', enum: ['REG', 'OT', 'DT', 'EVE', 'NIGHT', 'WKND', 'HOL', 'HOL_WORKED', 'SICK', 'PTO', 'BONUS'], description: 'Our pay code. Premium codes (EVE, NIGHT, WKND, HOL_WORKED, BONUS) are paid on top of the base hours.' }

export const SCHEMAS: Record<string, Json> = {
  Error: obj({ error: obj({ code: str('A short machine-readable code, e.g. not_found.'), message: str('A sentence a person can read.') }, ['code', 'message']) }, ['error']),
  Token: obj({ access_token: str(), token_type: { type: 'string', enum: ['Bearer'] }, expires_in: { type: 'integer', description: 'Seconds.' }, scope: str('Space separated scopes granted.') }, ['access_token', 'token_type', 'expires_in', 'scope']),
  OpenApiDocument: { type: 'object', description: 'This document.' },
  PayCodeAmount: obj({ code: PAY_CODE, hours: num(), amount: num('Dollars.') }, ['code', 'hours', 'amount']),
  PayPeriod: obj(
    {
      id: str(),
      start: { type: 'string', format: 'date' },
      end: { type: 'string', format: 'date' },
      status: { type: 'string', enum: ['open', 'closed', 'exported'] },
      latest_export_version: { type: 'integer', nullable: true },
      acknowledged: { type: 'boolean' },
    },
    ['id', 'start', 'end', 'status', 'latest_export_version', 'acknowledged'],
  ),
  PayPeriodPage: page('PayPeriod'),
  PayrollEmployee: obj(
    {
      employee_id: str(),
      payroll_id: str(),
      name: str(),
      position: str(),
      paid_hours: num('Hours worked (regular, overtime and double time).'),
      gross_pay: num(),
      pay_codes: arr(ref('PayCodeAmount')),
      supervisor_approved_by: { type: 'string', nullable: true },
      director_approved_by: { type: 'string', nullable: true },
    },
    ['employee_id', 'payroll_id', 'name', 'pay_codes', 'gross_pay'],
  ),
  PayrollAdjustmentLine: obj({ employee_id: str(), payroll_id: str(), name: str(), pay_code: PAY_CODE, hours: num(), amount: num(), reason: str(), for_period_start: { type: 'string', format: 'date' } }, ['employee_id', 'pay_code', 'hours', 'amount']),
  PayrollPage: obj(
    {
      period: obj({ id: str(), start: { type: 'string', format: 'date' }, end: { type: 'string', format: 'date' } }, ['id', 'start', 'end']),
      export: obj({ version: { type: 'integer' }, file_name: str(), checksum: str('SHA-256 of the exported file.'), rows: { type: 'integer' }, total_hours: num(), total_amount: num(), sent_at: { type: 'string', format: 'date-time', nullable: true }, acknowledged_at: { type: 'string', format: 'date-time', nullable: true } }, ['version', 'checksum']),
      data: arr(ref('PayrollEmployee')),
      adjustments: arr(ref('PayrollAdjustmentLine')),
      next_cursor: { type: 'string', nullable: true },
    },
    ['period', 'export', 'data', 'next_cursor'],
  ),
  TimecardDay: obj({ date: { type: 'string', format: 'date' }, pay_codes: arr(ref('PayCodeAmount')) }, ['date', 'pay_codes']),
  Timecard: obj(
    {
      employee_id: str(),
      payroll_id: str(),
      name: str(),
      position: str(),
      status: { type: 'string', enum: ['open', 'employee_confirmed', 'supervisor_approved', 'director_approved', 'exported'] },
      paid_hours: num(),
      gross_pay: num(),
      days: arr(ref('TimecardDay')),
    },
    ['employee_id', 'status', 'days'],
  ),
  TimecardPage: page('Timecard'),
  Employee: obj({ id: str(), payroll_id: { type: 'string', nullable: true }, name: str(), position: str(), rate: { type: 'number', nullable: true, description: 'Current hourly rate.' }, status: str(), updated_at: { type: 'string', format: 'date-time', nullable: true } }, ['id', 'name', 'status']),
  EmployeePage: page('Employee'),
  Adjustment: obj({ id: str(), employee_id: str(), payroll_id: { type: 'string', nullable: true }, name: str(), original_period_id: str(), target_period_id: str(), pay_code: PAY_CODE, hours: num(), amount: num(), reason: str(), exported: { type: 'boolean' } }, ['id', 'employee_id', 'pay_code', 'hours', 'amount']),
  AdjustmentPage: page('Adjustment'),
  AcknowledgeRequest: obj({ version: { type: 'integer', description: 'Which export version. Default: the latest.' }, reference: str('Your own batch or import id, kept with the acknowledgement.') }),
  Acknowledgement: obj({ period_id: str(), version: { type: 'integer' }, acknowledged_at: { type: 'string', format: 'date-time' }, reference: { type: 'string', nullable: true }, already_acknowledged: { type: 'boolean' } }, ['period_id', 'version', 'acknowledged_at', 'already_acknowledged']),
  WebhookEvent: obj({ id: str(), type: { type: 'string', enum: WEBHOOK_EVENTS.map((e) => e.type) }, created: { type: 'integer', description: 'Unix seconds.' }, community_id: str(), data: { type: 'object' } }, ['id', 'type', 'created', 'community_id', 'data']),
}

const ERRORS: Record<string, string> = {
  '400': 'The request is not valid (bad cursor, limit or date).',
  '401': 'Missing, expired or invalid token.',
  '403': 'The token does not have the scope this call needs.',
  '404': 'Not found. Also returned for anything that belongs to another community.',
  '409': 'The request is valid but cannot be done yet (for example the period was not exported).',
  '422': 'The Idempotency-Key was already used with a different request.',
  '429': 'Too many requests. Wait for Retry-After seconds.',
}

/** The path as it appears in the spec (relative to the /api/v1 server). */
export const specPath = (route: RouteDef): string => route.path

/** Which error answers a route can give. */
function errorCodes(route: RouteDef): string[] {
  if (route.id === 'openapi') return []
  if (route.id === 'token') return ['400', '401', '429']
  const codes = ['401', '403', '429']
  if (route.paged || route.idempotent) codes.unshift('400')
  if (route.path.includes('{') || route.id === 'listAdjustments') codes.push('404')
  if (route.id === 'periodPayroll' || route.id === 'acknowledge') codes.push('409')
  if (route.idempotent) codes.push('422')
  return codes.sort()
}

function operation(route: RouteDef): Json {
  const parameters: Json[] = []
  for (const seg of route.path.split('/')) if (seg.startsWith('{')) parameters.push({ name: seg.slice(1, -1), in: 'path', required: true, schema: { type: 'string' } })
  for (const q of route.query) parameters.push({ name: q.name, in: 'query', required: false, description: q.description, schema: q.schema })
  if (route.idempotent) parameters.push({ name: 'Idempotency-Key', in: 'header', required: true, description: 'A unique value you choose per logical request (1 to 255 characters). Repeating it with the same body replays the first answer.', schema: { type: 'string', minLength: 1, maxLength: 255 } })
  const responses: Record<string, Json> = {
    '200': { description: 'Success.', content: { 'application/json': { schema: ref(route.response) } } },
  }
  const errors = errorCodes(route)
  for (const c of errors) responses[c] = { description: ERRORS[c], content: { 'application/json': { schema: ref('Error') } } }
  const op: Json = {
    operationId: route.id,
    summary: route.summary,
    description: route.scope ? `${route.description}\n\nRequires scope: ${route.scope}.` : route.description,
    tags: [route.path.startsWith('/oauth') ? 'Authentication' : route.id === 'openapi' ? 'Reference' : route.id === 'listEmployees' ? 'Employees' : route.id === 'listAdjustments' ? 'Adjustments' : 'Pay periods'],
    parameters,
    responses,
  }
  if (route.scope) op.security = [{ bearerAuth: [route.scope] }]
  else op.security = []
  if (route.id === 'token') op.requestBody = { required: true, content: { 'application/json': { schema: obj({ grant_type: { type: 'string', enum: ['client_credentials'] }, client_id: str(), client_secret: str() }, ['grant_type']) }, 'application/x-www-form-urlencoded': { schema: obj({ grant_type: str(), client_id: str(), client_secret: str() }, ['grant_type']) } } }
  if (route.id === 'acknowledge') op.requestBody = { required: false, content: { 'application/json': { schema: ref('AcknowledgeRequest') } } }
  return op
}

export function buildOpenApi(): Json {
  const paths: Record<string, Json> = {}
  for (const r of ROUTES) (paths[specPath(r)] ??= {})[r.method.toLowerCase()] = operation(r)
  return {
    openapi: '3.0.3',
    info: {
      title: 'Time & Attendance payroll API',
      version: '1.0.0',
      description:
        'Read approved payroll, timecards, employees and adjustments for your community, and confirm that a payroll file was imported. Every call is made with an access token from the client credentials flow, is limited to your own community, is rate limited per client, and is written to an audit log. Webhooks (see x-webhooks) are signed with HMAC-SHA256 and retried with backoff.',
    },
    servers: [{ url: API_PREFIX, description: 'Your community site, under /api/v1' }],
    tags: [{ name: 'Authentication' }, { name: 'Pay periods' }, { name: 'Employees' }, { name: 'Adjustments' }, { name: 'Reference' }],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', description: `Token from POST /oauth/token. Scopes: ${Object.entries(SCOPE_LABEL).map(([k, v]) => `${k} (${v})`).join('; ')}.` },
      },
      schemas: SCHEMAS,
    },
    'x-webhooks': {
      signature: 'Header X-TimeClock-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" using your shared secret>. Reject if t is more than 5 minutes old.',
      retries: 'A delivery that does not get a 2xx answer is retried after 1 minute, 5 minutes, 30 minutes, 2 hours and 6 hours, then dropped.',
      events: WEBHOOK_EVENTS.map((e) => ({ type: e.type, description: e.description })),
      payload: ref('WebhookEvent'),
    },
  }
}
