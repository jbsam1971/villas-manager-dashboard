// Staffing Calendar — texting.
//
// `SmsProvider` is the one place the app talks to a texting service. Two providers will exist:
//   - FakeProvider (this file): records messages in memory and never leaves the browser/test. Used for
//     development, tests and the "simulation" screen.
//   - BandwidthProvider: the real one. It is written after BlueStep confirms the Bandwidth account and the
//     server endpoints exist; no secrets ever go in this code (the server holds them).
//
// Everything else in the offer flow (offers.ts) only knows the interface, so swapping providers changes
// nothing about the rules.

import { dayOfWeek } from './calc.ts'
import type { Shift } from './types.ts'

export type TemplateKey = 'offer' | 'filled' | 'already_filled' | 'confirmed' | 'help' | 'stop_ack' | 'start_ack' | 'missed_clock_out' | 'no_show_alert'

export interface OutboundMessage {
  to: string
  text: string
  template: TemplateKey
  employeeId: string
  shiftId: string | null
}

export interface SendResult {
  ok: boolean
  providerMessageId: string
  status: 'queued' | 'sent' | 'failed'
  error?: string
}

export interface SmsProvider {
  readonly name: string
  send(message: OutboundMessage): Promise<SendResult>
}

/** Records everything "sent" so a screen or a test can show it. Never contacts anyone. */
export class FakeProvider implements SmsProvider {
  readonly name = 'simulation'
  readonly sent: Array<OutboundMessage & { providerMessageId: string }> = []
  /** Phone numbers this provider pretends to fail for (to test the failure path). */
  failFor = new Set<string>()
  private counter = 0

  async send(message: OutboundMessage): Promise<SendResult> {
    const providerMessageId = `sim-${++this.counter}`
    if (this.failFor.has(message.to)) return { ok: false, providerMessageId, status: 'failed', error: 'Simulated failure' }
    this.sent.push({ ...message, providerMessageId })
    return { ok: true, providerMessageId, status: 'sent' }
  }
}

// ---------------------------------------------------------------- replies

export type ReplyKind = 'yes' | 'no' | 'stop' | 'start' | 'help' | 'unknown'

const YES = new Set(['yes', 'y', 'yep', 'yeah', 'yup', 'sure'])
const NO = new Set(['no', 'n', 'nope', 'pass'])
// The words carriers require every texting number to honor.
const STOP = new Set(['stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit'])
const START = new Set(['start', 'unstop', 'subscribe'])
const HELP = new Set(['help', 'info'])

/** Reads a text reply. Case, spaces and punctuation do not matter; a short "yes please" still counts. */
export function parseReply(raw: string): ReplyKind {
  const words = raw
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return 'unknown'
  const first = words[0]
  // Opt-out and help words must be the whole message, so "please don't stop by" never opts anyone out.
  if (STOP.has(first) && (words.length === 1 || (words.length === 2 && words[1] === 'all'))) return 'stop'
  if (words.length === 1 && START.has(first)) return 'start'
  if (words.length === 1 && HELP.has(first)) return 'help'
  if (words.length <= 3) {
    if (YES.has(first)) return 'yes'
    if (NO.has(first)) return 'no'
  }
  return 'unknown'
}

// ---------------------------------------------------------------- quiet hours

/** True when `nowMin` (minutes after midnight) falls inside the quiet window, which may cross midnight (10 PM to 6 AM). */
export function isQuietHours(nowMin: number, startMin: number, endMin: number): boolean {
  if (startMin === endMin) return false
  return startMin < endMin ? nowMin >= startMin && nowMin < endMin : nowMin >= startMin || nowMin < endMin
}

// ---------------------------------------------------------------- message wording

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** 840 -> "2p", 390 -> "6:30a". */
export function clockLabel(min: number): string {
  const h24 = Math.floor(min / 60) % 24
  const m = min % 60
  const h = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h}${m ? `:${String(m).padStart(2, '0')}` : ''}${h24 >= 12 ? 'p' : 'a'}`
}

/** "Mon 11/30 2p-10p CNA, Hall A". */
export function shiftLabel(shift: Pick<Shift, 'date' | 'startMin' | 'endMin' | 'positionId' | 'unit'>): string {
  const md = shift.date.slice(5).replace('-', '/')
  const where = shift.unit ? `, ${shift.unit}` : ''
  return `${DAY[dayOfWeek(shift.date)]} ${md} ${clockLabel(shift.startMin)}-${clockLabel(shift.endMin)} ${shift.positionId}${where}`
}

export interface OfferWording {
  community: string
  shift: Pick<Shift, 'date' | 'startMin' | 'endMin' | 'positionId' | 'unit'>
  /** Dollars per hour including differentials and any same-day bonus, or null to leave pay out of the text. */
  hourly: number | null
  /** The pickup bonus part, if any. */
  bonus: number
}

export function offerText(w: OfferWording): string {
  const pay = w.hourly !== null ? ` Pays $${w.hourly.toFixed(2)}/hr${w.bonus > 0 ? ` incl. $${w.bonus.toFixed(2)} bonus` : ''}.` : ''
  return `${w.community}: open shift ${shiftLabel(w.shift)}.${pay} Reply YES to take it or NO to pass. Reply STOP to opt out.`
}

export function filledText(community: string, shift: Parameters<typeof shiftLabel>[0]): string {
  return `${community}: the ${shiftLabel(shift)} shift has been filled. Thanks for checking.`
}

export function confirmedText(community: string, shift: Parameters<typeof shiftLabel>[0]): string {
  return `${community}: you're confirmed for ${shiftLabel(shift)}. Thank you! It's on your schedule in the app.`
}

export function alreadyFilledText(community: string): string {
  return `${community}: sorry, that shift was already filled.`
}

export function helpText(community: string): string {
  return `${community} staffing: reply YES to take an offered shift, NO to pass, STOP to opt out of texts.`
}

export function stopAckText(community: string): string {
  return `${community}: you are opted out of staffing texts. Reply START to opt back in.`
}

export function startAckText(community: string): string {
  return `${community}: you are opted back in to staffing texts.`
}
