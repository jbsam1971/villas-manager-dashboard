// Time & Attendance — shared shapes.
//
// Plain data only (no platform calls) so the calculation engine can run the same in the browser, in tests and
// later on a server. Times are "minutes since 1970 on the wall clock" (the same scale the schedule uses for
// shift windows), so nothing here depends on a time zone.

import type { Differential, Employee, Shift } from '../scheduling/types.ts'

export type PunchType = 'in' | 'out' | 'break_start' | 'break_end'

/** One recorded punch. Punches are never edited or deleted: corrections are adjustments (see applyAdjustments). */
export interface Punch {
  id: string
  employeeId: string
  type: PunchType
  /** Server time, minutes since 1970 on the wall clock. */
  at: number
  /** The device's own clock, when it differs (offline sync). */
  deviceTime?: number | null
  /** null when location was not checked (kiosk). */
  insideGeofence?: boolean | null
  isOfflineSync?: boolean
}

export type PayCode = 'REG' | 'OT' | 'DT' | 'EVE' | 'NIGHT' | 'WKND' | 'HOL' | 'HOL_WORKED' | 'SICK' | 'PTO' | 'BONUS'
export const PAY_CODES: PayCode[] = ['REG', 'OT', 'DT', 'EVE', 'NIGHT', 'WKND', 'HOL', 'HOL_WORKED', 'SICK', 'PTO', 'BONUS']

export type ExceptionType = 'missed_in' | 'missed_out' | 'no_show' | 'late' | 'early_in' | 'stayed_late' | 'unscheduled' | 'short_break' | 'off_geofence' | 'invalid_time' | 'call_off'
export type ResolutionKind = 'excused' | 'adjusted' | 'extra_time_approved' | 'unscheduled_approved' | 'attested' | 'sick' | 'unpaid' | 'absent'

export interface Resolution {
  /** The exception's key (stable across recalculation, so a resolution survives a rebuild). */
  key: string
  resolution: ResolutionKind
  resolvedBy: string
}

export interface TimeException {
  key: string
  employeeId: string
  date: string
  shiftId: string | null
  type: ExceptionType
  details: string
  status: 'open' | 'resolved'
  resolution: ResolutionKind | null
  resolvedBy: string | null
}

export interface HolidayRule {
  date: string
  name: string
  /** 1.5 means time and a half for hours worked. */
  multiplier: number
}

export interface TimekeepingSettings {
  /** 0 = Sunday. */
  weekStartsOn: number
  weeklyOtThresholdHours: number
  otMultiplier: number
  dailyOt: { enabled: boolean; thresholdHours: number; dtEnabled: boolean; dtThresholdHours: number; dtMultiplier: number }
  /** A shift at least this long needs a break. */
  breakAfterHours: number
  breakMinutes: number
  /** When true and no break was punched at all, the required break is deducted without an exception. */
  autoDeductBreak: boolean
  /** Rounding changes pay only, never the punch. minutes 0 = none. */
  roundingMinutes: number
  earlyToleranceMin: number
  lateToleranceMin: number
  stayLateToleranceMin: number
  /** A punch this close to a scheduled start is matched to that shift. */
  matchWindowMin: number
  noShowAfterMin: number
  /** Minutes after a shift ends with the person still clocked in before they are reminded to clock out. */
  missedOutAfterMin: number
  /** Longer than this is treated as a bad pair (forgot to punch out) rather than a real shift. */
  maxShiftHours: number
  /** An offline punch whose device clock differs from the server's by more than this is flagged. */
  offlineGapMin: number
  evening: { startMin: number; endMin: number }
  night: { startMin: number; endMin: number }
  weekendDays: number[]
  holidays: HolidayRule[]
  /** Paid hours on a holiday for full-time staff who do not work it. 0 = none. */
  holidayPaidHours: number
}

