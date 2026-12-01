// Public API (v1) — webhooks: signed events, delivery with retries and backoff, and delivery only to the event's own
// community. The code that actually opens a connection to the partner's URL is the `WebhookTransport` BlueStep supplies;
// everything else here is plain logic with no network.

import { constantTimeEqual, hmacHex, randomHex } from './auth.ts'
import type { ApiStore } from './store.ts'
import type { DeliveryStatus, WebhookDelivery, WebhookEvent, WebhookEventType, WebhookSubscription } from './types.ts'

export const WEBHOOK_EVENTS: Array<{ type: WebhookEventType; label: string; description: string }> = [
  { type: 'timecard.approved', label: 'A timecard was signed off', description: 'The director signed off an employee\'s timecard for a pay period.' },
  { type: 'pay_period.ready_for_export', label: 'A pay period is ready to send', description: 'Every payroll timecard in the period is approved and nothing is open.' },
  { type: 'pay_period.exported', label: 'A pay period was sent to payroll', description: 'A payroll file was created for the period (version 1, or a re-export).' },
  { type: 'employee.updated', label: 'An employee changed', description: 'An employee\'s payroll ID, name, position, rate or status changed.' },
  { type: 'employee.terminated', label: 'An employee was terminated', description: 'An employee\'s status became terminated.' },
]

export const SIGNATURE_HEADER = 'X-TimeClock-Signature'
export const SIGNATURE_TOLERANCE_SECONDS = 300

/** Seconds to wait after the 1st, 2nd, ... failed attempt before trying again. */
export const RETRY_DELAYS_SECONDS = [60, 300, 1800, 7200, 21600]
/** The first try plus one try per retry delay. */
export const MAX_ATTEMPTS = RETRY_DELAYS_SECONDS.length + 1
/** A subscription is switched off after this many failures in a row. */
export const MAX_CONSECUTIVE_FAILURES = 10

export function makeEvent(type: WebhookEventType, communityId: string, data: unknown, nowMs: number, id: string = `evt_${randomHex(10)}`): WebhookEvent {
  return { id, type, created: Math.floor(nowMs / 1000), community_id: communityId, data }
}

// ---------------------------------------------------------------- signing

export async function signPayload(secret: string, body: string, unixSeconds: number): Promise<string> {
  return `t=${unixSeconds},v1=${await hmacHex(secret, `${unixSeconds}.${body}`)}`
}

export type SignatureCheck = { ok: true } | { ok: false; reason: 'malformed' | 'timestamp_out_of_range' | 'bad_signature' }

/**
 * What a partner runs on every webhook they receive. The signature must match the raw body, and the timestamp must be
 * within five minutes (so an old captured request cannot be replayed later). More than one v1 value is accepted so a
 * secret can be rotated without a gap.
 */
export async function verifySignature(secret: string, body: string, header: string | undefined, nowMs: number, toleranceSeconds = SIGNATURE_TOLERANCE_SECONDS): Promise<SignatureCheck> {
  if (!header) return { ok: false, reason: 'malformed' }
  const parts = header.split(',').map((p) => p.trim())
  const t = parts.find((p) => p.startsWith('t='))?.slice(2)
  const sigs = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3))
  if (!t || !/^\d+$/.test(t) || sigs.length === 0) return { ok: false, reason: 'malformed' }
  if (Math.abs(Math.floor(nowMs / 1000) - Number(t)) > toleranceSeconds) return { ok: false, reason: 'timestamp_out_of_range' }
  const want = await hmacHex(secret, `${t}.${body}`)
  return sigs.some((s) => constantTimeEqual(s, want)) ? { ok: true } : { ok: false, reason: 'bad_signature' }
}

// ---------------------------------------------------------------- delivery

export interface WebhookRequest {
  url: string
  headers: Record<string, string>
  body: string
}

/** Sends one request to a partner's URL. Resolves with the HTTP status; throws on a network error or timeout. */
export interface WebhookTransport {
  send(request: WebhookRequest): Promise<{ status: number }>
}

