// Time & Attendance — API clients and webhook subscriptions on the platform forms (reads and writes).
//
// A client's secret is stored ONLY as a salted hash (the form field is "Secret Hash"). A webhook's shared secret is held by
// the server; the platform form keeps just its last four characters, so the full secret is shown once, when it is made.

import { createRow, updateRow } from '../scheduleWrite.ts'
import { flag, num, text } from '../staff.ts'
import { ALL_SCOPES } from './api/types.ts'
import type { ApiClient, Scope, WebhookEventType, WebhookSubscription } from './api/types.ts'
import { WEBHOOK_EVENTS } from './api/webhooks.ts'
import { nowMinutes, readRows } from './data.ts'
import { FIELD, FORM, OPTION } from './forms.ts'
import { minuteToPlatform, platformToMinute } from './format.ts'

/** The only community there is in this sandbox. The real platform has one per community site. */
export const SANDBOX_COMMUNITY = 'villas'

const lower = (s: string | null): string => (s ?? '').toLowerCase()

export const EVENT_OPTION: Record<WebhookEventType, string> = {
  'timecard.approved': OPTION.webhookEvent.timecard_approved,
  'pay_period.ready_for_export': OPTION.webhookEvent.ready_for_export,
  'pay_period.exported': OPTION.webhookEvent.exported,
  'employee.updated': OPTION.webhookEvent.employee_updated,
  'employee.terminated': OPTION.webhookEvent.employee_terminated,
}

/** Reads the event types out of the text the platform returns for the multi-select ("Timecard approved, Exported"). */
export function eventsFromText(t: string | null): WebhookEventType[] {
  const s = lower(t)
  const out: WebhookEventType[] = []
  if (s.includes('approved')) out.push('timecard.approved')
  if (s.includes('ready')) out.push('pay_period.ready_for_export')
  if (/exported/.test(s)) out.push('pay_period.exported')
  if (s.includes('employee updated') || (s.includes('updated') && !s.includes('terminated'))) out.push('employee.updated')
  if (s.includes('terminated')) out.push('employee.terminated')
  return WEBHOOK_EVENTS.map((e) => e.type).filter((e) => out.includes(e))
}

export function scopesFromText(t: string | null): Scope[] {
  const parts = (t ?? '').split(/[,\s]+/).filter(Boolean)
  return ALL_SCOPES.filter((s) => parts.includes(s))
}

// ---------------------------------------------------------------- clients

export async function fetchApiClients(): Promise<ApiClient[]> {
  const rows = await readRows(FORM.apiClient, FIELD.apiClient)
  return rows
    .map((r): ApiClient | null => {
      const clientId = text(r.data, 'Client ID')
      if (!clientId) return null
      return {
        id: r.id,
        clientId,
        name: text(r.data, 'Client Name') ?? clientId,
        communityId: SANDBOX_COMMUNITY,
        secretHash: text(r.data, 'Secret Hash') ?? '',
        scopes: scopesFromText(text(r.data, 'Scopes')),
        rateLimitPerMinute: num(r.data, 'Rate Limit') ?? 60,
        active: flag(r.data, 'Active') !== false,
        createdAt: (platformToMinute(text(r.data, 'Created At')) ?? 0) * 60_000,
        lastUsedAt: platformToMinute(text(r.data, 'Last Used')) === null ? null : platformToMinute(text(r.data, 'Last Used'))! * 60_000,
      }
    })
    .filter((c): c is ApiClient => c !== null)
}

export async function saveApiClient(c: { name: string; clientId: string; secretHash: string; scopes: Scope[]; rateLimitPerMinute: number }): Promise<void> {
  const F = FIELD.apiClient
  await createRow(FORM.apiClient, {
    [F.name]: c.name,
    [F.clientId]: c.clientId,
    [F.secret]: c.secretHash,
    [F.scopes]: c.scopes.join(', '),
    [F.rateLimit]: String(c.rateLimitPerMinute),
    [F.active]: true,
    [F.createdAt]: minuteToPlatform(nowMinutes()),
  })
}

export async function setApiClientActive(client: { id: string }, active: boolean): Promise<void> {
  const rows = await readRows(FORM.apiClient, FIELD.apiClient)
  const row = rows.find((r) => r.id === client.id)
  if (!row) throw new Error('That API client no longer exists.')
  await updateRow(row.id, { [FIELD.apiClient.active]: active }, row.version)
}

// ---------------------------------------------------------------- webhook subscriptions

export interface WebhookRow extends Omit<WebhookSubscription, 'secret'> {
  /** Last four characters of the shared secret. The full secret is not stored on the platform. */
  secretHint: string
}

export async function fetchWebhooks(): Promise<WebhookRow[]> {
  const rows = await readRows(FORM.webhook, FIELD.webhook)
  return rows
    .map((r): WebhookRow | null => {
      const url = text(r.data, 'Url')
      if (!url) return null
      const last = platformToMinute(text(r.data, 'Last Delivery At'))
      return {
        id: r.id,
        communityId: SANDBOX_COMMUNITY,
        name: text(r.data, 'Name') ?? url,
        url,
        events: eventsFromText(text(r.data, 'Events')),
        secretHint: text(r.data, 'Secret Hint') ?? '',
        active: flag(r.data, 'Active') !== false,
        consecutiveFailures: num(r.data, 'Failure Count') ?? 0,
        lastDeliveryAt: last === null ? null : last * 60_000,
        lastStatus: text(r.data, 'Last Status'),
      }
    })
    .filter((w): w is WebhookRow => w !== null)
}

export async function saveWebhook(w: { name: string; url: string; events: WebhookEventType[]; secret: string }): Promise<void> {
  const F = FIELD.webhook
  await createRow(FORM.webhook, {
    [F.name]: w.name,
    [F.url]: w.url,
    [F.events]: w.events.map((e) => EVENT_OPTION[e]),
    [F.secretHint]: w.secret.slice(-4),
    [F.active]: true,
    [F.failures]: '0',
  })
}

export async function setWebhookActive(w: { id: string }, active: boolean): Promise<void> {
  const rows = await readRows(FORM.webhook, FIELD.webhook)
  const row = rows.find((r) => r.id === w.id)
  if (!row) throw new Error('That webhook no longer exists.')
  await updateRow(row.id, { [FIELD.webhook.active]: active, ...(active ? { [FIELD.webhook.failures]: '0' } : {}) }, row.version)
}

/** Replaces the stored hint when the secret is rotated. */
export async function rotateWebhookSecret(w: { id: string }, secret: string): Promise<void> {
  const rows = await readRows(FORM.webhook, FIELD.webhook)
  const row = rows.find((r) => r.id === w.id)
  if (!row) throw new Error('That webhook no longer exists.')
  await updateRow(row.id, { [FIELD.webhook.secretHint]: secret.slice(-4) }, row.version)
}

/** Saves the outcome of a delivery on the subscription's row (last time, last status, failures in a row). */
export async function saveDeliveryResult(w: { id: string }, r: { at: number; status: string; failures: number; active: boolean }): Promise<void> {
  const rows = await readRows(FORM.webhook, FIELD.webhook)
  const row = rows.find((x) => x.id === w.id)
  if (!row) return
  await updateRow(row.id, { [FIELD.webhook.lastDeliveryAt]: minuteToPlatform(Math.floor(r.at / 60_000)), [FIELD.webhook.lastStatus]: r.status, [FIELD.webhook.failures]: String(r.failures), [FIELD.webhook.active]: r.active }, row.version)
}
