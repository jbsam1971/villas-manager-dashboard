// Staffing Calendar — moving a shift to another day or another person (drag and drop, or the Move form).
//
// Pure rules, no platform calls. `planMove` says what the move would do and splits the problems into two kinds:
//   - blockers: the move is refused (the shift already started, double-booking, time off, not qualified, HR says no);
//   - warnings: the move is allowed but the scheduler must confirm it (little rest, outside their availability, over their
//     weekly limit, new overtime, cost change).
// The same rules that rank people for an open shift (candidates.ts) are used, so a drop and the Fill panel never disagree.

import { dayOfWeek, round2, weekStartOf, weekTotals } from './calc.ts'
import { isEligibleForShift } from './candidates.ts'
import type { CandidateContext } from './candidates.ts'
import { DEFAULT_SETTINGS } from './types.ts'
import type { Employee, Shift } from './types.ts'

export interface MoveContext extends CandidateContext {
  employees: Employee[]
  /** 'YYYY-MM-DD' */
  today: string
  /** Minutes after midnight, local time. */
  nowMin: number
}

export interface MoveRequest {
  shift: Shift
  /** The person who should work it after the move (the same person for a plain change of day); null drops it on the Open shifts row. */
  toEmployeeId: string | null
  toDate: string
}

export type MoveKind = 'same' | 'change_day' | 'change_person' | 'change_both' | 'assign_open' | 'release'

export interface MovePlan {
  kind: MoveKind
  /** Nothing to do (dropped back where it came from). */
  noop: boolean
  blockers: string[]
  warnings: string[]
  /** What the saved shift will look like. */
  moved: Shift
  /** Pay change from the move, in dollars and overtime hours, across every pay week it touches. */
  costDelta: number
  overtimeDelta: number
  /** Short plain sentence for the confirm box and the notice afterwards. */
  summary: string
}

const SOFT_REASON = [/^Less than \d+ hours of rest/, /^Not available for /, /^Over their \d+-hour weekly limit/, /^Called off this shift/]

/** "Already has..." -> "already has...", but leave an acronym ("CPR expired") alone. */
const lowerFirst = (s: string): string => s.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase())

const isSoft = (reason: string): boolean => SOFT_REASON.some((re) => re.test(reason))

/** True when the move can be saved (no blockers) and nothing needs the scheduler's OK. */
export const needsConfirm = (p: MovePlan): boolean => p.warnings.length > 0