/** When to try again after the `attempt`-th failure (1 = the first try), or null when the retries are used up. */
export function nextAttemptAt(attempt: number, nowMs: number): number | null {
  const delay = RETRY_DELAYS_SECONDS[attempt - 1]
  return delay === undefined ? null : nowMs + delay * 1000
}

/** The headers every delivery carries, signed at the time of this attempt. */
export async function buildRequest(sub: Pick<WebhookSubscription, 'url' | 'secret'>, event: WebhookEvent, body: string, nowMs: number): Promise<WebhookRequest> {
  return {
    url: sub.url,
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'TimeClock-Webhooks/1',
      'X-TimeClock-Event': event.type,
      'X-TimeClock-Event-Id': event.id,
      [SIGNATURE_HEADER]: await signPayload(sub.secret, body, Math.floor(nowMs / 1000)),
    },
    body,
  }
}

function newDeliveryId(): string {
  return `dlv_${randomHex(8)}`
}

/** One delivery attempt. The result says delivered, failed (with the time of the next try) or gave up. */
export async function deliverEvent(sub: WebhookSubscription, event: WebhookEvent, transport: WebhookTransport, nowMs: number, attempt = 1, body: string = JSON.stringify(event)): Promise<WebhookDelivery> {
  let httpStatus: number | null = null
  let error: string | null = null
  try {
    httpStatus = (await transport.send(await buildRequest(sub, event, body, nowMs))).status
    if (httpStatus < 200 || httpStatus >= 300) error = `The receiver answered ${httpStatus}.`
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  const ok = error === null
  const next = ok ? null : nextAttemptAt(attempt, nowMs)
  const status: DeliveryStatus = ok ? 'delivered' : next === null ? 'gave_up' : 'failed'
  return { id: newDeliveryId(), subscriptionId: sub.id, communityId: sub.communityId, eventId: event.id, eventType: event.type, body, attempt, at: nowMs, status, httpStatus, error, nextAttemptAt: next }
}

/** Updates the subscription from a delivery result: failure count, last status, and switching it off after too many in a row. */
export function applyResult(sub: WebhookSubscription, delivery: WebhookDelivery): WebhookSubscription {
  const failures = delivery.status === 'delivered' ? 0 : sub.consecutiveFailures + 1
  return {
    ...sub,
    consecutiveFailures: failures,
    lastDeliveryAt: delivery.at,
    lastStatus: delivery.status === 'delivered' ? `Delivered (${delivery.httpStatus})` : delivery.error ?? 'Failed',
    active: sub.active && failures < MAX_CONSECUTIVE_FAILURES,
  }
}

/**
 * Sends an event to every ACTIVE subscription of the event's own community that asked for that event type. A subscription
 * of any other community is never touched, whatever its URL or events.
 */
export async function dispatch(store: ApiStore, event: WebhookEvent, transport: WebhookTransport, nowMs: number): Promise<WebhookDelivery[]> {
  const subs = (await store.listSubscriptions(event.community_id)).filter((s) => s.communityId === event.community_id && s.active && s.events.includes(event.type))
  const out: WebhookDelivery[] = []
  for (const sub of subs) {
    const delivery = await deliverEvent(sub, event, transport, nowMs)
    await store.appendDelivery(delivery)
    await store.saveSubscription(applyResult(sub, delivery))
    out.push(delivery)
  }
  return out
}

/**
 * The retry job (BlueStep runs this every minute or so): sends every delivery whose next try is due, with the same body,
 * signed afresh. Each old delivery is closed so it is not retried twice.
 */
export async function retryDue(store: ApiStore, transport: WebhookTransport, nowMs: number): Promise<WebhookDelivery[]> {
  const out: WebhookDelivery[] = []
  for (const d of await store.dueDeliveries(nowMs)) {
    await store.closeDelivery(d.id)
    const sub = (await store.listSubscriptions(d.communityId)).find((s) => s.id === d.subscriptionId)
    if (!sub || !sub.active) continue
    const event = JSON.parse(d.body) as WebhookEvent
    const delivery = await deliverEvent(sub, event, transport, nowMs, d.attempt + 1, d.body)
    await store.appendDelivery(delivery)
    await store.saveSubscription(applyResult(sub, delivery))
    out.push(delivery)
  }
  return out
}
