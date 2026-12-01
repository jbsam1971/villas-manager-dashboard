// Time & Attendance — the two attendance checks that run on a timer in production (BlueStep schedules them) and on a
// "Run now" button here: a NO-SHOW check (15 minutes after a shift starts with no clock-in) and a MISSED CLOCK-OUT check
// (60 minutes after a shift ends with the person still clocked in). This file only decides who needs what: pure and tested.
// Acting on it (saving an alert, texting through the SmsProvider, starting the open-shift offers) is in jobsRun.ts.

import { clockStatus, shiftWindow } from './punchrules.ts'
import { WORKING_STATUSES } from '../scheduling/types.ts'
import type { Shift } from '../scheduling/types.ts'
import { dateOfMinute } from './engine.ts'
import type { Punch, TimekeepingSettings } from './types.ts'

export interface NoShowAlert {
  /** Stable key: the same shift always gives the same key, so the check never alerts twice. */
  key: string
  shift: Shift
  employeeId: string
  /** Minutes since the shift started. */
  minutesLate: number
}

export interface MissedClockOut {
  key: string
  employeeId: string
  /** The shift the person is still clocked in from, when there is one. */
  shift: Shift | null
  /** When they clocked in. */
  inAt: number
  /** Minutes since the shift ended (or since the punch, when no shift matches). */
  minutesOver: number
}

export interface JobInput {
  /** Now, in minutes (the engine's scale). */
  now: number
  shifts: Shift[]
  /** Effective punches (approved fixes applied). */
  punches: Punch[]
  settings: TimekeepingSettings
  /** Keys already alerted or reminded (from saved alert rows), so a second run does nothing new. */
  already: Set<string>
}

export const noShowKey = (s: Shift): string => `${s.employeeId}|${s.date}|no_show|${s.id}`
export const missedOutKey = (employeeId: string, inPunchId: string, date: string): string => `${employeeId}|${date}|missed_out|reminder:${inPunchId}`

/**
 * Shifts that started at least `noShowAfterMin` minutes ago with nobody clocked in. A clock-in anywhere from the matching
 * window before the start counts, so someone who came a little early is not flagged. Shifts already over by more than
 * their own length are left to the timecard's own exception (this check is for people who are late right now).
 */
export function planNoShows(input: JobInput): NoShowAlert[] {
  const out: NoShowAlert[] = []
  for (const s of input.shifts) {
    if (!s.employeeId || !WORKING_STATUSES.includes(s.status)) continue
    const w = shiftWindow(s)
    const late = input.now - w.start
    if (late < input.settings.noShowAfterMin || input.now >= w.end) continue
    const key = noShowKey(s)
    if (input.already.has(key)) continue
    const arrived = input.punches.some((p) => p.employeeId === s.employeeId && p.type === 'in' && p.at >= w.start - input.settings.matchWindowMin && p.at <= input.now)
    if (arrived) continue
    out.push({ key, shift: s, employeeId: s.employeeId, minutesLate: late })
  }
  return out.sort((a, b) => b.minutesLate - a.minutesLate)
}

/**
 * People still clocked in (or on a break) `missedOutAfterMin` minutes after the end of the shift they clocked in for, or
 * after the longest allowed shift when no shift matches. They get one reminder per clock-in.
 */
export function planMissedClockOuts(input: JobInput): MissedClockOut[] {
  const out: MissedClockOut[] = []
  const people = [...new Set(input.punches.map((p) => p.employeeId))]
  for (const employeeId of people) {
    const status = clockStatus(input.punches, employeeId, input.now, input.settings.maxShiftHours)
    if (status.state === 'out') continue
    // The punch that opened this stretch of work.
    const mine = input.punches.filter((p) => p.employeeId === employeeId && p.at <= input.now).sort((a, b) => a.at - b.at)
    let inPunch: Punch | undefined
    for (const p of mine) if (p.type === 'in') inPunch = p
    if (!inPunch) continue
    const shift = input.shifts
      .filter((s) => s.employeeId === employeeId && WORKING_STATUSES.includes(s.status))
      .map((s) => ({ s, w: shiftWindow(s) }))
      .filter((x) => inPunch!.at >= x.w.start - input.settings.matchWindowMin && inPunch!.at <= x.w.end)
      .sort((a, b) => Math.abs(a.w.start - inPunch!.at) - Math.abs(b.w.start - inPunch!.at))[0]
    const endAt = shift ? shift.w.end : inPunch.at + input.settings.maxShiftHours * 60
    const over = input.now - endAt
    if (over < input.settings.missedOutAfterMin) continue
    const key = missedOutKey(employeeId, inPunch.id, dateOfMinute(inPunch.at))
    if (input.already.has(key)) continue
    out.push({ key, employeeId, shift: shift?.s ?? null, inAt: inPunch.at, minutesOver: over })
  }
  return out.sort((a, b) => b.minutesOver - a.minutesOver)
}

// ---------------------------------------------------------------- the texts

/** "6:00 AM" from minutes after midnight. */
function clock(min: number): string {
  const m = ((min % 1440) + 1440) % 1440
  const h = Math.floor(m / 60)
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

export function noShowAlertText(name: string, a: NoShowAlert): string {
  return `No-show: ${name} hasn't clocked in for the ${clock(a.shift.startMin)} shift (${a.minutesLate} minutes late). Offers for the open shift have started.`
}

export function missedClockOutText(community: string, m: MissedClockOut): string {
  const when = m.shift ? `your shift that ended at ${clock(m.shift.endMin)}` : `your shift that began at ${clock(((m.inAt % 1440) + 1440) % 1440)}`
  return `${community}: you're still clocked in from ${when}. Please clock out in the app, or use Fix a punch to tell us when you left. Reply STOP to opt out.`
}
