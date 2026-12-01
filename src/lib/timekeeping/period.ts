// Time & Attendance — what the Timecards screen shows for one pay period: each person's state, the six summary cards,
// and the counts on the filters. Pure, so the screen, the employee tab and the dashboard all agree.

import { shiftHours } from '../scheduling/calc.ts'
import type { Employee, LaborBudget, Shift } from '../scheduling/types.ts'
import { WORKING_STATUSES } from '../scheduling/types.ts'
import type { EmployeeTimecard } from './types.ts'

/** approved = the director signed off (or it was exported); awaiting_director = a supervisor approved it. */
export type CardState = 'approved' | 'awaiting_director' | 'needs_fixing' | 'ready'
export type SavedStatus = 'open' | 'employee_confirmed' | 'supervisor_approved' | 'director_approved' | 'exported'

export interface CardSummary {
  employeeId: string
  isAgency: boolean
  state: CardState
  /** The employee confirmed this card (it is still waiting for a supervisor). */
  confirmed: boolean
  workedHours: number
  overtimeHours: number
  gross: number
  blocking: number
  /** Dollars to invoice, for agency workers. */
  invoice: number
}

export interface PeriodKpis {
  /** Payroll cards only (agency workers are invoiced, not paid through payroll). */
  approved: number
  payrollCards: number
  openExceptions: number
  workedHours: number
  scheduledToDate: number
  overtimeHours: number
  grossPayroll: number
  budgetDollars: number | null
  agencyDollars: number
  agencyHours: number
}

export interface PeriodSummary {
  rows: CardSummary[]
  kpis: PeriodKpis
  counts: { all: number; needs_fixing: number; ready: number; awaiting_director: number; approved: number }
}

const FINAL: SavedStatus[] = ['director_approved', 'exported']

export function summarizePeriod(input: {
  cards: EmployeeTimecard[]
  employees: Employee[]
  savedStatuses: Record<string, SavedStatus>
  shifts: Shift[]
  periodStart: string
  periodEnd: string
  today: string
  weekBudget: LaborBudget | null
  periodDays: number
  /** Punch fixes employees asked for that nobody has decided yet, by employee. They hold a card back like an open exception. */
  pendingRequests?: Record<string, number>
}): PeriodSummary {
  const saved = input.savedStatuses
  const rows: CardSummary[] = input.cards.map((c) => {
    const status = saved[c.employeeId] ?? 'open'
    const blocking = c.blocking + (input.pendingRequests?.[c.employeeId] ?? 0)
    const state: CardState = blocking > 0 ? 'needs_fixing' : FINAL.includes(status) ? 'approved' : status === 'supervisor_approved' ? 'awaiting_director' : 'ready'
    const ot = (c.totals.OT?.hours ?? 0) + (c.totals.DT?.hours ?? 0)
    return {
      employeeId: c.employeeId,
      isAgency: c.isAgency,
      state,
      confirmed: status === 'employee_confirmed',
      workedHours: c.paidHours,
      overtimeHours: Math.round(ot * 100) / 100,
      gross: c.grossPay,
      blocking,
      invoice: Math.round(c.agencyLines.reduce((s, l) => s + l.amount, 0) * 100) / 100,
    }
  })

  const payroll = rows.filter((r) => !r.isAgency)
  const agency = rows.filter((r) => r.isAgency)
  const ids = new Set(input.cards.map((c) => c.employeeId))
  const through = input.today < input.periodEnd ? input.today : input.periodEnd
  const scheduled = input.shifts
    .filter((s) => s.employeeId && ids.has(s.employeeId) && WORKING_STATUSES.includes(s.status) && s.date >= input.periodStart && s.date <= through)
    .reduce((sum, s) => sum + shiftHours(s), 0)

  const round = (n: number) => Math.round(n * 100) / 100
  const kpis: PeriodKpis = {
    approved: payroll.filter((r) => r.state === 'approved').length,
    payrollCards: payroll.length,
    openExceptions: rows.reduce((s, r) => s + r.blocking, 0),
    workedHours: round(rows.reduce((s, r) => s + r.workedHours, 0)),
    scheduledToDate: round(scheduled),
    overtimeHours: round(payroll.reduce((s, r) => s + r.overtimeHours, 0)),
    grossPayroll: round(payroll.reduce((s, r) => s + r.gross, 0)),
    budgetDollars: input.weekBudget ? round((input.weekBudget.dollars * input.periodDays) / 7) : null,
    agencyDollars: round(agency.reduce((s, r) => s + r.invoice, 0)),
    agencyHours: round(agency.reduce((s, r) => s + r.workedHours, 0)),
  }

  return {
    rows,
    kpis,
    counts: {
      all: rows.length,
      needs_fixing: rows.filter((r) => r.state === 'needs_fixing').length,
      ready: rows.filter((r) => r.state === 'ready').length,
      awaiting_director: rows.filter((r) => r.state === 'awaiting_director').length,
      approved: rows.filter((r) => r.state === 'approved').length,
    },
  }
}

/** True when every payroll timecard is approved and nothing is open: the only time "Send to payroll" is allowed. */
export function readyForPayroll(summary: PeriodSummary): boolean {
  return summary.kpis.payrollCards > 0 && summary.rows.filter((r) => !r.isAgency).every((r) => r.state === 'approved') && summary.kpis.openExceptions === 0
}
