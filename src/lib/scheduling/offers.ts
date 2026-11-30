// Staffing Calendar — the open-shift offer flow.
//
//   open shift -> choose who to ask (tiers, or everyone if urgent) -> send offers -> replies come in ->
//   first YES wins (claim.ts) -> everyone else is told it is filled -> the change is logged.
//
// This file holds the rules only. Where things are stored (the platform forms) and how texts leave (an
// `SmsProvider`) are handed in through `OfferDeps`, so the same code runs against the platform, a test, or
// the simulation screen.

import type { Candidate, OfferTier } from './candidates.ts'
import { claimShift } from './claim.ts'
import type { ShiftStore } from './claim.ts'
import { alreadyFilledText, confirmedText, filledText, helpText, offerText, parseReply, startAckText, stopAckText } from './sms.ts'
import type { SmsProvider, TemplateKey } from './sms.ts'
import { isUrgent } from './candidates.ts'
import type { Shift } from './types.ts'

export type OfferResponse = 'yes' | 'no' | 'no_reply'
export type Delivery = 'sent' | 'failed' | 'held' | 'app'

export interface Offer {
  id: string
  shiftId: string
  employeeId: string
  employeeName: string
  tier: OfferTier
  channel: 'sms' | 'push'
  sentAt: string
  /** null while waiting for a reply. */
  response: OfferResponse | null
  respondedAt: string | null
  providerMessageId: string | null
  delivery: Delivery
  /** In memory only: set the moment a YES comes in, so the person is answered directly and not also sent the general "filled" text. */
  answering?: boolean
}

export interface MessageEntry {
  direction: 'out' | 'in'
  phone: string
  employeeId: string
  employeeName: string
  template: TemplateKey | 'reply'
  text: string
  providerMessageId: string | null
  status: 'sent' | 'failed' | 'received'
  at: string
}

export interface ShiftChange {
  shiftId: string
  changeType: 'Assigned' | 'Updated'
  oldEmployee: string | null
  newEmployee: string | null
  changedBy: string
  reason: string
  at: string
}

export interface OfferDeps {
  provider: SmsProvider
  shifts: ShiftStore
  community: string
  phoneOf(employeeId: string): string | null
  nameOf(employeeId: string): string
  /** Phone numbers (digits only) that have said STOP. Updated in place by STOP and START. */
  optedOut: Set<string>
  saveOffer(offer: Omit<Offer, 'id'>): Promise<Offer>
  patchOffer(id: string, patch: Partial<Offer>): Promise<void>
  logMessage(entry: MessageEntry): Promise<void>
  logChange(change: ShiftChange): Promise<void>
  now(): Date
}

export const digitsOf = (phone: string): string => phone.replace(/\D/g, '')

// ---------------------------------------------------------------- who to ask

export interface OfferPlan {
  /** 'all' when the shift is urgent and everyone eligible is asked at once. */
  tier: OfferTier | 'all'
  recipients: Candidate[]
  urgent: boolean
}

const TIER_ORDER: OfferTier[] = ['no_ot', 'ot', 'agency']

/**
 * Picks the next group to ask. Normally that is the best tier that has anyone left (no overtime, then overtime,
 * then agency); `afterTier` skips tiers already tried. A shift starting inside the urgent window asks everyone at once.
 */
export function planOffers(candidates: Candidate[], shift: Pick<Shift, 'date' | 'startMin'>, nowMinutes: number, options: { urgentHours?: number; afterTier?: OfferTier | null } = {}): OfferPlan {
  const urgent = isUrgent(shift, nowMinutes, options.urgentHours ?? 4)
  if (urgent) return { tier: 'all', recipients: candidates, urgent }

  const start = options.afterTier ? TIER_ORDER.indexOf(options.afterTier) + 1 : 0
  for (const tier of TIER_ORDER.slice(start)) {
    const group = candidates.filter((c) => c.tier === tier)
    if (group.length > 0) return { tier, recipients: group, urgent }
  }
  return { tier: TIER_ORDER[Math.min(start, TIER_ORDER.length - 1)], recipients: [], urgent }
}

// ---------------------------------------------------------------- sending

export interface SendOptions {
  /** Inside quiet hours: nobody is texted (offers are saved as "held") unless the shift is urgent. */
  quiet: boolean
  urgent: boolean
  /** People who already have an offer for this shift (so nobody is asked twice). */
  existing?: Offer[]
}

