// Incident reports for the Executive Dashboard, the Incidents page and the Morning Huddle.
//
// Jennifer's rules (2026-12-11):
// - An incident is CLOSED when both the Nurse Signature and the Administrator Signature are signed.
// - A critical incident must be reported to the state within the community's own number of hours (Settings; 24 when blank),
//   counted from the incident's date and time. It is "reported" once "Date & Time Reported (Critical IR)" is filled in.
// - "Open beyond 72 hours" = not closed, and more than 72 hours since the incident.
// The reading of the platform is in incidentData.ts; everything here is pure and tested in tests/incidents.test.ts.

export type Tone = 'high' | 'med' | 'info' | 'ok' | 'done'

export interface IncidentResident {
  name: string
  room: string | null
  /** Where the resident's record opens in this app. */
  href: string
}

export interface Incident {
  id: string
  /** The resident's record (base entry) id. */
  recordId: string
  at: Date | null
  types: string[]
  where: string[]
  description: string
  critical: boolean
  reportedAt: Date | null
  nurseSigned: boolean
  adminSigned: boolean
  resident: IncidentResident | null
}

export const OPEN_LIMIT_HOURS = 72
const HOUR = 3_600_000

/** "01/29/2019 9:53AM" (or a date alone) as a local time; null when it cannot be read. */
export function parseUsDateTime(text: string | null | undefined): Date | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M))?/i.exec(String(text ?? '').trim())
  if (!m) return null
  let h = m[4] ? Number(m[4]) % 12 : 0
  if (m[7] && m[7].toUpperCase() === 'PM') h += 12
  const d = new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]), h, m[5] ? Number(m[5]) : 0, m[6] ? Number(m[6]) : 0)
  return Number.isNaN(d.getTime()) ? null : d
}

export const isFall = (i: Incident): boolean => i.types.some((t) => /^fall\b/i.test(t.trim()))
export const isClosed = (i: Incident): boolean => i.nurseSigned && i.adminSigned

/** Who still has to sign before the incident is closed. */
export function waitingFor(i: Incident): string[] {
  const out: string[] = []
  if (!i.nurseSigned) out.push('nurse')
  if (!i.adminSigned) out.push('administrator')
  return out
}

export const hoursSince = (i: Incident, now: Date): number | null => (i.at ? (now.getTime() - i.at.getTime()) / HOUR : null)

/** Not closed and more than 72 hours old, oldest first. */
export function openTooLong(list: Incident[], now: Date): Incident[] {
  return list
    .filter((i) => !isClosed(i) && (hoursSince(i, now) ?? 0) > OPEN_LIMIT_HOURS)
    .sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0))
}

export const daysOpen = (i: Incident, now: Date): number => Math.max(0, Math.floor((hoursSince(i, now) ?? 0) / 24))

export interface StateReport {
  reported: boolean
  dueAt: Date | null
  overdue: boolean
}

/** Null when the incident is not a critical incident. */
export function stateReport(i: Incident, now: Date, hours: number): StateReport | null {
  if (!i.critical) return null
  const dueAt = i.at ? new Date(i.at.getTime() + hours * HOUR) : null
  if (i.reportedAt) return { reported: true, dueAt, overdue: false }
  return { reported: false, dueAt, overdue: dueAt ? now.getTime() > dueAt.getTime() : false }
}

/** Critical incidents not yet reported to the state, the soonest (or most overdue) first. */
export function stateReportsDue(list: Incident[], now: Date, hours: number): Array<{ incident: Incident; report: StateReport }> {
  return list
    .map((incident) => ({ incident, report: stateReport(incident, now, hours) }))
    .filter((x): x is { incident: Incident; report: StateReport } => !!x.report && !x.report.reported)
    .sort((a, b) => (a.report.dueAt?.getTime() ?? 0) - (b.report.dueAt?.getTime() ?? 0))
}

const isoDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Incidents on or between two days ("YYYY-MM-DD"; a blank end is open). Undated incidents count only when no dates are chosen. */
export function inRange(list: Incident[], from: string, to: string): Incident[] {
  return list.filter((i) => {
    if (!i.at) return !from && !to
    const d = isoDay(i.at)
    return (!from || d >= from) && (!to || d <= to)
  })
}

