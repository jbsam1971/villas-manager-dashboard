// Staff Reports: Timecard, Staff Certification, Hours & Overtime by Week, Time Exceptions, Staff Roster.
//
// Each report has a pure builder (data in, table out, tested in tests/reports.test.ts) and a definition that reads the live data.

import { fetchEmployees, fetchStaffCredentials, formatDate, tenure, CREDENTIAL_STATUS_LABEL } from '../staff.ts'
import type { CredentialStatus, Employee, StaffCredentials } from '../staff.ts'
import { computePeriod, fetchTimekeepingData, nowMinutes } from '../timekeeping/data.ts'
import type { PeriodRow, SavedTimecard, TimekeepingData } from '../timekeeping/data.ts'
import type { EmployeeTimecard, ExceptionType, ResolutionKind } from '../timekeeping/types.ts'
import { dateText, periodLabel } from './format.ts'
import type { FilterOption, GroupDef, ReportResult, ReportRow } from './types.ts'

const money = (n: number): number => Math.round(n * 100) / 100
const hours = (n: number): number => Math.round(n * 100) / 100

// ---------------------------------------------------------------- shared: pay periods

function periodOptions(tk: TimekeepingData): FilterOption[] {
  return [...tk.periods].reverse().map((p) => ({ value: p.id, label: `${periodLabel(p.start, p.end)} · ${p.status}` }))
}

/** The period that contains today, else the latest one that has started, else the first. */
export function defaultPeriod(periods: PeriodRow[], today: string): string {
  const inside = periods.find((p) => p.start <= today && today <= p.end)
  if (inside) return inside.id
  const started = [...periods].filter((p) => p.start <= today).sort((a, b) => b.start.localeCompare(a.start))[0]
  return (started ?? periods[0])?.id ?? ''
}

const today = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

let cachedTk: { at: number; tk: Promise<TimekeepingData> } | null = null
/** One read of the time data is shared by the staff reports for a minute (switching reports should not re-read everything). */
function timekeeping(): Promise<TimekeepingData> {
  if (!cachedTk || Date.now() - cachedTk.at > 60_000) cachedTk = { at: Date.now(), tk: fetchTimekeepingData() }
  const mine = cachedTk
  mine.tk.catch(() => {
    if (cachedTk === mine) cachedTk = null
  })
  return mine.tk
}

const STAGE_LABEL: Record<SavedTimecard['status'], string> = {
  open: 'Not signed yet',
  employee_confirmed: 'Confirmed by employee',
  supervisor_approved: 'Supervisor approved',
  director_approved: 'Approved',
  exported: 'Sent to payroll',
}

// ---------------------------------------------------------------- Timecard Report

export interface TimecardReportInput {
  cards: EmployeeTimecard[]
  employees: Array<{ id: string; name: string; position: string }>
  saved: Array<Pick<SavedTimecard, 'employeeId' | 'status'>>
  /** 'all' | 'overtime' | 'exceptions' | 'unapproved' */
  show: string
}