/** Sends the offers. People who cannot be texted (no opt-in, no number, opted out) get the app offer instead. */
export async function sendOffers(deps: OfferDeps, shift: Shift, recipients: Candidate[], planTier: OfferTier | 'all', options: SendOptions): Promise<Offer[]> {
  const already = new Set((options.existing ?? []).map((o) => o.employeeId))
  const made: Offer[] = []

  // Show the shift as "offered" while offers are out. A lost race here is harmless: the claim re-reads.
  const live = await deps.shifts.get(shift.id)
  if (live && live.status === 'open') await deps.shifts.compareAndSet(shift.id, live.version, { status: 'offered' })

  for (const c of recipients) {
    if (already.has(c.employee.id)) continue
    const phone = deps.phoneOf(c.employee.id)
    const canText = c.channel === 'sms' && phone !== null && !deps.optedOut.has(digitsOf(phone))
    const hourly = c.cost.hours > 0 ? Math.round((c.cost.total / c.cost.hours) * 100) / 100 : null
    const sentAt = deps.now().toISOString()
    const tier: OfferTier = planTier === 'all' ? c.tier : planTier

    let delivery: Delivery = 'app'
    let providerMessageId: string | null = null
    if (canText && phone !== null) {
      if (options.quiet && !options.urgent) {
        delivery = 'held'
      } else {
        const text = offerText({ community: deps.community, shift, hourly, bonus: shift.isSameDay ? shift.pickupBonus : 0 })
        const result = await deps.provider.send({ to: phone, text, template: 'offer', employeeId: c.employee.id, shiftId: shift.id })
        providerMessageId = result.providerMessageId
        delivery = result.ok ? 'sent' : 'failed'
        await deps.logMessage({ direction: 'out', phone, employeeId: c.employee.id, employeeName: c.employee.name, template: 'offer', text, providerMessageId, status: result.ok ? 'sent' : 'failed', at: sentAt })
      }
    }

    made.push(
      await deps.saveOffer({
        shiftId: shift.id,
        employeeId: c.employee.id,
        employeeName: c.employee.name,
        tier,
        channel: canText ? 'sms' : 'push',
        sentAt,
        response: null,
        respondedAt: null,
        providerMessageId,
        delivery,
      }),
    )
  }
  return made
}

// ---------------------------------------------------------------- replies

export type ReplyOutcome =
  | { kind: 'filled'; shift: Shift; notified: string[] }
  | { kind: 'lost'; message: string }
  | { kind: 'not_eligible'; message: string }
  | { kind: 'declined'; exhausted: boolean }
  | { kind: 'opt_out' }
  | { kind: 'opt_in' }
  | { kind: 'help' }
  | { kind: 'unknown' }
  | { kind: 'no_offer' }

export interface ReplyOptions {
  /** Last-moment check before giving someone the shift (overlap, rest, hours). Return a plain reason to refuse. */
  validate?: (employeeId: string, shift: Shift) => string | null
}

async function textTo(deps: OfferDeps, employeeId: string, template: TemplateKey, text: string, shiftId: string | null): Promise<void> {
  const phone = deps.phoneOf(employeeId)
  // Never text a number that has said STOP (the carrier-required STOP confirmation is sent separately).
  if (!phone || deps.optedOut.has(digitsOf(phone))) return
  const result = await deps.provider.send({ to: phone, text, template, employeeId, shiftId })
  await deps.logMessage({
    direction: 'out',
    phone,
    employeeId,
    employeeName: deps.nameOf(employeeId),
    template,
    text,
    providerMessageId: result.providerMessageId,
    status: result.ok ? 'sent' : 'failed',
    at: deps.now().toISOString(),
  })
}

/**
 * Handles one text reply from `employeeId`. `offers` are the offers already made for the shift being filled.
 * STOP, START and HELP work at any time, whatever the shift state.
 */
