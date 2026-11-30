// Staffing Calendar — the one shared calculation service.
//
// Every number on the schedule screens (hours, overtime, cost, budget colors, coverage) comes from
// these functions, so the grid, the fill-open-shift panel, the alerts and the dashboard can never
// disagree. Pure code: no platform calls, no clock, no randomness. Tested in tests/scheduling.test.ts.

import { DEFAULT_SETTINGS, WORKING_STATUSES } from './types.ts'
import type { CoverageRule, Differential, Employee, LaborBudget, Settings, Shift } from './types.ts'

// ---------------------------------------------------------------- dates (no time zones)

const DAY_MS = 86_400_000

function toUtc(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

export function addDays(date: string, days: number): string {
  const d = new Date(toUtc(date) + days * DAY_MS)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

/** 0 = Sunday ... 6 = Saturday. */
export function dayOfWeek(date: string): number {
  return new Date(toUtc(date)).getUTCDay()
}

/** The first day of the pay week that contains `date`. */
export function weekStartOf(date: string, weekStartsOn: number = DEFAULT_SETTINGS.weekStartsOn): string {
  const back = (dayOfWeek(date) - weekStartsOn + 7) % 7
  return addDays(date, -back)
}

function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS)
}

// ---------------------------------------------------------------- shift time

/** Paid hours: the span (midnight-crossing allowed) minus the unpaid break. */
export function shiftHours(shift: Pick<Shift, 'startMin' | 'endMin' | 'breakMinutes'>): number {
  const span = shift.endMin > shift.startMin ? shift.endMin - shift.startMin : shift.endMin + 1440 - shift.startMin
  return Math.max(0, span - shift.breakMinutes) / 60
}

/** Start and end as absolute minutes since 1970-01-01, so shifts on different days can be compared. */
export function shiftWindow(shift: Pick<Shift, 'date' | 'startMin' | 'endMin'>): { start: number; end: number } {
  const base = Math.round(toUtc(shift.date) / 60_000)
  const start = base + shift.startMin
  const end = shift.endMin > shift.startMin ? base + shift.endMin : base + 1440 + shift.endMin
  return { start, end }
}

export function shiftsOverlap(a: Shift, b: Shift): boolean {
  const x = shiftWindow(a)
  const y = shiftWindow(b)
  return x.start < y.end && y.start < x.end
}

/** Hours of rest between two shifts; -1 when they overlap. */
export function restHoursBetween(a: Shift, b: Shift): number {
  const x = shiftWindow(a)
  const y = shiftWindow(b)
  if (x.start < y.end && y.start < x.end) return -1
  const gapMinutes = x.start >= y.end ? x.start - y.end : y.start - x.end
  return gapMinutes / 60
}

// ---------------------------------------------------------------- pay

/** The HR rate in effect on a date: the latest pay-history row on or before it, else the base rate. */
export function rateOn(employee: Pick<Employee, 'payHistory' | 'baseRate'>, date: string): number {
  const rows = employee.payHistory.filter((p) => p.effective <= date).sort((a, b) => (a.effective < b.effective ? 1 : -1))
  return rows[0]?.rate ?? employee.baseRate ?? 0
}

/**
 * Dollars per hour added by the differentials that apply to this shift: fixed amounts plus
 * multipliers (1.5 adds half the base rate). A differential with a position override only counts
 * for that position. "Pickup bonus" is handled separately, from the shift's own bonus.
 */
export function differentialPerHour(baseRate: number, differentials: Differential[], types: string[], positionId: string): number {
  let total = 0
  for (const type of types) {
    if (type.toLowerCase() === 'pickup bonus') continue
    const matches = differentials.filter((d) => d.type.toLowerCase() === type.toLowerCase())
    // A position-specific row wins over the general row for the same type.
    const chosen = matches.find((d) => d.positionOverride === positionId) ?? matches.find((d) => d.positionOverride === null)
    if (!chosen) continue
    total += (chosen.amountPerHour ?? 0) + (chosen.multiplier !== null ? baseRate * (chosen.multiplier - 1) : 0)
  }
  return total
}

// ---------------------------------------------------------------- hours and overtime

function inWeek(date: string, weekStart: string): boolean {
  const d = daysBetween(weekStart, date)
  return d >= 0 && d <= 6
}

/** Hours an employee is scheduled to work in the pay week that starts on `weekStart`. */
export function projectedHours(shifts: Shift[], employeeId: string, weekStart: string): number {
  return shifts
    .filter((s) => s.employeeId === employeeId && WORKING_STATUSES.includes(s.status) && inWeek(s.date, weekStart))
    .reduce((sum, s) => sum + shiftHours(s), 0)
}