const clockLabel = (min: number): string => {
  const h24 = Math.floor(min / 60) % 24
  const m = min % 60
  const h = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h}${m ? `:${String(m).padStart(2, '0')}` : ''}${h24 >= 12 ? 'p' : 'a'}`
}

const dayLabel = (date: string): string => new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })

const dollars = (n: number): string => `$${Math.abs(round2(n)).toFixed(2)}`

/** Adds or removes the Weekend tag so the pay follows the day the shift lands on. Other tags are left alone. */
export function differentialsForDate(types: string[], date: string): string[] {
  const weekend = dayOfWeek(date) === 0 || dayOfWeek(date) === 6
  const has = types.some((t) => t.toLowerCase() === 'weekend')
  if (weekend && !has) return [...types, 'Weekend']
  if (!weekend && has) return types.filter((t) => t.toLowerCase() !== 'weekend')
  return types
}

/** When does this shift start, as minutes since 1970 (clock times treated as UTC, the same scale the rest of the schedule uses)? */
function startMinute(date: string, startMin: number): number {
  const [y, m, d] = date.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / 60_000) + startMin
}

export function planMove(req: MoveRequest, ctx: MoveContext): MovePlan {
  const { shift } = req
  const settings = ctx.settings ?? DEFAULT_SETTINGS
  const isOpen = shift.employeeId === null
  const sameDate = req.toDate === shift.date
  const samePerson = req.toEmployeeId === shift.employeeId
  const toOpen = req.toEmployeeId === null
  // Open -> open is only a change of day; scheduled -> open releases the shift; open -> person assigns it.
  const kind: MoveKind = isOpen && toOpen ? (sameDate ? 'same' : 'change_day') : isOpen ? 'assign_open' : toOpen ? 'release' : sameDate && samePerson ? 'same' : samePerson ? 'change_day' : sameDate ? 'change_person' : 'change_both'

  const to = req.toEmployeeId ? ctx.employees.find((e) => e.id === req.toEmployeeId) ?? null : null
  const from = ctx.employees.find((e) => e.id === shift.employeeId) ?? null
  const moved: Shift = {
    ...shift,
    date: req.toDate,
    employeeId: req.toEmployeeId,
    status: toOpen ? (isOpen ? shift.status : 'open') : isOpen ? 'filled' : shift.status,
    differentialTypes: differentialsForDate(shift.differentialTypes, req.toDate),
    isSameDay: (isOpen || toOpen) && !sameDate ? req.toDate === ctx.today : shift.isSameDay,
  }
  const plan: MovePlan = { kind, noop: kind === 'same', blockers: [], warnings: [], moved, costDelta: 0, overtimeDelta: 0, summary: '' }
  if (plan.noop) return plan

  // ---- blockers that do not depend on the person
  if (!['scheduled', 'filled', 'open', 'offered'].includes(shift.status)) plan.blockers.push('Only scheduled or open shifts can be moved.')
  const nowAbs = startMinute(ctx.today, ctx.nowMin)
  if (startMinute(shift.date, shift.startMin) <= nowAbs) plan.blockers.push('This shift has already started or passed. Hours that were worked come from the timecards, so they cannot be moved here.')
  if (req.toDate < ctx.today || startMinute(req.toDate, shift.startMin) <= nowAbs) plan.blockers.push('A shift cannot be moved to a time that has already started or passed.')
  if (!to && !toOpen) plan.blockers.push('That person was not found.')
  if (kind === 'release') plan.warnings.push(`${from?.name ?? 'The person'} will no longer be scheduled for it, and the shift becomes open until someone takes it.`)

  // ---- the person-level rules (the same ones the Fill panel uses)
  if (to) {
    const check = isEligibleForShift(to, moved, ctx)
    for (const reason of check.reasons) {
      if (isSoft(reason)) plan.warnings.push(`${to.name}: ${lowerFirst(reason)}.`)
      else plan.blockers.push(`${to.name}: ${lowerFirst(reason)}.`)
    }
    // Time off is also kept as a "PTO" shift on the schedule (not only as an approved request), so look there too.
    const ptoThatDay = ctx.shifts.some((s) => s.id !== shift.id && s.employeeId === to.id && s.status === 'pto' && s.date === req.toDate)
    if (ptoThatDay && !plan.blockers.some((b) => /time off/.test(b))) plan.blockers.push(`${to.name}: is on time off that day.`)
  }

  // ---- money and overtime, across every pay week the move touches
  const weeks = [...new Set([weekStartOf(shift.date, settings.weekStartsOn), weekStartOf(req.toDate, settings.weekStartsOn)])]
  const after = ctx.shifts.map((s) => (s.id === shift.id ? moved : s))
  let before$ = 0
  let after$ = 0
  let beforeOt = 0
  let afterOt = 0
  for (const w of weeks) {
    const b = weekTotals(ctx.shifts, ctx.employees, ctx.differentials, w, settings)
    const a = weekTotals(after, ctx.employees, ctx.differentials, w, settings)
    before$ += b.laborDollars
    after$ += a.laborDollars
    beforeOt += b.overtimeHours
    afterOt += a.overtimeHours
  }
  plan.costDelta = round2(after$ - before$)
  plan.overtimeDelta = round2(afterOt - beforeOt)
  if (plan.overtimeDelta > 0.004) plan.warnings.push(`This adds ${plan.overtimeDelta} hours of overtime${plan.costDelta > 0 ? ` (${dollars(plan.costDelta)} more in total)` : ''}.`)
  else if (plan.costDelta > 0.004 && to?.employmentType === 'agency') plan.warnings.push(`${to.name} is agency staff: this costs ${dollars(plan.costDelta)} more.`)

  const what = `${clockLabel(shift.startMin)}–${clockLabel(shift.endMin)} ${shift.positionId} shift`
  const parts: string[] = []
  if (kind === 'release') parts.push(`Release ${from?.name ?? 'the'}${from ? "'s" : ''} ${what} on ${dayLabel(shift.date)} to open${sameDate ? '' : `, on ${dayLabel(req.toDate)}`}`)
  else if (kind === 'change_day' && isOpen) parts.push(`Move the open ${what} from ${dayLabel(shift.date)} to ${dayLabel(req.toDate)}`)
  else if (kind === 'assign_open') parts.push(`Give the open ${what} on ${dayLabel(shift.date)} to ${to?.name ?? 'this person'}${sameDate ? '' : `, moved to ${dayLabel(req.toDate)}`}`)
  else {
    parts.push(`Move ${from?.name ?? 'the'}${from ? "'s" : ''} ${what}`)
    if (!sameDate) parts.push(`from ${dayLabel(shift.date)} to ${dayLabel(req.toDate)}`)
    if (!samePerson) parts.push(`to ${to?.name ?? 'this person'}`)
  }
  plan.summary = `${parts.join(' ')}.`
  if (shift.date !== req.toDate && plan.moved.differentialTypes.join() !== shift.differentialTypes.join()) {
    plan.summary += ` The Weekend pay tag is ${plan.moved.differentialTypes.some((t) => t.toLowerCase() === 'weekend') ? 'added' : 'removed'} to match the new day.`
  }
  return plan
}
