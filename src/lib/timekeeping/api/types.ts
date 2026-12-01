// Public API (v1) — shared shapes. Framework-free: nothing here knows about HTTP servers or the platform, so BlueStep can
// host the handlers as they are. Times inside records are epoch milliseconds; the JSON the API returns uses ISO strings.

import type { PayrollSnapshot } from '../payroll.ts'
import type { PayCode } from '../types.ts'
import type { CodeTotals } from '../types.ts'

export const API_PREFIX = '/api/v1'

export type Scope = 'payroll:read' | 'timecards:read' | 'employees:read' | 'adjustments:read' | 'payroll:acknowledge'

export const ALL_SCOPES: Scope[] = ['payroll:read', 'timecards:read', 'employees:read', 'adjustments:read', 'payroll:acknowledge']

export const SCOPE_LABEL: Record<Scope, string> = {
  'payroll:read': 'Read the approved payroll for a pay period',
  'timecards:read': 'Read daily timecard lines',
  'employees:read': 'Read employees (payroll ID, name, position, rate, status)',
  'adjustments:read': 'Read payroll adjustments',
  'payroll:acknowledge': 'Tell us a payroll file was imported',
}

export interface ApiRequest {
  method: string
  /** The path, with or without the /api/v1 prefix, and without the query string. */
  path: string
  query?: Record<string, string>
  /** Header names are matched case-insensitively. */
  headers?: Record<string, string>
  /** Parsed JSON (or a form object for the token endpoint). */
  body?: unknown
  ip?: string
}

export interface ApiResponse {
  status: number
  headers: Record<string, string>
  body: unknown
}

export interface ApiClient {
  /** The platform row id. */
  id: string
  /** The public client id partners send ("tc_..."). Unique across communities. */
  clientId: string
  name: string
  communityId: string
  /** "salt:hash": a salted SHA-256 of the secret. The secret itself is never stored. */
  secretHash: string
  scopes: Scope[]
  rateLimitPerMinute: number
  active: boolean
  createdAt: number
  lastUsedAt: number | null
}

export interface ApiPeriod {
  id: string
  communityId: string
  start: string
  end: string
  status: 'open' | 'closed' | 'exported'
  deadline: string | null
}

/** One export of one pay period (version 1, 2, ...), with the frozen snapshot it was made from. */
export interface ApiExportRecord {
  id: string
  communityId: string
  periodId: string
  version: number
  fileName: string
  checksum: string
  rows: number
  totalHours: number
  totalAmount: number
  sentAt: number | null
  acknowledgedAt: number | null
  /** What the payroll system called the import (its batch id), when it acknowledged. */
  acknowledgementReference: string | null
  snapshot: PayrollSnapshot
}

/** One person's saved, approved timecard for a period, with its daily lines. */
export interface ApiTimecard {
  communityId: string
  periodId: string
  employeeId: string
  employeeName: string
  payrollId: string
  position: string
  status: 'open' | 'employee_confirmed' | 'supervisor_approved' | 'director_approved' | 'exported'
  paidHours: number
  grossPay: number
  totals: CodeTotals
  lines: Array<{ date: string; codes: CodeTotals }>
}

export interface ApiEmployee {
  id: string
  communityId: string
  payrollId: string | null
  name: string
  position: string
  /** Current hourly rate, or null when the person has none (salaried, agency). */
  rate: number | null
  status: string
  /** When the record last changed (epoch ms), or null when the platform did not say. Used for changed_since. */
  updatedAt: number | null
}

export interface ApiAdjustment {
  id: string
  communityId: string
  employeeId: string
  employeeName: string
  payrollId: string | null
  originalPeriodId: string
  targetPeriodId: string
  payCode: PayCode
  hours: number
  amount: number
  reason: string
  /** Set once an export included it. */
  exportId: string | null
  createdAt: number | null
}

export interface AuditEntry {
  at: number
  requestId: string
  communityId: string | null
  clientId: string | null
  method: string
  path: string
  status: number
  ip: string | null
}

export interface IdempotencyRecord {
  /** Scoped: community, client and the partner's key. */
  scopeKey: string
  fingerprint: string
  status: number
  body: unknown
  at: number
}

export type WebhookEventType = 'timecard.approved' | 'pay_period.ready_for_export' | 'pay_period.exported' | 'employee.updated' | 'employee.terminated'

export interface WebhookSubscription {
  id: string
  communityId: string
  name: string
  url: string
  events: WebhookEventType[]
  /** The shared secret. Held by the server only; the platform form keeps just the last four characters. */
  secret: string
  active: boolean
  /** Failed deliveries in a row. A success resets it. */
  consecutiveFailures: number
  lastDeliveryAt: number | null
  lastStatus: string | null
}

export interface WebhookEvent {
  id: string
  type: WebhookEventType
  /** Unix seconds. */
  created: number
  community_id: string
  data: unknown
}

export type DeliveryStatus = 'delivered' | 'failed' | 'gave_up'

export interface WebhookDelivery {
  id: string
  subscriptionId: string
  communityId: string
  eventId: string
  eventType: WebhookEventType
  /** The exact body that was (and will be) sent, so a retry sends the same bytes. */
  body: string
  /** 1 for the first try. */
  attempt: number
  at: number
  status: DeliveryStatus
  httpStatus: number | null
  error: string | null
  /** When the next retry is due; null once delivered or given up. */
  nextAttemptAt: number | null
}