export async function handleReply(deps: OfferDeps, shiftId: string, offers: Offer[], employeeId: string, raw: string, options: ReplyOptions = {}): Promise<ReplyOutcome> {
  const kind = parseReply(raw)
  const phone = deps.phoneOf(employeeId)
  const at = deps.now().toISOString()
  if (phone) {
    await deps.logMessage({ direction: 'in', phone, employeeId, employeeName: deps.nameOf(employeeId), template: 'reply', text: raw, providerMessageId: null, status: 'received', at })
  }

  if (kind === 'stop') {
    if (phone) deps.optedOut.add(digitsOf(phone))
    // The one confirmation a carrier requires is sent even though the number is now opted out.
    if (phone) {
      const text = stopAckText(deps.community)
      const result = await deps.provider.send({ to: phone, text, template: 'stop_ack', employeeId, shiftId: null })
      await deps.logMessage({ direction: 'out', phone, employeeId, employeeName: deps.nameOf(employeeId), template: 'stop_ack', text, providerMessageId: result.providerMessageId, status: result.ok ? 'sent' : 'failed', at: deps.now().toISOString() })
    }
    for (const o of offers.filter((x) => x.employeeId === employeeId && x.response === null)) {
      await deps.patchOffer(o.id, { response: 'no', respondedAt: at })
      o.response = 'no'
      o.respondedAt = at
    }
    return { kind: 'opt_out' }
  }
  if (kind === 'start') {
    if (phone) deps.optedOut.delete(digitsOf(phone))
    await textTo(deps, employeeId, 'start_ack', startAckText(deps.community), null)
    return { kind: 'opt_in' }
  }
  if (kind === 'help') {
    await textTo(deps, employeeId, 'help', helpText(deps.community), null)
    return { kind: 'help' }
  }
  if (kind === 'unknown') return { kind: 'unknown' }

  const mine = offers.find((o) => o.employeeId === employeeId)
  if (!mine) return { kind: 'no_offer' }

  if (kind === 'no') {
    await deps.patchOffer(mine.id, { response: 'no', respondedAt: at })
    mine.response = 'no'
    mine.respondedAt = at
    const exhausted = offers.every((o) => o.response !== null && o.response !== 'yes')
    if (exhausted) {
      const live = await deps.shifts.get(shiftId)
      if (live && live.status === 'offered') await deps.shifts.compareAndSet(shiftId, live.version, { status: 'open' })
    }
    return { kind: 'declined', exhausted }
  }

  // YES: first one to save wins.
  mine.answering = true
  const claim = await claimShift(deps.shifts, shiftId, employeeId, { validate: (s) => options.validate?.(employeeId, s) ?? null })
  if (!claim.ok) {
    if (claim.reason === 'ALREADY_FILLED') {
      // They did answer YES, just too late. Recorded as such so nobody also gets the generic "filled" text.
      mine.response = 'yes'
      mine.respondedAt = at
      await deps.patchOffer(mine.id, { response: 'yes', respondedAt: at })
      // Only people who were asked by text hear back by text; app-only people see the answer on screen.
      if (mine.channel === 'sms') {
        await textTo(deps, employeeId, 'already_filled', alreadyFilledText(deps.community), shiftId)
      }
    }
    if (claim.reason !== 'ALREADY_FILLED') mine.answering = false
    return claim.reason === 'NOT_ELIGIBLE' ? { kind: 'not_eligible', message: claim.message } : { kind: 'lost', message: claim.message }
  }

  await deps.patchOffer(mine.id, { response: 'yes', respondedAt: at })
  mine.response = 'yes'
  mine.respondedAt = at
  await deps.logChange({ shiftId, changeType: 'Assigned', oldEmployee: null, newEmployee: deps.nameOf(employeeId), changedBy: 'Open-shift offer', reason: 'Replied YES to the offer', at })

  // The winner is confirmed (by text if they were asked by text).
  if (mine.channel === 'sms') await textTo(deps, employeeId, 'confirmed', confirmedText(deps.community, claim.shift), shiftId)

  // Everyone still waiting is told it is filled.
  const notified: string[] = []
  for (const other of offers.filter((o) => o.id !== mine.id && o.response === null && !o.answering)) {
    await deps.patchOffer(other.id, { response: 'no_reply', respondedAt: at })
    other.response = 'no_reply'
    other.respondedAt = at
    if (other.channel === 'sms' && other.delivery === 'sent') {
      await textTo(deps, other.employeeId, 'filled', filledText(deps.community, claim.shift), shiftId)
      notified.push(other.employeeId)
    }
  }
  return { kind: 'filled', shift: claim.shift, notified }
}

/** True when everyone asked has answered "no" or timed out and nobody took the shift: time to ask the next tier. */
export function offersExhausted(offers: Offer[]): boolean {
  return offers.length > 0 && offers.every((o) => o.response === 'no' || o.response === 'no_reply')
}
