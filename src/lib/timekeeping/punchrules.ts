// Time & Attendance — the rules a punch must pass at the clock (pure and tested; the phone screen and, later, the server
// endpoint both call this so they can never disagree). Nothing here talks to the platform.
//
// Times are the engine's scale: minutes since 1970 on the wall clock (see engine.ts).

import type { Shift } from '../scheduling/types.ts'
import { WORKING_STATUSES } from '../scheduling/types.ts'
import { dateOfMinute, minuteOfDate } from './engine.ts'
import { clockText } from './display.ts'
import type { Punch, PunchType } from './types.ts'

// ---------------------------------------------------------------- state

export type ClockState = 'out' | 'in' | 'break'

export interface ClockStatus {
  state: ClockState
  /** When the current state began (minutes), or null when clocked out with no history. */
  since: number | null
  lastPunch: Punch | null
}

/**
 * Where an employee is right now, from their punches (oldest to newest by time). Only punches up to `now` count, so a
 * test that pretends it is earlier sees the earlier state. A punch more than `maxShiftHours` old that never closed is
 * treated as forgotten: the person is "out", so they can clock in again (their old shift shows a missed clock-out).
 */
export function clockStatus(punches: Punch[], employeeId: string, now: number, maxShiftHours = 16): ClockStatus {
  const mine = punches.filter((p) => p.employeeId === employeeId && p.at <= now).sort((a, b) => a.at - b.at)
  const last = mine[mine.length - 1] ?? null
  if (!last) return { state: 'out', since: null, lastPunch: null }
  if (last.type === 'out') return { state: 'out', since: last.at, lastPunch: last }
  if (now - last.at > maxShiftHours * 60) return { state: 'out', since: last.at, lastPunch: last }
  return { state: last.type === 'break_start' ? 'break' : 'in', since: last.at, lastPunch: last }
}

/** Who is on the clock (clocked in or on break) at `now`: for the dashboard and the schedule. */
export function onTheClock(punches: Punch[], now: number, maxShiftHours = 16): Array<{ employeeId: string; since: number; onBreak: boolean }> {
  const ids = [...new Set(punches.map((p) => p.employeeId))]
  const out: Array<{ employeeId: string; since: number; onBreak: boolean }> = []
  for (const employeeId of ids) {
    const s = clockStatus(punches, employeeId, now, maxShiftHours)
    if (s.state !== 'out' && s.since !== null) out.push({ employeeId, since: s.since, onBreak: s.state === 'break' })
  }
  return out
}

// ---------------------------------------------------------------- geography

export interface GeoPoint {
  lat: number
  lng: number
}

