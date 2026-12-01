// Time & Attendance — what the Staffing Calendar and Executive Dashboard show once people have actually worked.
//
// Days before today use the timecards (what was really worked and paid); today and later use the schedule. Overtime for the
// days still to come is worked out on top of the hours already worked, so "actual + projected" overtime is right. Pure.

import { shiftCosts, weekTotals } from '../scheduling/calc.ts'
import type { WeekTotals } from '../scheduling/calc.ts'
import { addDays } from '../scheduling/calc.ts'
import type { Differential, Employee, Settings, Shift } from '../scheduling/types.ts'
import { DEFAULT_SETTINGS } from '../scheduling/types.ts'
import type { EmployeeTimecard } from './types.ts'

const round2 = (n: number): number => Math.round(n * 100) / 100

export interface BlendedWeek {
  totals: WeekTotals
  /** The last day counted from timecards (yesterday, or the end of the week), or null when no day of this week has passed. */
  actualThrough: string | null
  actualHours: number
  actualDollars: number
  projectedHours: number
  projectedDollars: number
}

/** One person's worked hours, dollars and overtime on the days of this week before `today`. */
interface Actual {
  hours: number
  dollars: number
  overtimeHours: number
  overtimeDollars: number
}

function actualsFor(card: EmployeeTimecard, from: string, through: string): Actual {
  const a: Actual = { hours: 0, dollars: 0, overtimeHours: 0, overtimeDollars: 0 }
  for (const l of card.lines) {
    if (l.date < from || l.date > through) continue
    if (l.kind === 'worked') a.hours += l.paidHours
    for (const code of Object.keys(l.codes) as Array<keyof typeof l.codes>) {
      const v = l.codes[code]!
      a.dollars += v.amount
      if (code === 'OT' || code === 'DT') {
        a.overtimeHours += v.hours
        a.overtimeDollars += v.amount
      }
    }
  }
  return a
}

/**
 * The week's totals with real hours and money for days that have passed and the schedule for the rest.
 * `cards` are the calculated timecards covering the week (any pay period split is fine).
 */
export function blendWeek(args: {
  weekStart: string
  today: string
  shifts: Shift[]
  employees: Employee[]
  differentials: Differential[]
  settings?: Settings
  cards: EmployeeTimecard[]
}): BlendedWeek {
  const settings = args.settings ?? DEFAULT_SETTINGS
  const weekEnd = addDays(args.weekStart, 6)
  const base = weekTotals(args.shifts, args.employees, args.differentials, args.weekStart, settings)
  const through = args.today > weekEnd ? weekEnd : addDays(args.today, -1)
  if (through < args.weekStart) return { totals: base, actualThrough: null, actualHours: 0, actualDollars: 0, projectedHours: base.scheduledHours, projectedDollars: base.laborDollars }

  const totals: WeekTotals = { weekStart: args.weekStart, scheduledHours: 0, laborDollars: 0, overtimeHours: 0, overtimeDollars: 0, agencyHours: 0, agencyDollars: 0, openShifts: base.openShifts, byEmployee: {} }
  const row = (id: string) => (totals.byEmployee[id] ??= { hours: 0, dollars: 0, overtimeHours: 0 })

  // ---- the days that have passed: what was really worked and paid
  const worked = new Map<string, number>()
  for (const card of args.cards) {
    if (card.isAgency) {
      for (const l of card.agencyLines) {
        if (l.date < args.weekStart || l.date > through) continue
        totals.scheduledHours += l.hours
        totals.laborDollars += l.amount
        totals.agencyHours += l.hours
        totals.agencyDollars += l.amount
        const r = row(card.employeeId)
        r.hours += l.hours
        r.dollars += l.amount
      }
      continue
    }
    const a = actualsFor(card, args.weekStart, through)
    if (a.hours === 0 && a.dollars === 0) continue
    worked.set(card.employeeId, a.hours)
    totals.scheduledHours += a.hours
    totals.laborDollars += a.dollars
    totals.overtimeHours += a.overtimeHours
    totals.overtimeDollars += a.overtimeDollars
    const r = row(card.employeeId)
    r.hours += a.hours
    r.dollars += a.dollars
    r.overtimeHours += a.overtimeHours
  }
  const actualHours = round2(totals.scheduledHours)
  const actualDollars = round2(totals.laborDollars)

  // ---- the days to come: the schedule, costed on top of the hours already worked
  const future = args.shifts.filter((s) => s.date > through)
  const stand: Shift[] = []
  for (const [employeeId, hours] of worked) {
    let left = hours
    let n = 0
    while (left > 0.0001) {
      const chunk = Math.min(12, left)
      stand.push({
        id: `actual-${employeeId}-${n++}`,
        date: args.weekStart,
        startMin: 0,
        endMin: Math.round(chunk * 60),
        breakMinutes: 0,
        positionId: '',
        unit: null,
        employeeId,
        status: 'scheduled',
        source: 'schedule',
        isSameDay: false,
        pickupBonus: 0,
        differentialTypes: [],
        templateId: null,
        version: 1,
      })
      left -= chunk
    }
  }
  const costs = shiftCosts([...stand, ...future], args.employees, args.differentials, args.weekStart, settings)
  for (const s of future) {
    const c = costs[s.id]
    if (!c || !s.employeeId) continue
    const r = row(s.employeeId)
    r.hours += c.hours
    r.dollars += c.total
    r.overtimeHours += c.overtimeHours
    totals.scheduledHours += c.hours
    totals.laborDollars += c.total
    totals.overtimeHours += c.overtimeHours
    if (c.overtimeHours > 0) totals.overtimeDollars += round2(c.overtimeHours * c.regularRate * settings.overtimeMultiplier)
    if (c.isAgency) {
      totals.agencyHours += c.hours
      totals.agencyDollars += c.total
    }
  }

  totals.scheduledHours = round2(totals.scheduledHours)
  totals.laborDollars = round2(totals.laborDollars)
  totals.overtimeHours = round2(totals.overtimeHours)
  totals.overtimeDollars = round2(totals.overtimeDollars)
  totals.agencyHours = round2(totals.agencyHours)
  totals.agencyDollars = round2(totals.agencyDollars)
  for (const r of Object.values(totals.byEmployee)) {
    r.hours = round2(r.hours)
    r.dollars = round2(r.dollars)
    r.overtimeHours = round2(r.overtimeHours)
  }
  return {
    totals,
    actualThrough: through,
    actualHours,
    actualDollars,
    projectedHours: round2(totals.scheduledHours - actualHours),
    projectedDollars: round2(totals.laborDollars - actualDollars),
  }
}

