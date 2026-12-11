// The Executive Dashboard's KPI tiles and the 12-week occupancy chart, from real data, compared with the community's goals
// (Settings → Dashboard goals; a blank goal shows no target).
//
// How the history is worked out (the platform keeps no day-by-day record of who lived here):
// - TODAY's census and occupied units are real: the people in rooms and the rooms with someone in them (rooms taken out of
//   the count are left out), the same numbers as the dashboard header.
// - Earlier days step back from today through the Admissions and Discharge/Transfer entries: a move-in (Admission or
//   Re-Admission after a move-out) adds one, a Move Out/Discharge or Deceased takes one away. A hospital stay or temporary
//   leave does not change census. Occupied units are stepped the same way (one person = one unit), never above the units
//   counted today or below zero.
// - Resident days = the census of each day added up; falls per 1,000 resident days = falls ÷ resident days × 1,000.
// Everything here is pure and tested in tests/kpis.test.ts.

import type { AdmissionEntry, MoveEntry } from './transfers.ts'
import { endsStay } from './transfers.ts'
import type { CommunitySettings } from './communitySettings.ts'

export interface CensusFlip {
  /** "YYYY-MM-DD" */
  day: string
  delta: 1 | -1
}

export const isoOf = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return isoOf(new Date(y, m - 1, d + n))
}

