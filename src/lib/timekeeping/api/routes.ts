// Public API (v1) — the route table. The handler and the OpenAPI spec are both built from THIS list, so they cannot drift:
// a test checks every route appears in the spec and every spec path is a route.

import type { Scope } from './types.ts'

export type RouteId = 'token' | 'openapi' | 'listPeriods' | 'periodPayroll' | 'periodTimecards' | 'listEmployees' | 'listAdjustments' | 'acknowledge'

export interface QueryParamDef {
  name: string
  description: string
  schema: { type: 'string' | 'integer'; format?: string; enum?: string[]; minimum?: number; maximum?: number; default?: number }
}

export interface RouteDef {
  id: RouteId
  method: 'GET' | 'POST'
  /** Relative to /api/v1. {id} is a path parameter. */
  path: string
  /** null = no token needed (the token endpoint and the published spec). */
  scope: Scope | null
  summary: string
  description: string
  paged: boolean
  idempotent: boolean
  query: QueryParamDef[]
  /** The name of the success schema in the spec's components. */
  response: string
}

const PAGE: QueryParamDef[] = [
  { name: 'limit', description: 'How many items to return (1 to 200, default 50).', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 } },
  { name: 'cursor', description: 'The next_cursor from the previous page. Opaque: do not build or change it.', schema: { type: 'string' } },
]

export const ROUTES: RouteDef[] = [
  {
    id: 'token',
    method: 'POST',
    path: '/oauth/token',
    scope: null,
    summary: 'Get an access token',
    description: 'OAuth2 client credentials. Send grant_type=client_credentials with client_id and client_secret in the body, or the id and secret as HTTP Basic. Tokens last one hour.',
    paged: false,
    idempotent: false,
    query: [],
    response: 'Token',
  },
  {
    id: 'openapi',
    method: 'GET',
    path: '/openapi.json',
    scope: null,
    summary: 'This specification',
    description: 'The OpenAPI description of this API. No token needed.',
    paged: false,
    idempotent: false,
    query: [],
    response: 'OpenApiDocument',
  },
  {
    id: 'listPeriods',
    method: 'GET',
    path: '/pay-periods',
    scope: 'payroll:read',
    summary: 'List pay periods',
    description: 'Pay periods for your community, oldest first, with whether each was exported and acknowledged.',
    paged: true,
    idempotent: false,
    query: PAGE,
    response: 'PayPeriodPage',
  },
  {
    id: 'periodPayroll',
    method: 'GET',
    path: '/pay-periods/{id}/payroll',
    scope: 'payroll:read',
    summary: 'Approved payroll for a pay period',
    description: 'The approved, frozen payroll snapshot by employee and pay code, exactly as it was exported. Returns the latest version unless version is given. 409 until the period has been exported.',
    paged: true,
    idempotent: false,
    query: [{ name: 'version', description: 'A specific export version. Default: the latest.', schema: { type: 'integer', minimum: 1 } }, ...PAGE],
    response: 'PayrollPage',
  },
  {
    id: 'periodTimecards',
    method: 'GET',
    path: '/pay-periods/{id}/timecards',
    scope: 'timecards:read',
    summary: 'Daily timecard lines for a pay period',
    description: 'Each employee\'s saved timecard for the period, with pay-code hours and amounts by day.',
    paged: true,
    idempotent: false,
    query: PAGE,
    response: 'TimecardPage',
  },
  {
    id: 'listEmployees',
    method: 'GET',
    path: '/employees',
    scope: 'employees:read',
    summary: 'List employees',
    description: 'Payroll ID, name, position, current hourly rate and status. Use changed_since to get only records that changed after a time (ISO 8601).',
    paged: true,
    idempotent: false,
    query: [
      { name: 'changed_since', description: 'Only employees changed after this time, e.g. 2026-11-30T00:00:00Z.', schema: { type: 'string', format: 'date-time' } },
      { name: 'status', description: 'Only employees with this status, e.g. Active or Terminated.', schema: { type: 'string' } },
      ...PAGE,
    ],
    response: 'EmployeePage',
  },
  {
    id: 'listAdjustments',
    method: 'GET',
    path: '/adjustments',
    scope: 'adjustments:read',
    summary: 'List payroll adjustments',
    description: 'Corrections to earlier pay periods that are paid in a later period\'s file. Filter by the pay period they go into.',
    paged: true,
    idempotent: false,
    query: [{ name: 'period_id', description: 'Only adjustments that go into this pay period.', schema: { type: 'string' } }, ...PAGE],
    response: 'AdjustmentPage',
  },
  {
    id: 'acknowledge',
    method: 'POST',
    path: '/pay-periods/{id}/acknowledge',
    scope: 'payroll:acknowledge',
    summary: 'Confirm a payroll file was imported',
    description: 'The payroll system confirms it imported an export. Requires an Idempotency-Key header. Repeating the same call (same key, same body) returns the first answer; acknowledging an already acknowledged version changes nothing.',
    paged: false,
    idempotent: true,
    query: [],
    response: 'Acknowledgement',
  },
]

export interface RouteMatch {
  route: RouteDef
  params: Record<string, string>
}

/** Matches a method and a path (relative to /api/v1, no trailing slash) against the table. */
export function matchRoute(method: string, relPath: string): { match: RouteMatch | null; methodNotAllowed: boolean } {
  const parts = relPath.split('/').filter(Boolean)
  let pathMatched = false
  for (const route of ROUTES) {
    const want = route.path.split('/').filter(Boolean)
    if (want.length !== parts.length) continue
    const params: Record<string, string> = {}
    let ok = true
    for (let i = 0; i < want.length; i++) {
      const w = want[i]
      if (w.startsWith('{') && w.endsWith('}')) params[w.slice(1, -1)] = decodeURIComponent(parts[i])
      else if (w !== parts[i]) {
        ok = false
        break
      }
    }
    if (!ok) continue
    pathMatched = true
    if (route.method === method.toUpperCase()) return { match: { route, params }, methodNotAllowed: false }
  }
  return { match: null, methodNotAllowed: pathMatched }
}
