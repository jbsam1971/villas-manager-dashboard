// Staffing Calendar — alerts for the scheduler and director.
//
// Pure: given the week's schedule and setup, returns the list of things that need attention, worst
// first. The screens show the list; a later job can send the same alerts by text or email.

import { addDays, compareToBudget, coverageForDay, dayOfWeek, shiftWindow, weekTotals } from './calc.ts'
import type { WeekTotals } from './calc.ts'
import { isUrgent } from './candidates.ts'
import { DEFAULT_SETTINGS, WORKING_STATUSES } from './types.ts'
import type { CoverageRule, Differential, Employee, LaborBudget, Settings, Shift } from './types.ts'

export type AlertTone = 'high' | 'warn' | 'info'
export type AlertKind = 'overtime' | 'budget' | 'agency' | 'credential' | 'open_shift' | 'coverage'

export interface ScheduleAlert {
  tone: AlertTone
  kind: AlertKind
  title: string
  text: string
  shiftId?: string
  employeeId?: string
}

export interface AlertCredential {
  employeeId: string
  name: string
  /** 'YYYY-MM-DD' or null for no expiry. */
  expires: string | null
}

export interface AlertInput {
  weekStart: string
  /** Today as 'YYYY-MM-DD' (the caller's clock, so this stays pure). */
  today: string
  /** Now as minutes since 1970-01-01 (used only for "starting within 4 hours"). */
  nowMinutes: number
  shifts: Shift[]
  employees: Employee[]
  differentials: Differential[]
  rules: CoverageRule[]
  weekBudget: LaborBudget | null
  monthBudget: LaborBudget | null
  census: number | null
  credentials: AlertCredential[]
  /** Display names for shifts, e.g. "Evening 2–10p", keyed by shift id. */
  shiftNames?: Record<string, string>
  settings?: Settings
  /** Week totals that already blend what was really worked (past days) with the schedule (later days). Replaces the schedule-only totals. */
  totalsOverride?: WeekTotals
  /** The last day counted from timecards, when `totalsOverride` has actual hours in it. */
  actualThrough?: string | null
}

const DAY_LABEL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function dayLabel(date: string): string {
  return `${DAY_LABEL[dayOfWeek(date)]} ${date.slice(5).replace('-', '/')}`
}

const TONE_ORDER: Record<AlertTone, number> = { high: 0, warn: 1, info: 2 }

export function buildAlerts(input: AlertInput): ScheduleAlert[] {
  const settings = input.settings ?? DEFAULT_SETTINGS
  const out: ScheduleAlert[] = []
  const byName = new Map(input.employees.map((e) => [e.id, e.name]))
  const totals = input.totalsOverride ?? weekTotals(input.shifts, input.employees, input.differentials, input.weekStart, settings)
  const basis = input.actualThrough ? 'worked and scheduled' : 'scheduled'

  // ---- overtime
  for (const [employeeId, row] of Object.entries(totals.byEmployee)) {
    if (row.overtimeHours > 0) {
      out.push({
        tone: 'warn',
        kind: 'overtime',
        employeeId,
        title: `${byName.get(employeeId) ?? 'Someone'} has ${row.overtimeHours} h of overtime`,
        text: `${row.hours} h ${basis} this week. Moving a shift to someone under ${settings.overtimeThreshold} h would lower the cost.`,
      })
    }
  }

  // ---- budget
  if (input.weekBudget) {
    const cmp = compareToBudget(totals, input.weekBudget)
    if (cmp.hoursColor === 'red') {
      out.push({ tone: 'high', kind: 'budget', title: input.actualThrough ? 'Hours are over budget' : 'Scheduled hours are over budget', text: `${totals.scheduledHours} h ${basis} is ${cmp.hoursPct}% of the ${input.weekBudget.hours} h budget.` })
    } else if (cmp.hoursColor === 'amber') {
      out.push({ tone: 'info', kind: 'budget', title: input.actualThrough ? 'Hours are under budget' : 'Scheduled hours are under budget', text: `${totals.scheduledHours} h ${basis} is ${cmp.hoursPct}% of the ${input.weekBudget.hours} h budget. Check coverage.` })
    }
    if (cmp.dollarsColor === 'red') {
      out.push({ tone: 'high', kind: 'budget', title: 'Labor cost is over budget', text: `$${totals.laborDollars.toFixed(2)} is ${cmp.dollarsPct}% of the $${input.weekBudget.dollars.toFixed(2)} budget.` })
    }
  }
  if (input.monthBudget && input.monthBudget.agencyCap !== null) {
    const cmp = compareToBudget(totals, input.monthBudget)
    if (cmp.agencyNearCap) {
      const over = (cmp.agencyPctOfCap ?? 0) >= 100
      out.push({
        tone: over ? 'high' : 'warn',
        kind: 'agency',
        title: over ? 'Agency spend has reached the monthly cap' : 'Agency spend is at 90% of the monthly cap',
        text: `$${totals.agencyDollars.toFixed(2)} of $${input.monthBudget.agencyCap.toFixed(2)}.`,
      })
    }
  }

  // ---- credentials expiring within 30 days that block later shifts
  const soon = addDays(input.today, 30)
  for (const c of input.credentials) {
    if (!c.expires || c.expires > soon) continue
    const after = input.shifts.filter((s) => s.employeeId === c.employeeId && WORKING_STATUSES.includes(s.status) && s.date > c.expires!)
    const name = byName.get(c.employeeId) ?? 'Someone'
    if (after.length > 0) {
      out.push({
        tone: 'high',
        kind: 'credential',
        employeeId: c.employeeId,
        title: `${name}'s ${c.name} ${c.expires < input.today ? 'has expired' : `expires ${dayLabel(c.expires)}`}`,
        text: `${after.length} scheduled shift${after.length === 1 ? '' : 's'} after that date can't be worked until it is renewed.`,
      })
    } else if (c.expires >= input.today) {
      out.push({ tone: 'warn', kind: 'credential', employeeId: c.employeeId, title: `${name}'s ${c.name} expires ${dayLabel(c.expires)}`, text: 'Renewal needs to be uploaded and verified.' })
    }
  }

  // ---- open shifts starting soon
  for (const s of input.shifts) {
    if (s.status !== 'open' && s.status !== 'offered') continue
    if (s.date < input.weekStart || s.date > addDays(input.weekStart, 6)) continue
    const start = shiftWindow(s).start
    if (start < input.nowMinutes) continue
    if (isUrgent(s, input.nowMinutes)) {
      const mins = start - input.nowMinutes
      out.push({
        tone: 'high',
        kind: 'open_shift',
        shiftId: s.id,
        title: `Open shift starts in ${mins < 60 ? `${mins} min` : `${Math.round((mins / 60) * 10) / 10} h`}`,
        text: `${input.shiftNames?.[s.id] ?? 'Shift'} · ${s.positionId} · ${dayLabel(s.date)}. Offer it to everyone eligible now.`,
      })
    }
  }

  // ---- coverage below required, one alert per day
  for (let i = 0; i < 7; i++) {
    const date = addDays(input.weekStart, i)
    const rows = coverageForDay(input.shifts, input.rules, date, input.census).filter((r) => r.short > 0)
    if (rows.length === 0) continue
    const total = rows.reduce((sum, r) => sum + r.short, 0)
    out.push({
      tone: date <= input.today ? 'high' : 'warn',
      kind: 'coverage',
      title: `${dayLabel(date)}: coverage is short by ${total}`,
      text: rows.map((r) => `${r.templateId} ${r.positionId} ${r.scheduled} of ${r.required}`).join(' · '),
    })
  }

  return out.sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone])
}
