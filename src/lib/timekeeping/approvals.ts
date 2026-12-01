// Time & Attendance — approvals, locking, closing a pay period and the PTO and sick ledger (pure and tested).
//
// A timecard moves: open -> employee confirmed -> supervisor approved -> director approved -> exported.
// Each of the first three steps is a signed sign-off, with no PIN (see signatures.ts). Approved timecards are locked; they can only
// be changed by reopening them (which is logged) until they have been exported. Nothing here touches the platform.

import type { SavedStatus } from './period.ts'
import type { EmployeeTimecard } from './types.ts'

export type ApprovalStep = 'confirm' | 'supervisor' | 'director'
export type PeriodState = 'open' | 'closed' | 'exported'

export const STEP_LABEL: Record<ApprovalStep, string> = {
  confirm: 'Employee confirmed',
  supervisor: 'Supervisor approved',
  director: 'Director signed off',
}

export const STATUS_AFTER: Record<ApprovalStep, SavedStatus> = {
  confirm: 'employee_confirmed',
  supervisor: 'supervisor_approved',
  director: 'director_approved',
}

export interface ApprovalContext {
  status: SavedStatus
  /** Open exceptions plus punch fixes still waiting. */
  blocking: number
  isAgency: boolean
  /** The pay period has ended (approvals only open after its last day). */
  periodEnded: boolean
  periodState: PeriodState
  /** The saved approval no longer matches what the punches add up to. */
  drifted?: boolean
}

export type Verdict = { ok: true } | { ok: false; reason: string }

const no = (reason: string): Verdict => ({ ok: false, reason })

/** Whether a step can be signed right now, and if not, the plain reason. */
export function canSign(step: ApprovalStep, c: ApprovalContext): Verdict {
  if (c.isAgency) return no('Agency hours are invoiced to the agency, not approved for payroll.')
  if (c.periodState === 'exported' || c.status === 'exported') return no('This timecard was already sent to payroll.')
  if (c.periodState === 'closed') return no('This pay period is closed.')
  if (!c.periodEnded) return no("The pay period hasn't ended yet. Approvals open after its last day.")
  if (c.blocking > 0) return no(`${c.blocking} item${c.blocking === 1 ? '' : 's'} to fix first (exceptions or punch fixes waiting).`)
  if (c.drifted) return no('The hours changed since this was last signed. Reopen it and sign again.')
  if (step === 'confirm') return c.status === 'open' ? { ok: true } : no(c.status === 'employee_confirmed' ? 'Already confirmed by the employee.' : 'Already approved.')
  if (step === 'supervisor') return c.status === 'open' || c.status === 'employee_confirmed' ? { ok: true } : no('Already approved by a supervisor.')
  if (c.status === 'supervisor_approved') return { ok: true }
  return no(c.status === 'director_approved' ? 'Already signed off by the director.' : 'A supervisor has to approve it first.')
}

/** Approved timecards are locked: nobody edits punches or resolves exceptions until it is reopened. */
export function isLocked(status: SavedStatus): boolean {
  return status === 'supervisor_approved' || status === 'director_approved' || status === 'exported'
}

export function canReopen(c: Pick<ApprovalContext, 'status' | 'periodState'>): Verdict {
  if (c.status === 'exported' || c.periodState === 'exported') return no('Already sent to payroll. A correction now becomes a payroll adjustment in the next period.')
  if (c.periodState === 'closed') return no('This pay period is closed. Reopen the period first.')
  if (c.status === 'open') return no('This timecard is not signed yet.')
  return { ok: true }
}

/** Compares what was saved when a timecard was approved with what the punches add up to now. */
export function hasDrifted(saved: { paidHours: number | null; grossPay: number | null } | undefined, card: Pick<EmployeeTimecard, 'paidHours' | 'grossPay'>): boolean {
  if (!saved || saved.paidHours === null || saved.grossPay === null) return false
  return Math.abs(saved.paidHours - card.paidHours) > 0.005 || Math.abs(saved.grossPay - card.grossPay) > 0.005
}

// ---------------------------------------------------------------- change log

export interface LogEntry {
  at: number
  by: string
  text: string
}

export function parseLog(json: string | null | undefined): LogEntry[] {
  if (!json) return []
  try {
    const v = JSON.parse(json) as unknown
    return Array.isArray(v) ? (v as LogEntry[]).filter((e) => e && typeof e.text === 'string') : []
  } catch {
    return []
  }
}

export function appendLog(json: string | null | undefined, entry: LogEntry): string {
  return JSON.stringify([...parseLog(json), entry])
}

// ---------------------------------------------------------------- the PTO and sick ledger

export type BalanceKind = 'pto' | 'sick'

export interface LedgerRow {
  employeeId: string
  type: BalanceKind
  /** The entry type as the platform shows it: accrual, used, adjustment, carry over, payout. */
  entry: string
  hours: number
  periodId?: string | null
}