export function buildTimecardReport(input: TimecardReportInput): ReportResult {
  const byId = new Map(input.employees.map((e) => [e.id, e]))
  const stageOf = (id: string) => input.saved.find((s) => s.employeeId === id)?.status ?? 'open'
  const rows: ReportRow[] = []
  let worked = 0
  let overtime = 0
  let leave = 0
  let paid = 0
  let gross = 0
  let openEx = 0
  let notApproved = 0
  let agencyHours = 0
  let agencyDollars = 0

  for (const c of input.cards) {
    const e = byId.get(c.employeeId)
    if (!e) continue
    if (c.isAgency) {
      const h = hours(c.agencyLines.reduce((s, l) => s + l.hours, 0))
      const d = money(c.agencyLines.reduce((s, l) => s + l.amount, 0))
      agencyHours += h
      agencyDollars += d
      if (input.show === 'all') rows.push({ cells: [e.name, e.position, h, 0, 0, h, d, 0, 'Agency (invoiced)'], tone: 'info' })
      continue
    }
    const w = hours(c.lines.filter((l) => l.kind === 'worked').reduce((s, l) => s + l.paidHours, 0))
    const ot = hours((c.totals.OT?.hours ?? 0) + (c.totals.DT?.hours ?? 0))
    const lv = hours((c.totals.SICK?.hours ?? 0) + (c.totals.PTO?.hours ?? 0) + (c.totals.HOL?.hours ?? 0))
    const stage = stageOf(c.employeeId)
    const approved = stage === 'director_approved' || stage === 'exported'
    if (input.show === 'overtime' && ot <= 0) continue
    if (input.show === 'exceptions' && c.blocking <= 0) continue
    if (input.show === 'unapproved' && approved) continue
    worked += w
    overtime += ot
    leave += lv
    paid += w + lv
    gross += c.grossPay
    openEx += c.blocking
    if (!approved) notApproved++
    rows.push({
      cells: [e.name, e.position, hours(w - ot), ot, lv, hours(w + lv), money(c.grossPay), c.blocking, STAGE_LABEL[stage]],
      tone: c.blocking > 0 ? 'high' : ot > 0 ? 'warn' : undefined,
    })
  }
  rows.sort((a, b) => String(a.cells[0]).localeCompare(String(b.cells[0])))

  return {
    columns: [
      { key: 'employee', label: 'Employee' },
      { key: 'position', label: 'Position' },
      { key: 'regular', label: 'Regular hours', align: 'right', format: 'hours' },
      { key: 'ot', label: 'Overtime hours', align: 'right', format: 'hours' },
      { key: 'leave', label: 'Sick / PTO / holiday', align: 'right', format: 'hours' },
      { key: 'paid', label: 'Total paid hours', align: 'right', format: 'hours' },
      { key: 'gross', label: 'Gross pay', align: 'right', format: 'money' },
      { key: 'open', label: 'Open exceptions', align: 'right', format: 'number' },
      { key: 'stage', label: 'Approval' },
    ],
    rows,
    totals: ['Total', null, hours(worked - overtime), hours(overtime), hours(leave), hours(paid), money(gross), openEx, null],
    summaries: [
      { label: 'Paid hours', value: hours(paid).toLocaleString('en-US'), sub: `${hours(worked)} h worked, ${hours(leave)} h sick, PTO or holiday` },
      { label: 'Overtime', value: `${hours(overtime)} h`, sub: worked > 0 ? `${Math.round((overtime / worked) * 1000) / 10}% of worked hours` : undefined, tone: overtime > 0 ? 'warn' : 'ok' },
      { label: 'Gross pay', value: `$${money(gross).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, sub: agencyHours > 0 ? `plus $${money(agencyDollars).toLocaleString('en-US')} agency (${agencyHours} h)` : undefined },
      { label: 'Not yet approved', value: String(notApproved), sub: 'timecards without director sign-off', tone: notApproved > 0 ? 'warn' : 'ok' },
      { label: 'Open exceptions', value: String(openEx), sub: 'each one blocks approval', tone: openEx > 0 ? 'high' : 'ok' },
    ],
    notes: ['Hours and pay are calculated from the saved punches with the community’s pay rules, the same numbers as the Timecards screen. Agency workers are shown for hours; they are invoiced, not paid through payroll.'],
  }
}

// ---------------------------------------------------------------- Staff Certification Report

export interface CertificationFilters {
  /** 'all' | 'attention' | 'expired' | 'missing' */
  show: string
  position: string
}

const STATUS_TONE: Record<CredentialStatus, ReportRow['tone']> = { expired: 'high', expiring_7: 'high', expiring_30: 'warn', expiring_60: 'warn', current: undefined, missing: 'high' }

export function buildCertificationReport(staff: StaffCredentials[], f: CertificationFilters): ReportResult {
  const rows: Array<ReportRow & { sortKey: number }> = []
  let current = 0
  let soon = 0
  let expired = 0
  let missing = 0
  for (const s of staff) {
    if (s.employee.status === 'Terminated') continue
    if (f.position && s.employee.position !== f.position) continue
    const position = s.employee.position ?? '—'
    for (const c of s.held) {
      if (c.status === 'expired') expired++
      else if (c.status === 'current') current++
      else soon++
      const show = f.show === 'all' || (f.show === 'attention' && c.status !== 'current') || (f.show === 'expired' && c.status === 'expired')
      if (!show) continue
      rows.push({
        cells: [s.employee.fullName, position, c.name, c.issued ? dateText(c.issued) : '—', c.expires ? dateText(c.expires) : 'No expiry', c.daysLeft, CREDENTIAL_STATUS_LABEL[c.status]],
        href: `/staff/${encodeURIComponent(s.employee.recordId)}`,
        tone: STATUS_TONE[c.status],
        sortKey: c.daysLeft ?? 99999,
      })
    }
    for (const name of s.missing) {
      missing++
      if (f.show === 'all' || f.show === 'attention' || f.show === 'missing') {
        rows.push({ cells: [s.employee.fullName, position, `${name} (required)`, '—', '—', null, 'Not on file'], href: `/staff/${encodeURIComponent(s.employee.recordId)}`, tone: 'high', sortKey: -99999 })
      }
    }
  }
  const shown = f.show === 'missing' ? rows.filter((r) => r.sortKey === -99999) : rows
  shown.sort((a, b) => a.sortKey - b.sortKey || String(a.cells[0]).localeCompare(String(b.cells[0])))
  return {
    columns: [
      { key: 'employee', label: 'Employee' },
      { key: 'position', label: 'Position' },
      { key: 'credential', label: 'Credential' },
      { key: 'issued', label: 'Issued' },
      { key: 'expires', label: 'Expires' },
      { key: 'days', label: 'Days left', align: 'right', format: 'number' },
      { key: 'status', label: 'Status' },
    ],
    rows: shown.map(({ cells, href, tone }) => ({ cells, href, tone })),
    summaries: [
      { label: 'Current', value: String(current), tone: 'ok' },
      { label: 'Expiring within 60 days', value: String(soon), tone: soon > 0 ? 'warn' : 'ok' },
      { label: 'Expired', value: String(expired), tone: expired > 0 ? 'high' : 'ok' },
      { label: 'Required but not on file', value: String(missing), tone: missing > 0 ? 'high' : 'ok' },
    ],
    notes: ['Lists active staff. Soonest to expire first, with missing required certifications at the top. Required certifications come from Setup: Certifications for each position. Click a name to open the staff record.'],
  }
}

// ---------------------------------------------------------------- Hours & Overtime by Week

export function buildHoursByWeekReport(cards: EmployeeTimecard[], employees: Array<{ id: string; name: string; position: string }>, threshold: number): ReportResult {
  const byId = new Map(employees.map((e) => [e.id, e]))
  const weeks = [...new Set(cards.flatMap((c) => Object.keys(c.weeklyHours)))].sort()
  const rows: ReportRow[] = []
  for (const c of cards) {
    const e = byId.get(c.employeeId)
    if (!e || c.isAgency) continue
    const weekly = weeks.map((w) => hours(c.weeklyHours[w] ?? 0))
    const total = hours(weekly.reduce((s, h) => s + h, 0))
    const ot = hours((c.totals.OT?.hours ?? 0) + (c.totals.DT?.hours ?? 0))
    const peak = Math.max(0, ...weekly)
    rows.push({ cells: [e.name, e.position, ...weekly, total, ot], tone: ot > 0 ? 'warn' : peak >= threshold - 4 && peak > 0 ? 'info' : undefined })
  }
  rows.sort((a, b) => Number(b.cells[b.cells.length - 1]) - Number(a.cells[a.cells.length - 1]) || String(a.cells[0]).localeCompare(String(b.cells[0])))
  const totalWorked = hours(rows.reduce((s, r) => s + Number(r.cells[r.cells.length - 2]), 0))
  const totalOt = hours(rows.reduce((s, r) => s + Number(r.cells[r.cells.length - 1]), 0))
  return {
    columns: [
      { key: 'employee', label: 'Employee' },
      { key: 'position', label: 'Position' },
      ...weeks.map((w) => ({ key: `w${w}`, label: `Week of ${dateText(w)}`, align: 'right' as const, format: 'hours' as const })),
      { key: 'total', label: 'Worked', align: 'right', format: 'hours' },
      { key: 'ot', label: 'Overtime', align: 'right', format: 'hours' },
    ],
    rows,
    totals: ['Total', null, ...weeks.map((w) => hours(rows.reduce((s, r) => s + Number(r.cells[2 + weeks.indexOf(w)]), 0))), totalWorked, totalOt],
    summaries: [
      { label: 'Worked hours', value: totalWorked.toLocaleString('en-US') },
      { label: 'Overtime hours', value: String(totalOt), tone: totalOt > 0 ? 'warn' : 'ok' },
      { label: 'Staff with overtime', value: String(rows.filter((r) => Number(r.cells[r.cells.length - 1]) > 0).length), tone: 'warn' },
      { label: 'Near the limit', value: String(rows.filter((r) => r.tone === 'info').length), sub: `within 4 h of ${threshold} h a week`, tone: 'info' },
    ],
    notes: [`Overtime starts after ${threshold} hours in a pay week. Amber rows have overtime in this period; blue rows are close to the limit in some week, a chance to adjust the schedule before it costs overtime.`],
  }
}

// ---------------------------------------------------------------- Time Exceptions Report

export const EXCEPTION_LABEL: Record<ExceptionType, string> = {
  missed_in: 'Missed clock-in',
  missed_out: 'Missed clock-out',
  no_show: 'No-show',
  late: 'Late arrival',
  early_in: 'Clocked in early',
  stayed_late: 'Stayed late',
  unscheduled: 'Worked unscheduled',
  short_break: 'Short break',
  off_geofence: 'Punched off location',
  invalid_time: 'Invalid time',
  call_off: 'Call-off',
}

export const RESOLUTION_LABEL: Record<ResolutionKind, string> = {
  excused: 'Excused',
  adjusted: 'Punch adjusted',
  extra_time_approved: 'Extra time approved',
  unscheduled_approved: 'Unscheduled shift approved',
  attested: 'Employee attested',
  sick: 'Paid as sick time',
  unpaid: 'Unpaid',
  absent: 'Absent',
}

export function buildExceptionsReport(cards: EmployeeTimecard[], employees: Array<{ id: string; name: string; position: string }>, f: { status: string; type: string }): ReportResult {
  const byId = new Map(employees.map((e) => [e.id, e]))
  const rows: ReportRow[] = []
  const counts: Record<string, number> = {}
  let open = 0
  let resolved = 0
  for (const c of cards) {
    const e = byId.get(c.employeeId)
    if (!e) continue
    for (const x of c.exceptions) {
      if (f.type && x.type !== f.type) continue
      if (x.status === 'open') open++
      else resolved++
      counts[x.type] = (counts[x.type] ?? 0) + 1
      if (f.status === 'open' && x.status !== 'open') continue
      if (f.status === 'resolved' && x.status !== 'resolved') continue
      rows.push({ cells: [x.date, e.name, e.position, EXCEPTION_LABEL[x.type] ?? x.type, x.details, x.status === 'open' ? 'Open' : x.resolution ? `Resolved: ${RESOLUTION_LABEL[x.resolution]}` : 'Resolved'], tone: x.status === 'open' ? 'high' : undefined })
    }
  }
  rows.sort((a, b) => String(a.cells[0]).localeCompare(String(b.cells[0])) || String(a.cells[1]).localeCompare(String(b.cells[1])))
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
  return {
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'employee', label: 'Employee' },
      { key: 'position', label: 'Position' },
      { key: 'type', label: 'Exception' },
      { key: 'details', label: 'What happened' },
      { key: 'status', label: 'Status' },
    ],
    rows: rows.map((r) => ({ ...r, cells: [dateText(String(r.cells[0])), ...r.cells.slice(1)] })),
    summaries: [
      { label: 'Open', value: String(open), sub: 'must be resolved before payroll', tone: open > 0 ? 'high' : 'ok' },
      { label: 'Resolved', value: String(resolved), tone: 'ok' },
      { label: 'Most common', value: top ? (EXCEPTION_LABEL[top[0] as ExceptionType] ?? top[0]) : '—', sub: top ? `${top[1]} this period` : undefined },
    ],
    notes: ['Exceptions are punches that do not match the schedule or the rules. Open ones stop a timecard from being approved. Resolve them on the Timecards screen.'],
  }
}

// ---------------------------------------------------------------- Staff Roster

export function buildRosterReport(employees: Employee[], f: { status: string; position: string }): ReportResult {
  const rows: ReportRow[] = employees
    .filter((e) => (f.status === 'all' ? true : f.status === 'discharged' ? e.status === 'Terminated' : e.status !== 'Terminated'))
    .filter((e) => !f.position || e.position === f.position)
    .map((e) => ({
      cells: [e.fullName, e.position ?? '—', e.department ?? '—', e.employmentType ?? '—', e.status === 'Unknown' ? 'Incomplete record' : e.status === 'Terminated' ? 'Discharged' : e.status, e.hireDate ? formatDate(e.hireDate) : '—', tenure(e.hireDate) ?? '—', e.mobilePhone ?? '—', e.email ?? '—', e.supervisor ?? '—'],
      href: `/staff/${encodeURIComponent(e.recordId)}`,
      tone: e.status === 'Unknown' ? ('warn' as const) : undefined,
    }))
    .sort((a, b) => String(a.cells[0]).localeCompare(String(b.cells[0])))
  const noPhone = rows.filter((r) => r.cells[7] === '—').length
  return {
    columns: [
      { key: 'name', label: 'Employee' },
      { key: 'position', label: 'Position' },
      { key: 'department', label: 'Department' },
      { key: 'type', label: 'Type' },
      { key: 'status', label: 'Status' },
      { key: 'hired', label: 'Hired' },
      { key: 'tenure', label: 'Time here' },
      { key: 'phone', label: 'Mobile phone' },
      { key: 'email', label: 'Email' },
      { key: 'supervisor', label: 'Reports to' },
    ],
    rows,
    summaries: [
      { label: 'Staff', value: String(rows.length) },
      { label: 'No mobile number', value: String(noPhone), sub: 'cannot get shift texts', tone: noPhone > 0 ? 'warn' : 'ok' },
      { label: 'Incomplete records', value: String(rows.filter((r) => r.tone === 'warn').length), tone: rows.some((r) => r.tone === 'warn') ? 'warn' : 'ok' },
    ],
    notes: ['A contact list of staff. Click a name to open the record.'],
  }
}

// ---------------------------------------------------------------- definitions

const SHOW_TIMECARD: FilterOption[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'overtime', label: 'Only staff with overtime' },
  { value: 'exceptions', label: 'Only staff with open exceptions' },
  { value: 'unapproved', label: 'Only timecards not yet approved' },
]

async function positionOptions(): Promise<FilterOption[]> {
  const employees = await fetchEmployees()
  const positions = [...new Set(employees.map((e) => e.position).filter((p): p is string => !!p))].sort()
  return [{ value: '', label: 'All positions' }, ...positions.map((p) => ({ value: p, label: p }))]
}

async function periodCards(periodId: string) {
  const tk = await timekeeping()
  const p = tk.periods.find((x) => x.id === periodId) ?? tk.periods[tk.periods.length - 1]
  if (!p) throw new Error('No pay periods are set up yet.')
  // The current period is calculated as of right now (like the Timecards screen); a finished one is final.
  const pc = computePeriod(tk, p.start, p.end, p.end >= today() ? nowMinutes() : undefined)
  return { tk, period: p, cards: pc.cards, employees: pc.employees.map((e) => ({ id: e.id, name: e.name, position: e.position })) }
}

const PERIOD_FILTER = {
  id: 'period',
  label: 'Pay period',
  kind: 'select' as const,
  loadOptions: async () => periodOptions(await timekeeping()),
  defaultValue: () => '',
}

export const STAFF_REPORTS: GroupDef = {
  id: 'staff',
  title: 'Staff Reports',
  blurb: 'Hours and pay, certifications, exceptions and contact lists for your team.',
  reports: [
    {
      id: 'timecard',
      group: 'staff',
      title: 'Timecard Report',
      blurb: 'Every employee’s hours, overtime, pay and approval status for a pay period.',
      filters: [{ ...PERIOD_FILTER, defaultValue: () => '' }, { id: 'show', label: 'Show', kind: 'select', options: SHOW_TIMECARD, defaultValue: () => 'all' }],
      run: async (v) => {
        const tk = await timekeeping()
        const id = v.period || defaultPeriod(tk.periods, today())
        const { cards, employees } = await periodCards(id)
        return buildTimecardReport({ cards, employees, saved: tk.savedTimecards.filter((s) => s.periodId === id), show: v.show || 'all' })
      },
    },
    {
      id: 'certifications',
      group: 'staff',
      title: 'Staff Certification Report',
      blurb: 'Which certifications and licenses are expired, expiring soon or missing, soonest first.',
      filters: [
        { id: 'show', label: 'Show', kind: 'select', options: [{ value: 'attention', label: 'Needs attention (expired, expiring, missing)' }, { value: 'all', label: 'Everything on file' }, { value: 'expired', label: 'Expired only' }, { value: 'missing', label: 'Missing required only' }], defaultValue: () => 'attention' },
        { id: 'position', label: 'Position', kind: 'select', loadOptions: positionOptions, defaultValue: () => '' },
      ],
      run: async (v) => buildCertificationReport(await fetchStaffCredentials(), { show: v.show || 'attention', position: v.position ?? '' }),
    },
    {
      id: 'hours-overtime',
      group: 'staff',
      title: 'Hours & Overtime by Week',
      blurb: 'Weekly hours for each person, so you can see who is heading into overtime.',
      filters: [{ ...PERIOD_FILTER, defaultValue: () => '' }],
      run: async (v) => {
        const tk = await timekeeping()
        const id = v.period || defaultPeriod(tk.periods, today())
        const { cards, employees } = await periodCards(id)
        return buildHoursByWeekReport(cards, employees, tk.settings.weeklyOtThresholdHours)
      },
    },
    {
      id: 'exceptions',
      group: 'staff',
      title: 'Time Exceptions Report',
      blurb: 'Missed punches, late arrivals, no-shows and other exceptions to review before payroll closes.',
      filters: [
        { ...PERIOD_FILTER, defaultValue: () => '' },
        { id: 'status', label: 'Status', kind: 'select', options: [{ value: 'all', label: 'Open and resolved' }, { value: 'open', label: 'Open only' }, { value: 'resolved', label: 'Resolved only' }], defaultValue: () => 'all' },
        { id: 'type', label: 'Type', kind: 'select', options: [{ value: '', label: 'All types' }, ...Object.entries(EXCEPTION_LABEL).map(([value, label]) => ({ value, label }))], defaultValue: () => '' },
      ],
      run: async (v) => {
        const tk = await timekeeping()
        const id = v.period || defaultPeriod(tk.periods, today())
        const { cards, employees } = await periodCards(id)
        return buildExceptionsReport(cards, employees, { status: v.status || 'all', type: v.type ?? '' })
      },
    },
    {
      id: 'roster',
      group: 'staff',
      title: 'Staff Roster',
      blurb: 'A contact list: position, status, hire date, mobile phone and who each person reports to.',
      filters: [
        { id: 'status', label: 'Show', kind: 'select', options: [{ value: 'active', label: 'Active staff' }, { value: 'discharged', label: 'Discharged staff' }, { value: 'all', label: 'Everyone' }], defaultValue: () => 'active' },
        { id: 'position', label: 'Position', kind: 'select', loadOptions: positionOptions, defaultValue: () => '' },
      ],
      run: async (v) => buildRosterReport(await fetchEmployees(), { status: v.status || 'active', position: v.position ?? '' }),
    },
  ],
}