/**
 * Would adding `shift` for `employee` push them over the weekly threshold? Exempt staff and agency
 * workers never trigger overtime (agency is billed at a contract rate). The shift itself is ignored
 * if it is already in `shifts` for this person, so the same check works before and after assigning.
 */
export function wouldCauseOvertime(employee: Employee, shift: Shift, shifts: Shift[], settings: Settings = DEFAULT_SETTINGS): boolean {
  if (employee.flsa === 'exempt' || employee.employmentType === 'agency') return false
  const weekStart = weekStartOf(shift.date, settings.weekStartsOn)
  const others = shifts.filter((s) => s.id !== shift.id)
  return projectedHours(others, employee.id, weekStart) + shiftHours(shift) > settings.overtimeThreshold
}

export interface ShiftCost {
  hours: number
  regularHours: number
  overtimeHours: number
  baseRate: number
  differentialPerHour: number
  bonusPerHour: number
  /** Dollars per regular hour: base rate + differentials + same-day bonus. */
  regularRate: number
  total: number
  isAgency: boolean
}

/**
 * What one shift costs for one person.
 * - Hours x (HR rate on the shift date + differentials + same-day pickup bonus).
 * - Hours past the weekly threshold are paid at the overtime multiplier. `hoursBefore` is how many
 *   hours the person already works earlier in that pay week, so cost depends on order.
 * - Agency workers cost hours x the contract rate, with no differentials or overtime.
 */
export function shiftCost(
  employee: Employee,
  shift: Shift,
  hoursBefore: number,
  differentials: Differential[],
  settings: Settings = DEFAULT_SETTINGS,
): ShiftCost {
  const hours = shiftHours(shift)
  if (employee.employmentType === 'agency') {
    const rate = employee.agencyRate ?? rateOn(employee, shift.date)
    return { hours, regularHours: hours, overtimeHours: 0, baseRate: rate, differentialPerHour: 0, bonusPerHour: 0, regularRate: rate, total: round2(hours * rate), isAgency: true }
  }

  const baseRate = rateOn(employee, shift.date)
  const diff = differentialPerHour(baseRate, differentials, shift.differentialTypes, shift.positionId)
  const bonus = shift.isSameDay ? shift.pickupBonus : 0
  const regularRate = baseRate + diff + bonus

  const overtimeHours = employee.flsa === 'exempt' ? 0 : Math.max(0, Math.min(hours, hoursBefore + hours - settings.overtimeThreshold))
  const regularHours = hours - overtimeHours
  const total = regularHours * regularRate + overtimeHours * regularRate * settings.overtimeMultiplier
  return { hours, regularHours, overtimeHours, baseRate, differentialPerHour: diff, bonusPerHour: bonus, regularRate, total: round2(total), isAgency: false }
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100
}

// ---------------------------------------------------------------- week totals and budget

export interface WeekTotals {
  weekStart: string
  scheduledHours: number
  laborDollars: number
  overtimeHours: number
  overtimeDollars: number
  agencyHours: number
  agencyDollars: number
  openShifts: number
  /** Hours and dollars by employee, for the grid's weekly-hours column. */
  byEmployee: Record<string, { hours: number; dollars: number; overtimeHours: number }>
}

/**
 * The cost of every working shift in one pay week, keyed by shift id. Each person's shifts are costed in
 * date order, so overtime lands on the shift where the weekly threshold is actually crossed (the grid
 * marks that shift "OT"), not spread evenly.
 */
export function shiftCosts(shifts: Shift[], employees: Employee[], differentials: Differential[], weekStart: string, settings: Settings = DEFAULT_SETTINGS): Record<string, ShiftCost> {
  const byId = new Map(employees.map((e) => [e.id, e]))
  const mine = new Map<string, Shift[]>()
  for (const s of shifts) {
    if (!inWeek(s.date, weekStart) || !s.employeeId || !WORKING_STATUSES.includes(s.status)) continue
    const list = mine.get(s.employeeId) ?? []
    list.push(s)
    mine.set(s.employeeId, list)
  }

  const out: Record<string, ShiftCost> = {}
  for (const [employeeId, list] of mine) {
    const employee = byId.get(employeeId)
    if (!employee) continue
    list.sort((a, b) => shiftWindow(a).start - shiftWindow(b).start)
    let before = 0
    for (const s of list) {
      const cost = shiftCost(employee, s, before, differentials, settings)
      out[s.id] = cost
      before += cost.hours
    }
  }
  return out
}