export const newestFirst = (list: Incident[]): Incident[] => [...list].sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0))

const stamp = (d: Date): string =>
  `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
export const whenText = (i: Incident): string => (i.at ? stamp(i.at) : 'Date not recorded')
export const typeText = (i: Incident): string => (i.types.length > 0 ? i.types.join(', ') : 'Type not recorded')

/** The one line that says where an incident stands, most urgent first. */
export function statusOf(i: Incident, now: Date, hours: number): { text: string; tone: Tone } {
  const r = stateReport(i, now, hours)
  if (r && !r.reported) {
    if (!r.dueAt) return { text: 'State report not filed', tone: 'high' }
    return r.overdue ? { text: `State report overdue since ${stamp(r.dueAt)}`, tone: 'high' } : { text: `State report due ${stamp(r.dueAt)}`, tone: 'med' }
  }
  if (isClosed(i)) return { text: 'Closed', tone: 'done' }
  const who = waitingFor(i).join(' and ')
  const open = (hoursSince(i, now) ?? 0) > OPEN_LIMIT_HOURS
  return { text: open ? `Open ${daysOpen(i, now)} days · needs ${who} signature` : `Needs ${who} signature`, tone: open ? 'high' : 'info' }
}

// ---------- When falls happen ----------

export const HEAT_COLUMNS = ['12–4a', '4–8a', '8–12p', '12–4p', '4–8p', '8–12a']
export const HEAT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export interface Heatmap {
  columns: string[]
  rows: Array<{ day: string; cells: number[] }>
  total: number
  /** Falls with no time of day recorded (left out of the grid). */
  undated: number
  insight: string
}

/** Falls by day of the week and 4-hour block. */
export function fallsHeatmap(falls: Incident[]): Heatmap {
  const grid = HEAT_DAYS.map(() => HEAT_COLUMNS.map(() => 0))
  let undated = 0
  for (const f of falls) {
    if (!f.at) {
      undated++
      continue
    }
    const day = (f.at.getDay() + 6) % 7
    grid[day][Math.floor(f.at.getHours() / 4)]++
  }
  let best = { n: 0, day: 0, col: 0 }
  grid.forEach((row, d) => row.forEach((n, c) => n > best.n && (best = { n, day: d, col: c })))
  const total = falls.length
  const insight =
    total === 0
      ? 'No falls in these dates.'
      : best.n > 1
        ? `Most falls happened on ${HEAT_DAYS[best.day]} between ${HEAT_COLUMNS[best.col]} (${best.n} of ${total}).`
        : `${total} ${total === 1 ? 'fall' : 'falls'}, no day and time stands out.`
  return { columns: HEAT_COLUMNS, rows: HEAT_DAYS.map((day, i) => ({ day, cells: grid[i] })), total, undated, insight }
}

/** Falls per 1,000 resident days; null when there were no resident days. */
export const fallsPer1000 = (falls: number, residentDays: number): number | null => (residentDays > 0 ? Math.round((falls / residentDays) * 10000) / 10 : null)

// ---------- The Incidents page's link filters ----------

export type IncidentView = 'all' | 'falls' | 'open' | 'state'

export const VIEWS: Array<{ key: IncidentView; label: string }> = [
  { key: 'all', label: 'All incidents' },
  { key: 'falls', label: 'Falls' },
  { key: 'open', label: 'Open over 72 hours' },
  { key: 'state', label: 'State report due' },
]

export function viewOf(list: Incident[], view: IncidentView, now: Date, hours: number): Incident[] {
  if (view === 'falls') return newestFirst(list.filter(isFall))
  if (view === 'open') return openTooLong(list, now)
  if (view === 'state') return stateReportsDue(list, now, hours).map((x) => x.incident)
  return newestFirst(list)
}

/** The address of the Incidents page showing one view over some dates. */
export function incidentsHref(view: IncidentView, from = '', to = ''): string {
  const q = new URLSearchParams()
  if (view !== 'all') q.set('view', view)
  if (from) q.set('from', from)
  if (to) q.set('to', to)
  const s = q.toString()
  return `/incidents${s ? `?${s}` : ''}`
}