// ---------------------------------------------------------------- the Executive Dashboard's labor numbers

export interface LaborSnapshot {
  /** Hours actually worked in the period so far, payroll staff and agency. */
  workedHours: number
  overtimeHours: number
  /** Overtime hours as a share of worked payroll hours (0 to 100). */
  overtimePct: number
  /** Worked hours per resident per day, over the days that have passed. */
  careHoursPerResidentDay: number | null
  callOffs: number
  noShows: number
  daysCounted: number
}

/**
 * The four labor numbers on the Executive Dashboard for a pay period, from the same timecards the Timecards screen shows.
 * `through` is the last day counted (yesterday, or the period's last day), `census` the residents in the building.
 */
export function laborSnapshot(args: { cards: EmployeeTimecard[]; periodStart: string; through: string; census: number | null }): LaborSnapshot {
  let worked = 0
  let payrollWorked = 0
  let overtime = 0
  let callOffs = 0
  let noShows = 0
  for (const c of args.cards) {
    for (const l of c.lines) {
      if (l.date < args.periodStart || l.date > args.through) continue
      if (l.kind === 'worked') {
        worked += l.paidHours
        if (!c.isAgency) payrollWorked += l.paidHours
      }
      overtime += (l.codes.OT?.hours ?? 0) + (l.codes.DT?.hours ?? 0)
    }
    for (const x of c.exceptions) {
      if (x.date < args.periodStart || x.date > args.through) continue
      if (x.type === 'call_off') callOffs++
      if (x.type === 'no_show') noShows++
    }
  }
  const days = Math.max(0, Math.round((Date.parse(`${args.through}T00:00:00Z`) - Date.parse(`${args.periodStart}T00:00:00Z`)) / 86_400_000) + 1)
  return {
    workedHours: round2(worked),
    overtimeHours: round2(overtime),
    overtimePct: payrollWorked > 0 ? Math.round((overtime / payrollWorked) * 1000) / 10 : 0,
    careHoursPerResidentDay: args.census && args.census > 0 && days > 0 ? round2(worked / (args.census * days)) : null,
    callOffs,
    noShows,
    daysCounted: days,
  }
}