/** The days someone moved in or out for good, from each resident's entries in order. */
export function censusFlips(moves: MoveEntry[], admissions: AdmissionEntry[]): CensusFlip[] {
  type Ev = { at: Date; kind: 'in' | 'out' }
  const byRecord = new Map<string, Ev[]>()
  const add = (recordId: string, ev: Ev) => byRecord.set(recordId, [...(byRecord.get(recordId) ?? []), ev])
  for (const a of admissions) if (a.at && /admission/i.test(a.type)) add(a.recordId, { at: a.at, kind: 'in' })
  for (const m of moves) if (m.at && endsStay(m)) add(m.recordId, { at: m.at, kind: 'out' })
  const out: CensusFlip[] = []
  for (const evs of byRecord.values()) {
    evs.sort((a, b) => a.at.getTime() - b.at.getTime())
    let here = false
    for (const e of evs) {
      if (e.kind === 'in' && !here) out.push({ day: isoOf(e.at), delta: 1 })
      if (e.kind === 'out' && here) out.push({ day: isoOf(e.at), delta: -1 })
      here = e.kind === 'in'
    }
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
}

/** The count at the end of `day`, stepping back from today's real count. */
export function countOn(nowCount: number, flips: CensusFlip[], day: string, today: string, max = Infinity): number {
  let n = nowCount
  for (const f of flips) if (f.day > day && f.day <= today) n -= f.delta
  return Math.max(0, Math.min(max, n))
}

export interface Week {
  /** First and last day, "YYYY-MM-DD". */
  start: string
  end: string
  label: string
}

const shortLabel = (iso: string): string => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** The last `n` seven-day weeks, the newest ending today, oldest first, each labeled by its first day. */
export function lastWeeks(today: string, n = 12): Week[] {
  return Array.from({ length: n }, (_, i) => {
    const end = addDays(today, -7 * (n - 1 - i))
    const start = addDays(end, -6)
    return { start, end, label: shortLabel(start) }
  })
}

export function residentDays(nowCensus: number, flips: CensusFlip[], start: string, end: string, today: string): number {
  let total = 0
  for (let d = start; d <= end; d = addDays(d, 1)) total += countOn(nowCensus, flips, d, today)
  return total
}

export const per1000 = (falls: number, days: number): number | null => (days > 0 ? Math.round((falls / days) * 10000) / 10 : null)
const round1 = (n: number) => Math.round(n * 10) / 10
const pct = (part: number, whole: number): number | null => (whole > 0 ? round1((part / whole) * 100) : null)

export interface OccupancyWeek {
  label: string
  percent: number
  moveIns: number
  moveOuts: number
}

export function occupancyWeeks(input: { today: string; totalUnits: number; occupiedUnits: number; flips: CensusFlip[] }): OccupancyWeek[] {
  return lastWeeks(input.today).map((w) => {
    const units = countOn(input.occupiedUnits, input.flips, w.end, input.today, input.totalUnits)
    const inWeek = input.flips.filter((f) => f.day >= w.start && f.day <= w.end)
    return {
      label: w.label,
      percent: pct(units, input.totalUnits) ?? 0,
      moveIns: inWeek.filter((f) => f.delta === 1).length,
      moveOuts: inWeek.filter((f) => f.delta === -1).length,
    }
  })
}

export interface KpiTile {
  label: string
  value: string
  unit: string
  delta: string
  /** true good, false bad, null neither (no comparison). */
  deltaGood: boolean | null
  target: string
  /** Oldest first, for the small trend line. */
  data: number[]
  /** What the trend line covers, for screen readers. */
  dataLabel: string
  href: string
}

export interface LaborPeriod {
  label: string
  overtimePct: number
  careHoursPerResidentDay: number | null
}

export interface KpiInput {
  today: string
  totalUnits: number
  occupiedUnits: number
  census: number
  flips: CensusFlip[]
  /** Days ("YYYY-MM-DD") of every fall on file. */
  fallDays: string[]
  /** Doses and on-time doses per day, for at least the last 14 days; null while unknown. */
  medDaily: Map<string, { doses: number; onTime: number }> | null
  /** Pay periods oldest first, the current (partial) one last; null while unknown. */
  labor: LaborPeriod[] | null
  goals: CommunitySettings
}

const arrow = (d: number) => (d > 0 ? '▲' : d < 0 ? '▼' : '■')
const signed = (d: number, digits = 1) => `${arrow(d)} ${Math.abs(d).toFixed(digits)}`
const fmt = (n: number | null, digits = 1) => (n === null ? '—' : n.toFixed(digits))

export function buildKpiTiles(x: KpiInput): KpiTile[] {
  const g = x.goals
  const weeks = lastWeeks(x.today)
  const tiles: KpiTile[] = []

  // Occupancy
  const occ = occupancyWeeks(x)
  const occNow = pct(x.occupiedUnits, x.totalUnits)
  const occThen = occ[occ.length - 5]?.percent ?? null
  const occDelta = occNow !== null && occThen !== null ? round1(occNow - occThen) : null
  tiles.push({
    label: 'Occupancy',
    value: fmt(occNow),
    unit: '%',
    delta: occDelta === null ? '' : `${signed(occDelta)} pts vs 4 weeks ago`,
    deltaGood: occDelta === null || occDelta === 0 ? null : occDelta > 0,
    target: g.occupancyBudget === null ? 'No budget set' : `Budget ${g.occupancyBudget.toFixed(1)}%`,
    data: occ.map((w) => w.percent),
    dataLabel: 'over the last 12 weeks',
    href: '/reports/community/occupancy-revenue',
  })

  // Census
  const since = addDays(x.today, -29)
  const recent = x.flips.filter((f) => f.day >= since && f.day <= x.today)
  const ins = recent.filter((f) => f.delta === 1).length
  const outs = recent.length - ins
  tiles.push({
    label: 'Census',
    value: String(x.census),
    unit: `residents · ${x.occupiedUnits} of ${x.totalUnits} units`,
    delta: `+${ins} in / −${outs} out, 30 days`,
    deltaGood: ins === outs ? null : ins > outs,
    target: `Net ${ins - outs >= 0 ? '+' : '−'}${Math.abs(ins - outs)}`,
    data: weeks.map((w) => countOn(x.census, x.flips, w.end, x.today)),
    dataLabel: 'over the last 12 weeks',
    href: '/reports/community/census',
  })

  // Med pass on time (last 7 days vs the 7 before)
  const days7 = Array.from({ length: 7 }, (_, i) => addDays(x.today, i - 7)) // yesterday and the 6 days before it
  const sum = (days: string[]) => days.reduce((t, d) => ({ doses: t.doses + (x.medDaily?.get(d)?.doses ?? 0), onTime: t.onTime + (x.medDaily?.get(d)?.onTime ?? 0) }), { doses: 0, onTime: 0 })
  const lastWeek = sum(days7)
  const weekBefore = sum(days7.map((d) => addDays(d, -7)))
  const medNow = pct(lastWeek.onTime, lastWeek.doses)
  const medThen = pct(weekBefore.onTime, weekBefore.doses)
  const medDelta = medNow !== null && medThen !== null ? round1(medNow - medThen) : null
  tiles.push({
    label: 'Med pass on time',
    value: x.medDaily === null ? '…' : fmt(medNow),
    unit: medNow === null ? '' : '%',
    delta: x.medDaily === null ? 'Loading…' : medNow === null ? 'No doses charted in the last 7 days' : medDelta === null ? `${lastWeek.doses} doses, last 7 days` : `${signed(medDelta)} pts vs the week before`,
    deltaGood: medDelta === null || medDelta === 0 ? null : medDelta > 0,
    target: g.medPassGoal === null ? 'No goal set' : `Goal ${g.medPassGoal}%`,
    data: days7.map((d) => pct(x.medDaily?.get(d)?.onTime ?? 0, x.medDaily?.get(d)?.doses ?? 0) ?? 0),
    dataLabel: 'over the last 7 days',
    href: '/reports/medication/completion',
  })

  // Falls per 1,000 resident days (last 30 days vs the 30 before)
  const fallsIn = (start: string, end: string) => x.fallDays.filter((d) => d >= start && d <= end).length
  const rate = (start: string, end: string) => per1000(fallsIn(start, end), residentDays(x.census, x.flips, start, end, x.today))
  const fallsNow = rate(since, x.today)
  const fallsThen = rate(addDays(since, -30), addDays(since, -1))
  const fallsDelta = fallsNow !== null && fallsThen !== null ? round1(fallsNow - fallsThen) : null
  tiles.push({
    label: 'Falls per 1,000 resident days',
    value: fmt(fallsNow),
    unit: '',
    delta: fallsDelta === null ? `${fallsIn(since, x.today)} falls, last 30 days` : `${signed(fallsDelta)} vs the 30 days before`,
    deltaGood: fallsDelta === null || fallsDelta === 0 ? null : fallsDelta < 0,
    target: g.fallsGoal === null ? 'No goal set' : `Goal under ${g.fallsGoal}`,
    data: weeks.map((w) => rate(w.start, w.end) ?? 0),
    dataLabel: 'week by week, last 12 weeks',
    href: `/incidents?view=falls&from=${since}&to=${x.today}`,
  })

  // Care hours and overtime, by pay period (the current one so far, like the labor panel)
  const periods = x.labor ?? []
  const cur = periods[periods.length - 1] ?? null
  const prev = periods[periods.length - 2] ?? null
  const care = cur?.careHoursPerResidentDay ?? null
  const careDelta = care !== null && g.careHoursBudget !== null ? Math.round((care - g.careHoursBudget) * 100) / 100 : null
  tiles.push({
    label: 'Care hours per resident day',
    value: x.labor === null ? '…' : fmt(care, 2),
    unit: care === null ? '' : 'hrs',
    delta: x.labor === null ? 'Loading…' : careDelta === null ? (cur ? `Pay period ${cur.label}` : 'No timecards yet') : careDelta === 0 ? 'On budget' : `${Math.abs(careDelta).toFixed(2)} ${careDelta > 0 ? 'over' : 'under'} budget`,
    deltaGood: careDelta === null || careDelta === 0 ? null : careDelta > 0,
    target: g.careHoursBudget === null ? 'No budget set' : `Budget ${g.careHoursBudget}`,
    data: periods.map((p) => p.careHoursPerResidentDay ?? 0),
    dataLabel: 'by pay period',
    href: '/timecards',
  })
  const ot = cur?.overtimePct ?? null
  const otDelta = ot !== null && prev ? round1(ot - prev.overtimePct) : null
  tiles.push({
    label: 'Overtime',
    value: x.labor === null ? '…' : fmt(ot),
    unit: ot === null ? '' : '% of hours',
    delta: x.labor === null ? 'Loading…' : otDelta === null ? (cur ? `Pay period ${cur.label}` : 'No timecards yet') : `${signed(otDelta)} pts vs last pay period`,
    deltaGood: otDelta === null || otDelta === 0 ? null : otDelta < 0,
    target: g.overtimeGoal === null ? 'No goal set' : `Goal under ${g.overtimeGoal}%`,
    data: periods.map((p) => p.overtimePct),
    dataLabel: 'by pay period',
    href: '/reports/staff/hours-overtime',
  })
  return tiles
}

/** Whether a tile meets its goal now: true, false, or null when there is no goal or no number. */
export function meetsGoal(label: string, value: string, goals: CommunitySettings): boolean | null {
  const n = Number(value)
  if (!Number.isFinite(n) || value === '') return null
  switch (label) {
    case 'Occupancy':
      return goals.occupancyBudget === null ? null : n >= goals.occupancyBudget
    case 'Med pass on time':
      return goals.medPassGoal === null ? null : n >= goals.medPassGoal
    case 'Falls per 1,000 resident days':
      return goals.fallsGoal === null ? null : n < goals.fallsGoal
    case 'Care hours per resident day':
      return goals.careHoursBudget === null ? null : n >= goals.careHoursBudget
    case 'Overtime':
      return goals.overtimeGoal === null ? null : n < goals.overtimeGoal
    default:
      return null
  }
}
