// Staffing Calendar — Bandwidth texting.
//
// Two pieces, both free of secrets:
//
//  1. BandwidthProvider (browser side): sends a text by asking a BlueStep server endpoint to do it. The
//     endpoint holds the Bandwidth account, application id and API credentials; nothing sensitive is ever
//     in the browser or in this repo. Until BlueStep builds that endpoint, use FakeProvider.
//
//  2. Callback reading (server side, written here so it can be tested and lifted into the endpoint):
//     turns what Bandwidth posts to us into plain events — an incoming text, or a delivery update —
//     and checks the shared callback password.
//
// Shapes follow Bandwidth's Messaging API v2 callbacks: Bandwidth posts a JSON *array* of events, each with
// a `type` ("message-received", "message-sending", "message-delivered", "message-failed") and a `message`.
// Anything it does not recognise is ignored rather than guessed at.

import type { OutboundMessage, SendResult, SmsProvider } from './sms.ts'

// ---------------------------------------------------------------- phone numbers

/** Digits only: "(406) 555-0100", "+14065550100" and "406-555-0100" all become "4065550100". */
export function phoneDigits(phone: string): string {
  const d = phone.replace(/\D/g, '')
  return d.length === 11 && d.startsWith('1') ? d.slice(1) : d
}

/** "+14065550100" for a 10-digit US number, or null when it is not one. */
export function toE164(phone: string): string | null {
  const d = phoneDigits(phone)
  return d.length === 10 ? `+1${d}` : null
}

// ---------------------------------------------------------------- sending (browser side)

export interface BandwidthProviderOptions {
  /** The BlueStep endpoint that sends the text, e.g. "/b/staffSendText". Set once BlueStep has built it. */
  endpoint: string
  fetchImpl?: typeof fetch
}

export class BandwidthProvider implements SmsProvider {
  readonly name = 'bandwidth'
  private readonly endpoint: string
  private readonly doFetch: typeof fetch

  constructor(options: BandwidthProviderOptions) {
    this.endpoint = options.endpoint
    this.doFetch = options.fetchImpl ?? fetch.bind(globalThis)
  }

  async send(message: OutboundMessage): Promise<SendResult> {
    const to = toE164(message.to)
    if (!to) return { ok: false, providerMessageId: '', status: 'failed', error: 'Not a valid US phone number' }
    try {
      const res = await this.doFetch(this.endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to, text: message.text, template: message.template, shiftId: message.shiftId, employeeId: message.employeeId }),
      })
      const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string }
      if (!res.ok) return { ok: false, providerMessageId: body.id ?? '', status: 'failed', error: body.error ?? `Send failed (${res.status})` }
      return { ok: true, providerMessageId: body.id ?? '', status: 'queued' }
    } catch (err) {
      return { ok: false, providerMessageId: '', status: 'failed', error: err instanceof Error ? err.message : String(err) }
    }
  }
}

// ---------------------------------------------------------------- callbacks (server side)

export type BandwidthEvent =
  | { kind: 'inbound'; messageId: string; from: string; to: string; text: string; at: string }
  | { kind: 'status'; messageId: string; status: 'sending' | 'delivered' | 'failed'; to: string; at: string; error: string | null }

interface RawEvent {
  type?: unknown
  time?: unknown
  description?: unknown
  errorCode?: unknown
  message?: { id?: unknown; time?: unknown; from?: unknown; to?: unknown; text?: unknown; direction?: unknown }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const firstOf = (v: unknown): string => (Array.isArray(v) ? str(v[0]) : str(v))

/**
 * Reads whatever Bandwidth posted (an array of events, or a single event) into plain events.
 * Duplicates (Bandwidth retries) are dropped, and unknown or malformed events are skipped.
 */
export function parseBandwidthCallback(body: unknown): BandwidthEvent[] {
  const list: unknown[] = Array.isArray(body) ? body : body && typeof body === 'object' ? [body] : []
  const seen = new Set<string>()
  const out: BandwidthEvent[] = []

  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const e = item as RawEvent
    const type = str(e.type)
    const m = e.message
    if (!m || typeof m !== 'object') continue
    const messageId = str(m.id)
    if (!messageId) continue
    const key = `${type}:${messageId}`
    if (seen.has(key)) continue

    const at = str(e.time) || str(m.time)
    if (type === 'message-received') {
      const text = str(m.text)
      const from = str(m.from)
      if (!from) continue
      seen.add(key)
      out.push({ kind: 'inbound', messageId, from, to: firstOf(m.to), text, at })
    } else if (type === 'message-sending' || type === 'message-delivered' || type === 'message-failed') {
      seen.add(key)
      const status = type === 'message-sending' ? 'sending' : type === 'message-delivered' ? 'delivered' : 'failed'
      out.push({ kind: 'status', messageId, status, to: firstOf(m.to), at, error: status === 'failed' ? str(e.description) || str(e.errorCode) || 'Failed' : null })
    }
  }
  return out
}

/** Compares two strings without stopping at the first difference (so timing does not leak the password). */
function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0
}

/** True when an "Authorization: Basic ..." header carries exactly this user and password. */
export function basicAuthMatches(header: string | null | undefined, user: string, password: string): boolean {
  if (!header || !/^basic\s/i.test(header)) return false
  let decoded = ''
  try {
    decoded = atob(header.replace(/^basic\s+/i, '').trim())
  } catch {
    return false
  }
  const at = decoded.indexOf(':')
  if (at < 0) return false
  const userOk = sameText(decoded.slice(0, at), user)
  const passOk = sameText(decoded.slice(at + 1), password)
  return userOk && passOk
}