/** Straight-line distance in feet between two points (haversine). */
export function distanceFeet(a: GeoPoint, b: GeoPoint): number {
  const R = 20_925_525 // earth radius in feet
  const rad = (d: number) => (d * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

// ---------------------------------------------------------------- the check

export interface PunchPolicy {
  /** Device kinds this policy lets people punch on. */
  allowedDevices: Array<'kiosk' | 'phone' | 'web'>
  location: GeoPoint | null
  radiusFeet: number
  earlyToleranceMin: number
  lateToleranceMin: number
  stayLateToleranceMin: number
  photoRequired: boolean
  /** A face-match score at or above this passes. */
  photoThreshold: number
  maxShiftHours: number
}

export const DEFAULT_PUNCH_POLICY: PunchPolicy = {
  allowedDevices: ['kiosk', 'phone'],
  location: null,
  radiusFeet: 300,
  earlyToleranceMin: 7,
  lateToleranceMin: 7,
  stayLateToleranceMin: 15,
  photoRequired: true,
  photoThreshold: 0.8,
  maxShiftHours: 16,
}

export interface PunchDevice {
  kind: 'kiosk' | 'phone' | 'web'
  /** Whether this device is set up (active) for the community. */
  registered: boolean
}

export type PhotoResult = { kind: 'score'; score: number } | { kind: 'unavailable' } | { kind: 'none' }
export type LocationResult = { kind: 'point'; point: GeoPoint } | { kind: 'unavailable' }

export interface PunchAttempt {
  type: PunchType
  /** The time the punch will be recorded at (minutes). */
  at: number
  employeeId: string
  status: ClockStatus
  shifts: Shift[]
  policy: PunchPolicy
  device: PunchDevice
  location: LocationResult
  photo: PhotoResult
}

export interface PunchCheck {
  /** One line the screen shows with a check mark or a cross. */
  label: string
  ok: boolean
}

export interface PunchDecision {
  allowed: boolean
  /** Plain-language reasons the punch was refused (empty when allowed). */
  reasons: string[]
  /** Things that do not stop the punch but will show on the timecard. */
  warnings: string[]
  checks: PunchCheck[]
  /** Saved with the punch: whether the phone was inside the building (null when location was not checked). */
  inside: boolean | null
  distanceFeet: number | null
  /** The scheduled shift this punch was matched to, if any. */
  shiftId: string | null
}

const HOUR = 60

/** A shift's start and end as full minutes (an overnight shift ends the next day). */
export function shiftWindow(s: Shift): { start: number; end: number } {
  const start = minuteOfDate(s.date, s.startMin)
  const length = s.endMin > s.startMin ? s.endMin - s.startMin : s.endMin + 1440 - s.startMin
  return { start, end: start + length }
}

/**
 * The shift a punch belongs to. For a clock-in: the next or current shift that has not already ended (an hour of grace).
 * For anything after: the shift that is under way. null when nothing is scheduled.
 */
export function matchShift(shifts: Shift[], employeeId: string, now: number, forClockIn: boolean): Shift | null {
  const mine = shifts
    .filter((s) => s.employeeId === employeeId && WORKING_STATUSES.includes(s.status))
    .map((s) => ({ s, w: shiftWindow(s) }))
    .sort((a, b) => a.w.start - b.w.start)
  if (forClockIn) {
    const next = mine.find((x) => x.w.end + HOUR > now && x.w.start - 12 * HOUR <= now)
    return next?.s ?? null
  }
  const current = mine.filter((x) => x.w.start - 2 * HOUR <= now && x.w.end + 4 * HOUR >= now).pop()
  return current?.s ?? null
}

function minutesWord(n: number): string {
  if (n >= 60) {
    const h = Math.floor(n / 60)
    const m = n % 60
    return `${h} hour${h === 1 ? '' : 's'}${m ? ` ${m} minute${m === 1 ? '' : 's'}` : ''}`
  }
  return n === 1 ? '1 minute' : `${n} minutes`
}

/**
 * The whole check for one punch attempt. Refusals carry a plain reason the person can act on; warnings let the punch
 * through but will become exceptions on the timecard. Breaks are only checked against the clock state.
 */
export function checkPunch(a: PunchAttempt): PunchDecision {
  const reasons: string[] = []
  const warnings: string[] = []
  const checks: PunchCheck[] = []
  let inside: boolean | null = null
  let dist: number | null = null

  // 1. Where they are in the day.
  const { state, since } = a.status
  if (a.type === 'in' && state !== 'out') reasons.push(state === 'break' ? "You're on a break. Choose End break first." : `You're already clocked in${since !== null ? ` since ${clockText(since)}` : ''}.`)
  if (a.type === 'out' && state === 'out') reasons.push("You're not clocked in.")
  if (a.type === 'out' && state === 'break') reasons.push('End your break before you clock out.')
  if (a.type === 'break_start' && state !== 'in') reasons.push(state === 'break' ? "You're already on a break." : "You're not clocked in.")
  if (a.type === 'break_end' && state !== 'break') reasons.push("You're not on a break.")

  const isClock = a.type === 'in' || a.type === 'out'

  // 2. The device.
  if (isClock) {
    const allowed = a.device.registered && a.policy.allowedDevices.includes(a.device.kind)
    checks.push({ label: allowed ? 'This device is set up for the time clock' : "This device isn't set up for the time clock", ok: allowed })
    if (!allowed) reasons.push(a.device.registered ? `Punching on a ${a.device.kind} isn't allowed for your position. Use the kiosk or ask your supervisor.` : "This device isn't set up for the time clock. Ask your supervisor to add it, or use the kiosk.")
  }

  // 3. The place (phones only: a kiosk is a fixed place).
  if (isClock && a.device.kind === 'phone' && a.policy.location) {
    if (a.location.kind === 'unavailable') {
      checks.push({ label: "Can't find your location", ok: false })
      reasons.push('Your location is turned off or blocked. Allow location for this page, then try again.')
    } else {
      dist = Math.round(distanceFeet(a.location.point, a.policy.location))
      inside = dist <= a.policy.radiusFeet
      checks.push({ label: inside ? `Inside the building · ${dist} ft from the entrance` : `Outside the building · ${dist} ft away`, ok: inside })
      if (!inside) reasons.push(`You're ${dist.toLocaleString('en-US')} ft from the building. Move inside (within ${a.policy.radiusFeet} ft) to ${a.type === 'in' ? 'clock in' : 'clock out'}, or use Fix a punch.`)
    }
  }

  // 4. The photo.
  if (isClock && a.policy.photoRequired) {
    if (a.photo.kind === 'score') {
      const ok = a.photo.score >= a.policy.photoThreshold
      checks.push({ label: ok ? 'Photo matches your badge' : "Photo doesn't match your badge", ok })
      if (!ok) reasons.push("The photo didn't match your badge photo. Face the camera in good light and try again.")
    } else {
      checks.push({ label: a.photo.kind === 'unavailable' ? 'Camera is blocked' : 'Photo needed', ok: false })
      reasons.push(a.photo.kind === 'unavailable' ? 'The camera is blocked. Allow camera access for this page, then try again.' : 'A photo is needed to clock in or out.')
    }
  }

  // 5. The shift: early limit, late and stay-late warnings, unscheduled work.
  const shift = matchShift(a.shifts, a.employeeId, a.at, a.type === 'in')
  const w = shift ? shiftWindow(shift) : null
  if (a.type === 'in') {
    if (!shift || !w) {
      warnings.push('No shift is scheduled for you. Your supervisor will need to approve this time.')
    } else if (a.at < w.start - a.policy.earlyToleranceMin) {
      const earliest = w.start - a.policy.earlyToleranceMin
      checks.push({ label: `Too early for your shift (starts ${clockText(w.start)})`, ok: false })
      reasons.push(`It's too early. Your shift starts at ${clockText(w.start)}; you can clock in from ${clockText(earliest)}.`)
    } else if (a.at > w.start + a.policy.lateToleranceMin) {
      const late = a.at - w.start
      warnings.push(`You're ${minutesWord(late)} late. It will show as late on your timecard.`)
    } else {
      checks.push({ label: `Within ${minutesWord(a.policy.earlyToleranceMin)} of your shift`, ok: true })
    }
  }
  if (a.type === 'out' && shift && w && a.at > w.end + a.policy.stayLateToleranceMin) {
    warnings.push(`You're ${minutesWord(a.at - w.end)} past the end of your shift. Your supervisor must approve the extra time.`)
  }

  return { allowed: reasons.length === 0, reasons, warnings, checks, inside, distanceFeet: dist, shiftId: shift?.id ?? null }
}

/** A short "what's next" line for the top of the clock card. */
export function statusLine(status: ClockStatus, now: number): string {
  if (status.state === 'out') {
    if (status.lastPunch?.type !== 'out' || status.since === null) return 'Not clocked in'
    const day = dateOfMinute(status.since)
    return day === dateOfMinute(now) ? `Clocked out at ${clockText(status.since)}` : `Last clocked out ${day.slice(5).replace('-', '/')} at ${clockText(status.since)}`
  }
  const since = status.since ?? now
  const worked = Math.max(0, now - since)
  const dur = worked >= 60 ? `${Math.floor(worked / 60)} h ${worked % 60} min` : `${worked} min`
  return status.state === 'break' ? `On a break since ${clockText(since)} (${dur})` : `On the clock since ${clockText(since)} (${dur})`
}

/** Which buttons the clock card offers for a state. */
export function availableActions(state: ClockState): PunchType[] {
  return state === 'out' ? ['in'] : state === 'in' ? ['out', 'break_start'] : ['break_end']
}

// ---------------------------------------------------------------- the face match (fake until a real service exists)

export interface FaceMatchProvider {
  /** A 0..1 score for how well a photo matches the badge photo on file. */
  score(employeeId: string, capture: { simulate?: 'match' | 'mismatch' }): Promise<number>
}

/** Stands in for a real face-match service. Never looks at the image: "match" or "mismatch" decides the score. */
export class FakeFaceMatch implements FaceMatchProvider {
  async score(employeeId: string, capture: { simulate?: 'match' | 'mismatch' }): Promise<number> {
    if (capture.simulate === 'mismatch') return 0.42
    let h = 0
    for (const c of employeeId) h = (h * 31 + c.charCodeAt(0)) % 997
    return 0.9 + (h % 9) / 100
  }
}

// ---------------------------------------------------------------- offline punches

export interface QueuedPunch {
  /** A random id made on the device, so a retry never records the punch twice. */
  localId: string
  employeeId: string
  employeeName: string
  type: PunchType
  /** The device's own clock when the person tapped (minutes). */
  deviceTime: number
  shiftId: string | null
  lat: number | null
  lng: number | null
  inside: boolean | null
  photoScore: number | null
}

/**
 * The server time to record for a punch that was queued offline: the device time moved by how far the device clock
 * is from the server's right now. The raw device time is kept beside it, so a big difference is flagged on the timecard.
 */
export function serverTimeForQueued(deviceTime: number, deviceNowAtSync: number, serverNowAtSync: number): number {
  return deviceTime + (serverNowAtSync - deviceNowAtSync)
}

export interface SyncResult {
  sent: string[]
  failed: Array<{ localId: string; message: string }>
  remaining: QueuedPunch[]
}

/**
 * Sends queued punches oldest first. The first failure stops the run so punches are never recorded out of order, and
 * everything not yet sent stays queued. `send` must treat a repeated localId as already done.
 */
export async function syncQueue(queue: QueuedPunch[], send: (p: QueuedPunch) => Promise<void>): Promise<SyncResult> {
  const ordered = [...queue].sort((a, b) => a.deviceTime - b.deviceTime)
  const sent: string[] = []
  const failed: SyncResult['failed'] = []
  let i = 0
  for (; i < ordered.length; i++) {
    try {
      await send(ordered[i])
      sent.push(ordered[i].localId)
    } catch (e) {
      failed.push({ localId: ordered[i].localId, message: e instanceof Error ? e.message : String(e) })
      break
    }
  }
  return { sent, failed, remaining: ordered.slice(i) }
}

// ---------------------------------------------------------------- fix a punch

export type FixKind = 'change' | 'add'

export interface FixRequestInput {
  kind: FixKind
  /** Which kind of punch is being added or changed. */
  punchType: PunchType
  /** For a change: the existing punch. */
  punchId: string | null
  oldTime: number | null
  newTime: number
  reason: string
  now: number
  maxShiftHours: number
}

export type FixCheck = { ok: true } | { ok: false; error: string }

/** What the employee must give for a fix request to be accepted. Nobody can ask for a time in the future or a blank reason. */
export function validateFixRequest(r: FixRequestInput): FixCheck {
  if (r.reason.trim().length < 3) return { ok: false, error: 'Tell your supervisor why, in a few words.' }
  if (r.newTime > r.now + 5) return { ok: false, error: "That time hasn't happened yet." }
  if (r.now - r.newTime > 21 * 24 * 60) return { ok: false, error: 'That is more than 3 weeks ago. Ask your supervisor to make the change.' }
  if (r.kind === 'change' && (!r.punchId || r.oldTime === null)) return { ok: false, error: 'Choose the punch you want to change.' }
  if (r.kind === 'change' && r.oldTime !== null && Math.abs(r.newTime - r.oldTime) > r.maxShiftHours * 60) return { ok: false, error: 'That moves the punch by more than a whole shift. Add a new punch instead.' }
  return { ok: true }
}
