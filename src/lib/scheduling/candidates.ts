// Staffing Calendar — who can be offered an open shift, and in what order.
//
// Pure rules. The HR module decides the person-level questions (active, credentials current,
// exclusion check clear); those answers come in as `hrEligibility`. This file adds the shift-level
// questions: right position, available, not on time off, no overlap, enough rest, within their
// hours limit. Then it ranks: no-overtime first, then cheapest, then whoever picked up the fewest
// shifts this month.

import { DEFAULT_SETTINGS } from './types.ts'
import type { AvailabilityRule, Differential, Employee, Settings, Shift, TimeOff } from './types.ts'
import { dayOfWeek, restHoursBetween, shiftCost, shiftHours, shiftsOverlap, weekStartOf, projectedHours, wouldCauseOvertime } from './calc.ts'
import type { ShiftCost } from './calc.ts'
import { WORKING_STATUSES } from './types.ts'

export type ShiftType = 'Day' | 'Evening' | 'Night'

/** Which Availability shift type a shift belongs to, from its start time: Night 10 PM to 5 AM, Day before 2 PM, else Evening. */
export function shiftTypeOf(shift: Pick<Shift, 'startMin'>): ShiftType {
  const hour = Math.floor(shift.startMin / 60)
  if (hour >= 22 || hour < 5) return 'Night'
  if (hour < 14) return 'Day'
  return 'Evening'
}

export interface HrEligibility {
  eligible: boolean
  reason: string | null
}

export interface CandidateContext {
  /** Every shift in the schedule (used for overlap, rest and weekly hours). */
  shifts: Shift[]
  differentials: Differential[]
  availability: Record<string, AvailabilityRule[]>
  timeOff: Record<string, TimeOff[]>
  /** From the HR module: active, credentials current, exclusion check clear. Missing means not eligible. */
  hrEligibility: Record<string, HrEligibility>
  /** Shifts picked up this month, for the fairness tie-break. */
  pickupsThisMonth: Record<string, number>
  settings?: Settings
}

export interface Eligibility {
  eligible: boolean
  reasons: string[]
}

/** Why a person can or cannot take this shift. Every failed rule is listed, so the screen can show all of them. */
export function isEligibleForShift(employee: Employee, shift: Shift, ctx: CandidateContext): Eligibility {
  const settings = ctx.settings ?? DEFAULT_SETTINGS
  const reasons: string[] = []

  const hr = ctx.hrEligibility[employee.id]
  if (!hr) reasons.push('No HR eligibility on file')
  else if (!hr.eligible) reasons.push(hr.reason ?? 'Not eligible')

  if (!employee.positionIds.includes(shift.positionId)) reasons.push('Not qualified for this position')

  const rules = ctx.availability[employee.id]
  if (rules && rules.length > 0) {
    const dow = dayOfWeek(shift.date)
    const type = shiftTypeOf(shift)
    const ok = rules.some((r) => r.dayOfWeek === dow && r.shiftTypes.includes(type))
    if (!ok) reasons.push(`Not available for ${type.toLowerCase()} shifts on this day`)
  }

  const onTimeOff = (ctx.timeOff[employee.id] ?? []).some((t) => t.status === 'approved' && t.from <= shift.date && shift.date <= t.to)
  if (onTimeOff) reasons.push('On approved time off')

  // Whoever called off this shift is not offered it back.
  if (ctx.shifts.some((s) => s.id !== shift.id && s.employeeId === employee.id && s.status === 'called_off' && s.date === shift.date && s.startMin === shift.startMin)) {
    reasons.push('Called off this shift')
  }

  const mine = ctx.shifts.filter((s) => s.id !== shift.id && s.employeeId === employee.id && WORKING_STATUSES.includes(s.status))
  if (mine.some((s) => shiftsOverlap(s, shift))) reasons.push('Already has an overlapping shift')
  else if (mine.some((s) => restHoursBetween(s, shift) < settings.minRestHours)) reasons.push(`Less than ${settings.minRestHours} hours of rest between shifts`)

  if (employee.maxHoursPerWeek !== null) {
    const after = projectedHours(ctx.shifts.filter((s) => s.id !== shift.id), employee.id, weekStartOf(shift.date, settings.weekStartsOn)) + shiftHours(shift)
    if (after > employee.maxHoursPerWeek) reasons.push(`Over their ${employee.maxHoursPerWeek}-hour weekly limit`)
  }

  return { eligible: reasons.length === 0, reasons }
}

export type OfferTier = 'no_ot' | 'ot' | 'agency'

export interface Candidate {
  employee: Employee
  tier: OfferTier
  causesOvertime: boolean
  hoursBefore: number
  hoursAfter: number
  cost: ShiftCost
  /** Text if they have opted in to texts, otherwise the app only. */
  channel: 'sms' | 'push'
  pickupsThisMonth: number
}

/**
 * Everyone who can take the shift, best first: no-overtime before overtime before agency, then lowest
 * cost, then fewest pickups this month, then name (so the order is the same every time).
 */
export function rankCandidates(employees: Employee[], shift: Shift, ctx: CandidateContext): Candidate[] {
  const settings = ctx.settings ?? DEFAULT_SETTINGS
  const weekStart = weekStartOf(shift.date, settings.weekStartsOn)

  const candidates: Candidate[] = []
  for (const employee of employees) {
    if (!isEligibleForShift(employee, shift, ctx).eligible) continue
    const hoursBefore = projectedHours(ctx.shifts.filter((s) => s.id !== shift.id), employee.id, weekStart)
    const cost = shiftCost(employee, shift, hoursBefore, ctx.differentials, settings)
    const causesOvertime = wouldCauseOvertime(employee, shift, ctx.shifts, settings)
    const tier: OfferTier = employee.employmentType === 'agency' ? 'agency' : causesOvertime ? 'ot' : 'no_ot'
    candidates.push({
      employee,
      tier,
      causesOvertime,
      hoursBefore,
      hoursAfter: hoursBefore + cost.hours,
      cost,
      channel: employee.smsOptIn ? 'sms' : 'push',
      pickupsThisMonth: ctx.pickupsThisMonth[employee.id] ?? 0,
    })
  }

  const tierOrder: Record<OfferTier, number> = { no_ot: 0, ot: 1, agency: 2 }
  return candidates.sort(
    (a, b) =>
      tierOrder[a.tier] - tierOrder[b.tier] ||
      a.cost.total - b.cost.total ||
      a.pickupsThisMonth - b.pickupsThisMonth ||
      a.employee.name.localeCompare(b.employee.name),
  )
}

/** The people for one escalation step: tier 1 = no overtime, tier 2 = overtime (director approval needed), tier 3 = agency. */
export function candidatesForTier(candidates: Candidate[], tier: OfferTier): Candidate[] {
  return candidates.filter((c) => c.tier === tier)
}

/** A shift starting in under 4 hours is urgent: skip the tiers and offer to everyone eligible at once. */
export function isUrgent(shift: Pick<Shift, 'date' | 'startMin'>, nowMinutesSinceEpoch: number, urgentHours = 4): boolean {
  const [y, m, d] = shift.date.split('-').map(Number)
  const start = Math.round(Date.UTC(y, m - 1, d) / 60_000) + shift.startMin
  return start - nowMinutesSinceEpoch < urgentHours * 60
}