/** What one ledger row does to the balance. Accruals and carry-overs add, use and payouts take away, adjustments keep their own sign. */
export function signedHours(r: Pick<LedgerRow, 'entry' | 'hours'>): number {
  const e = r.entry.toLowerCase()
  if (e.startsWith('used') || e.startsWith('payout')) return -Math.abs(r.hours)
  return r.hours
}

const round2 = (n: number): number => Math.round(n * 100) / 100

export function ledgerBalance(rows: LedgerRow[], employeeId: string, type: BalanceKind): number {
  return round2(rows.filter((r) => r.employeeId === employeeId && r.type === type).reduce((s, r) => s + signedHours(r), 0))
}

export interface NewLedgerEntry {
  employeeId: string
  employeeName: string
  type: BalanceKind
  entry: 'accrual' | 'used' | 'adjustment'
  /** Entry date: the last day of the pay period. */
  date: string
  hours: number
  periodId: string
  note: string
}

export interface ClosePlan {
  /** Entries to add. Empty when the period was already closed (nothing is posted twice). */
  entries: NewLedgerEntry[]
  alreadyPosted: boolean
}

/** Hours actually worked (not premiums, not paid leave): regular plus overtime plus double time. */
export function workedHours(card: Pick<EmployeeTimecard, 'totals'>): number {
  return round2((card.totals.REG?.hours ?? 0) + (card.totals.OT?.hours ?? 0) + (card.totals.DT?.hours ?? 0))
}

/**
 * What closing a pay period posts to the ledger for each payroll employee: sick and PTO earned (one hour for every
 * `hoursPerHour` hours worked, from Setup), and the sick or PTO hours paid on the timecard as used. Posting twice is
 * refused: when the period's entries already add up to something, `alreadyPosted` is true and nothing is returned.
 */
export function planClose(args: {
  periodId: string
  periodEnd: string
  cards: EmployeeTimecard[]
  employees: Array<{ id: string; name: string }>
  sickEvery: number
  ptoEvery: number
  existing: LedgerRow[]
}): ClosePlan {
  const mine = args.existing.filter((r) => r.periodId === args.periodId)
  const net = new Map<string, number>()
  for (const r of mine) net.set(`${r.employeeId}|${r.type}`, round2((net.get(`${r.employeeId}|${r.type}`) ?? 0) + signedHours(r)))
  if ([...net.values()].some((v) => v !== 0)) return { entries: [], alreadyPosted: true }

  const name = new Map(args.employees.map((e) => [e.id, e.name]))
  const entries: NewLedgerEntry[] = []
  const add = (employeeId: string, type: BalanceKind, entry: NewLedgerEntry['entry'], hours: number, note: string) => {
    if (hours <= 0) return
    entries.push({ employeeId, employeeName: name.get(employeeId) ?? '', type, entry, date: args.periodEnd, hours: round2(hours), periodId: args.periodId, note })
  }
  for (const c of args.cards) {
    if (c.isAgency) continue
    const worked = workedHours(c)
    if (args.sickEvery > 0) add(c.employeeId, 'sick', 'accrual', worked / args.sickEvery, `Earned: 1 hour for every ${args.sickEvery} worked (${worked} h)`)
    if (args.ptoEvery > 0) add(c.employeeId, 'pto', 'accrual', worked / args.ptoEvery, `Earned: 1 hour for every ${args.ptoEvery} worked (${worked} h)`)
    add(c.employeeId, 'sick', 'used', c.totals.SICK?.hours ?? 0, 'Sick time paid on the timecard')
    add(c.employeeId, 'pto', 'used', c.totals.PTO?.hours ?? 0, 'PTO paid on the timecard')
  }
  return { entries, alreadyPosted: false }
}

/** Entries that undo what closing a period posted, so reopening it leaves every balance as it was. */
export function planReopenLedger(args: { periodId: string; periodEnd: string; employees: Array<{ id: string; name: string }>; existing: LedgerRow[] }): NewLedgerEntry[] {
  const name = new Map(args.employees.map((e) => [e.id, e.name]))
  const net = new Map<string, { employeeId: string; type: BalanceKind; hours: number }>()
  for (const r of args.existing.filter((x) => x.periodId === args.periodId)) {
    const k = `${r.employeeId}|${r.type}`
    const cur = net.get(k) ?? { employeeId: r.employeeId, type: r.type, hours: 0 }
    cur.hours = round2(cur.hours + signedHours(r))
    net.set(k, cur)
  }
  return [...net.values()]
    .filter((n) => n.hours !== 0)
    .map((n) => ({ employeeId: n.employeeId, employeeName: name.get(n.employeeId) ?? '', type: n.type, entry: 'adjustment' as const, date: args.periodEnd, hours: -n.hours, periodId: args.periodId, note: 'Reversal: pay period reopened' }))
}