export const DEFAULT_TIMEKEEPING: TimekeepingSettings = {
  weekStartsOn: 0,
  weeklyOtThresholdHours: 40,
  otMultiplier: 1.5,
  dailyOt: { enabled: false, thresholdHours: 8, dtEnabled: false, dtThresholdHours: 12, dtMultiplier: 2 },
  breakAfterHours: 6,
  breakMinutes: 30,
  autoDeductBreak: false,
  roundingMinutes: 0,
  earlyToleranceMin: 7,
  lateToleranceMin: 7,
  stayLateToleranceMin: 15,
  matchWindowMin: 180,
  noShowAfterMin: 15,
  missedOutAfterMin: 60,
  maxShiftHours: 20,
  offlineGapMin: 30,
  evening: { startMin: 14 * 60, endMin: 22 * 60 },
  night: { startMin: 22 * 60, endMin: 6 * 60 },
  weekendDays: [0, 6],
  holidays: [
    { date: '2026-01-01', name: "New Year's Day", multiplier: 1.5 },
    { date: '2026-05-25', name: 'Memorial Day', multiplier: 1.5 },
    { date: '2026-07-04', name: 'Independence Day', multiplier: 1.5 },
    { date: '2026-09-07', name: 'Labor Day', multiplier: 1.5 },
    { date: '2026-11-26', name: 'Thanksgiving', multiplier: 1.5 },
    { date: '2026-12-25', name: 'Christmas', multiplier: 1.5 },
  ],
  holidayPaidHours: 0,
}

/** Approved leave (time off request or similar) to pay as SICK or PTO. */
export interface LeaveEntry {
  date: string
  hours: number
  code: 'SICK' | 'PTO'
  approved: boolean
}

export interface CodeTotal {
  hours: number
  amount: number
}

export type CodeTotals = Partial<Record<PayCode, CodeTotal>>

/** One day's worked segment, leave or absence, with how it was paid. Cached on the timecard; rebuilt on any change. */
export interface TimecardLine {
  date: string
  kind: 'worked' | 'leave' | 'absent'
  shiftId: string | null
  /** Scheduled window, if the segment matched a shift. */
  scheduledStart: number | null
  scheduledEnd: number | null
  clockIn: number | null
  clockOut: number | null
  /** The punches this line was built from (so an edit can point at the right one). */
  inPunchId: string | null
  outPunchId: string | null
  paidStart: number | null
  paidEnd: number | null
  breakMinutes: number
  /** Worked hours that are paid (after breaks, rounding and approvals). */
  paidHours: number
  codes: CodeTotals
  exceptionKeys: string[]
  onTheClock: boolean
}

export interface AgencyInvoiceLine {
  employeeId: string
  date: string
  hours: number
  rate: number
  amount: number
}

export interface EmployeeTimecard {
  employeeId: string
  isAgency: boolean
  lines: TimecardLine[]
  exceptions: TimeException[]
  /** Sums of the lines (so totals always reconcile to what is shown). Empty for agency workers. */
  totals: CodeTotals
  /** Worked hours per pay week (week start date), over the whole calculation, for the grid and overtime alerts. */
  weeklyHours: Record<string, number>
  paidHours: number
  grossPay: number
  /** Open exceptions: each one blocks approval. */
  blocking: number
  agencyLines: AgencyInvoiceLine[]
}

export interface CalcInput {
  employee: Employee
  /** Effective punches (adjustments already applied). Include the day before the period starts so a shift spilling over is seen. */
  punches: Punch[]
  /** This person's scheduled shifts (all statuses). */
  shifts: Shift[]
  /** Inclusive 'YYYY-MM-DD'. Lines are produced for segments that start in this range. */
  periodStart: string
  periodEnd: string
  settings: TimekeepingSettings
  differentials: Differential[]
  resolutions?: Resolution[]
  leave?: LeaveEntry[]
  /** "Now", for deciding whether a missing punch is a no-show yet or someone still on the clock. Omit for a closed period. */
  asOf?: number
}