/** Totals for one pay week, built from the per-shift costs so the grid and the cards always agree. */
export function weekTotals(shifts: Shift[], employees: Employee[], differentials: Differential[], weekStart: string, settings: Settings = DEFAULT_SETTINGS): WeekTotals {
  const totals: WeekTotals = { weekStart, scheduledHours: 0, laborDollars: 0, overtimeHours: 0, overtimeDollars: 0, agencyHours: 0, agencyDollars: 0, openShifts: 0, byEmployee: {} }
  totals.openShifts = shifts.filter((s) => inWeek(s.date, weekStart) && (s.status === 'open' || s.status === 'offered')).length

  const costs = shiftCosts(shifts, employees, differentials, weekStart, settings)
  for (const s of shifts) {
    const cost = costs[s.id]
    if (!cost || !s.employeeId) continue
    const row = totals.byEmployee[s.employeeId] ?? { hours: 0, dollars: 0, overtimeHours: 0 }
    row.hours += cost.hours
    row.dollars += cost.total
    row.overtimeHours += cost.overtimeHours
    totals.byEmployee[s.employeeId] = row
    totals.scheduledHours += cost.hours
    totals.laborDollars += cost.total
    totals.overtimeHours += cost.overtimeHours
    if (cost.overtimeHours > 0) totals.overtimeDollars += round2(cost.overtimeHours * cost.regularRate * settings.overtimeMultiplier)
    if (cost.isAgency) {
      totals.agencyHours += cost.hours
      totals.agencyDollars += cost.total
    }
  }

  for (const row of Object.values(totals.byEmployee)) row.dollars = round2(row.dollars)
  totals.laborDollars = round2(totals.laborDollars)
  totals.overtimeDollars = round2(totals.overtimeDollars)
  totals.agencyDollars = round2(totals.agencyDollars)
  return totals
}

export type BudgetColor = 'green' | 'amber' | 'red'

/** Green when 95 to 105 percent of budget, amber under 95, red over 105. A zero budget with hours is red. */
export function budgetColor(actual: number, budget: number): BudgetColor {
  if (budget <= 0) return actual > 0 ? 'red' : 'green'
  const pct = (actual / budget) * 100
  if (pct > 105) return 'red'
  if (pct < 95) return 'amber'
  return 'green'
}

export interface BudgetComparison {
  hoursColor: BudgetColor
  dollarsColor: BudgetColor
  hoursPct: number
  dollarsPct: number
  agencyPctOfCap: number | null
  /** True once agency spend reaches 90 percent of the cap. */
  agencyNearCap: boolean
}

export function compareToBudget(totals: Pick<WeekTotals, 'scheduledHours' | 'laborDollars' | 'agencyDollars'>, budget: LaborBudget): BudgetComparison {
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0)
  const agencyPct = budget.agencyCap !== null && budget.agencyCap > 0 ? pct(totals.agencyDollars, budget.agencyCap) : null
  return {
    hoursColor: budgetColor(totals.scheduledHours, budget.hours),
    dollarsColor: budgetColor(totals.laborDollars, budget.dollars),
    hoursPct: pct(totals.scheduledHours, budget.hours),
    dollarsPct: pct(totals.laborDollars, budget.dollars),
    agencyPctOfCap: agencyPct,
    agencyNearCap: agencyPct !== null && agencyPct >= 90,
  }
}

/** Direct-care hours per resident per day (the care-hours-per-resident-day figure on the budget cards). */
export function careHoursPerResidentDay(careHours: number, census: number, days: number): number {
  if (census <= 0 || days <= 0) return 0
  return Math.round((careHours / (census * days)) * 100) / 100
}

// ---------------------------------------------------------------- coverage

export interface CoverageRow {
  templateId: string
  positionId: string
  required: number
  scheduled: number
  short: number
}

/**
 * Coverage for one day against the coverage rules. The requirement is the rule's fixed count, or the
 * census formula (one per `residentsPer` residents, rounded up) when that is higher.
 * Only people actually expected to work count; open and called-off shifts do not.
 */
export function coverageForDay(shifts: Shift[], rules: CoverageRule[], date: string, census: number | null): CoverageRow[] {
  const dow = dayOfWeek(date)
  return rules
    .filter((r) => r.dayOfWeek === dow)
    .map((r) => {
      const fromCensus = r.residentsPer && census ? Math.ceil(census / r.residentsPer) : 0
      const required = Math.max(r.requiredCount, fromCensus)
      const scheduled = shifts.filter(
        (s) => s.date === date && s.templateId === r.templateId && s.positionId === r.positionId && s.employeeId !== null && WORKING_STATUSES.includes(s.status),
      ).length
      return { templateId: r.templateId, positionId: r.positionId, required, scheduled, short: Math.max(0, required - scheduled) }
    })
}
