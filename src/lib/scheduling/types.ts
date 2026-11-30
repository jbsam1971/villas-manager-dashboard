// Staffing Calendar — shared shapes.
//
// Plain data only, no platform calls. The calculations in calc.ts, candidates.ts and claim.ts take these
// shapes so they can be unit-tested in Node and reused unchanged by a server script later.
//
// Dates are 'YYYY-MM-DD' text and times are minutes after midnight, so nothing here depends on a
// time zone. A shift whose end is at or before its start crosses midnight and ends the next day.

export type ShiftStatus = 'scheduled' | 'open' | 'offered' | 'filled' | 'called_off' | 'pto' | 'cancelled'
export type ShiftSource = 'schedule' | 'call_off' | 'pto_release' | 'no_show' | 'manual'

/** Statuses where a person is actually expected to work the shift (they count toward hours and cost). */
export const WORKING_STATUSES: ShiftStatus[] = ['scheduled', 'filled']

export interface Differential {
  /** "Evening", "Night", "Weekend", "Holiday" or "Pickup bonus" (same names as the Setup: Differentials list). */
  type: string
  /** Dollars added per hour, or null. */
  amountPerHour: number | null
  /** A multiplier of the base rate (1.5 means time-and-a-half), or null. */
  multiplier: number | null
  /** When set, applies only to this position; null applies to everyone. */
  positionOverride: string | null
}

export interface Shift {
  id: string
  date: string
  /** Minutes after midnight. */
  startMin: number
  endMin: number
  breakMinutes: number
  positionId: string
  unit: string | null
  employeeId: string | null
  status: ShiftStatus
  source: ShiftSource
  isSameDay: boolean
  /** Extra dollars per hour for a same-day pickup. */
  pickupBonus: number
  /** Which differential types apply to this shift ("Evening", "Weekend", ...). */
  differentialTypes: string[]
  templateId: string | null
  /** Bumped on every save; used for the first-save-wins check. */
  version: number
}

export interface PayRate {
  /** 'YYYY-MM-DD' the rate takes effect. */
  effective: string
  rate: number
}

export interface Employee {
  id: string
  name: string
  positionIds: string[]
  /** "non_exempt" is overtime-eligible; "exempt" never gets overtime. */
  flsa: 'non_exempt' | 'exempt'
  employmentType: 'FT' | 'PT' | 'PRN' | 'float' | 'agency'
  status: string
  payHistory: PayRate[]
  /** Fallback when there is no pay history. */
  baseRate: number | null
  /** Agency workers are paid the contract rate for their role, never an hourly rate plus differentials. */
  agencyRate: number | null
  /** Texting allowed? false means push only. */
  smsOptIn: boolean
  /** Max hours per week from Availability, or null for no limit. */
  maxHoursPerWeek: number | null
}

export interface AvailabilityRule {
  /** 0 = Sunday ... 6 = Saturday. */
  dayOfWeek: number
  /** "Day", "Evening", "Night" */
  shiftTypes: string[]
}

export interface TimeOff {
  from: string
  to: string
  status: 'pending' | 'approved' | 'denied'
}

export interface Settings {
  /** Weekly hours above which time is overtime. */
  overtimeThreshold: number
  overtimeMultiplier: number
  /** 0 = Sunday. The pay week starts on this day. */
  weekStartsOn: number
  /** Minimum hours between the end of one shift and the start of the next. */
  minRestHours: number
}

export const DEFAULT_SETTINGS: Settings = {
  overtimeThreshold: 40,
  overtimeMultiplier: 1.5,
  weekStartsOn: 0,
  minRestHours: 8,
}

export interface CoverageRule {
  dayOfWeek: number
  /** Shift template id or name this rule is for. */
  templateId: string
  positionId: string
  requiredCount: number
  /** Optional census rule: one person per `residentsPer` residents (rounded up). */
  residentsPer: number | null
}

export interface LaborBudget {
  hours: number
  dollars: number
  agencyCap: number | null
}
