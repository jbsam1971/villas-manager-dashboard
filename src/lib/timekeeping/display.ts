// Time & Attendance — wording and small helpers the Timecards screens share (pure, tested).

import { dateOfMinute, minuteOfDate } from './engine.ts'
import type { CodeTotals, ExceptionType, PayCode, ResolutionKind, TimecardLine } from './types.ts'

/** 845 minutes into the day -> "2:05 PM"; a full minutes-since-1970 value works too. */
export function clockText(minute: number | null): string {
  if (minute === null) return ''
  const mod = ((minute % 1440) + 1440) % 1440
  const h24 = Math.floor(mod / 60)
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(mod % 60).padStart(2, '0')} ${h24 >= 12 ? 'PM' : 'AM'}`
}

/**
 * Reads a time someone typed: "2:05 PM", "2:05pm", "2:05p", "14:05", "2 pm". Returns minutes after midnight, or null when
 * it is not a time. Without AM or PM, hours 13 and up are a 24-hour time and anything smaller is read as typed (AM).
 */
export function parseClockInput(raw: string): number | null {
  const m = /^\s*(\d{1,2})(?::?(\d{2}))?\s*([ap])?\.?m?\.?\s*$/i.exec(raw)
  if (!m) return null
  let hour = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  if (min > 59) return null
  const suffix = m[3]?.toLowerCase()
  if (suffix) {
    if (hour < 1 || hour > 12) return null
    hour = (hour % 12) + (suffix === 'p' ? 12 : 0)
  } else if (hour > 23) {
    return null
  }
  return hour * 60 + min
}

export type TargetResult = { ok: true; at: number } | { ok: false; error: string }

/**
 * Turns a typed clock time into a full date and time for a line. A clock-in stays on the day the line started; a clock-out
 * is on that day too unless that would be before the clock-in, in which case it is the next day (an overnight shift).
 */
export function resolveTargetMinute(line: Pick<TimecardLine, 'date' | 'clockIn' | 'clockOut'>, field: 'in' | 'out', minuteOfDay: number, maxShiftHours: number): TargetResult {
  const startDate = line.clockIn !== null ? dateOfMinute(line.clockIn) : line.date
  let at = minuteOfDate(startDate, minuteOfDay)
  if (field === 'out') {
    const inAt = line.clockIn
    if (inAt !== null && at <= inAt) at += 1440
    if (inAt !== null && at - inAt > maxShiftHours * 60) return { ok: false, error: `That makes the shift longer than ${maxShiftHours} hours.` }
  } else {
    const outAt = line.clockOut
    if (outAt !== null && at >= outAt) return { ok: false, error: 'The clock-in has to be before the clock-out.' }
    if (outAt !== null && outAt - at > maxShiftHours * 60) return { ok: false, error: `That makes the shift longer than ${maxShiftHours} hours.` }
  }
  return { ok: true, at }
}

export const EXCEPTION_LABEL: Record<ExceptionType, string> = {
  missed_in: 'Missed clock-in',
  missed_out: 'Missed clock-out',
  no_show: 'No-show',
  late: 'Late',
  early_in: 'Early clock-in',
  stayed_late: 'Stayed late',
  unscheduled: 'Unscheduled shift',
  short_break: 'Short break',
  off_geofence: 'Outside location',
  invalid_time: 'Check time',
  call_off: 'Called off',
}

/** One-click ways to resolve each kind of exception. */
export const EXCEPTION_ACTIONS: Record<ExceptionType, Array<{ label: string; resolution: ResolutionKind }>> = {
  missed_in: [{ label: 'Attest: started on time', resolution: 'attested' }],
  missed_out: [{ label: 'Attest: left at shift end', resolution: 'attested' }],
  no_show: [
    { label: 'Mark sick', resolution: 'sick' },
    { label: 'Unpaid', resolution: 'unpaid' },
    { label: 'Absent', resolution: 'absent' },
  ],
  late: [{ label: 'Excuse', resolution: 'excused' }],
  early_in: [{ label: 'Approve early time', resolution: 'extra_time_approved' }],
  stayed_late: [{ label: 'Approve extra time', resolution: 'extra_time_approved' }],
  unscheduled: [{ label: 'Approve this shift', resolution: 'unscheduled_approved' }],
  short_break: [{ label: 'Excuse', resolution: 'excused' }],
  off_geofence: [{ label: 'Excuse', resolution: 'excused' }],
  invalid_time: [{ label: 'Reviewed, OK', resolution: 'excused' }],
  call_off: [
    { label: 'Mark sick', resolution: 'sick' },
    { label: 'Unpaid', resolution: 'unpaid' },
  ],
}

export const RESOLUTION_LABEL: Record<ResolutionKind, string> = {
  excused: 'Excused',
  adjusted: 'Fixed by adjustment',
  extra_time_approved: 'Extra time approved',
  unscheduled_approved: 'Unscheduled shift approved',
  attested: 'Employee attested',
  sick: 'Paid as sick',
  unpaid: 'Unpaid',
  absent: 'Absent',
}

const CODE_ORDER: PayCode[] = ['REG', 'OT', 'DT', 'EVE', 'NIGHT', 'WKND', 'HOL', 'HOL_WORKED', 'SICK', 'PTO', 'BONUS']

export const CODE_LABEL: Record<PayCode, string> = {
  REG: 'Regular',
  OT: 'Overtime',
  DT: 'Double time',
  EVE: 'Evening',
  NIGHT: 'Night',
  WKND: 'Weekend',
  HOL: 'Holiday pay',
  HOL_WORKED: 'Holiday worked',
  SICK: 'Sick',
  PTO: 'PTO',
  BONUS: 'Pickup bonus',
}

/** "REG 7.5 · EVE 7.5" for one line. */
export function codesText(codes: CodeTotals): string {
  return CODE_ORDER.filter((c) => codes[c]).map((c) => `${c} ${codes[c]!.hours}`).join(' · ')
}

export function orderedCodes(totals: CodeTotals): Array<{ code: PayCode; hours: number; amount: number }> {
  return CODE_ORDER.filter((c) => totals[c]).map((c) => ({ code: c, hours: totals[c]!.hours, amount: totals[c]!.amount }))
}
