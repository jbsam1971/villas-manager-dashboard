// Tests for the Reports (src/lib/reports): the shared helpers and every report's builder. Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/reports.test.ts --format cjs --platform node --file "$TEMP/reports.test.cjs" && node "$TEMP/reports.test.cjs"

import assert from 'node:assert/strict'
import { csvFileName, dateText, filterRows, formatCell, periodLabel, sortRows, toCsv } from '../src/lib/reports/format.ts'
import { ageOn, average, daysBetween, nextBirthday, parseDay, stayText, topCounts } from '../src/lib/reports/reportLogic.ts'
import { buildCertificationReport, buildExceptionsReport as buildTimeExceptions, buildHoursByWeekReport, buildRosterReport, buildTimecardReport, defaultPeriod } from '../src/lib/reports/staffReports.ts'
import { buildAdmissionsReport, buildAllergyReport, buildBirthdayReport, buildCareTeamReport, buildCompletenessReport, buildContactsReport, buildDiagnosisReport, buildDirectoryReport, buildVitalsReport, completenessFlags, scope } from '../src/lib/reports/residentReports.ts'
import type { ResidentFact } from '../src/lib/reports/residentReports.ts'
import { buildCompletionReport, buildControlledReport, buildExceptionsReport as buildDoseExceptions, buildMedListReport, buildPrnReport, checkRange } from '../src/lib/reports/medicationReports.ts'
import { controlledSchedule, doseStatus, isPrn, parseMarEntry } from '../src/lib/reports/marReportData.ts'
import type { MarEntry } from '../src/lib/reports/marReportData.ts'
import { buildCensusReport, buildOccupancyRevenueReport, buildLengthOfStayReport, buildMoveInsReport, buildRentRollReport, buildRevenueReport, occupiedBeds } from '../src/lib/reports/communityReports.ts'
import { REPORT_GROUPS, findReport } from '../src/lib/reports/registry.ts'

// The app strips HTML from platform values with the browser's document; plain Node has none, so this stands in for it.
;(globalThis as unknown as { document: unknown }).document = {
  createElement: () => {
    const el = {
      innerHTML: '',
      get textContent() {
        return el.innerHTML.replace(/<[^>]*>/g, '')
      },
      querySelectorAll: () => [...el.innerHTML.matchAll(/<a[^>]*>(.*?)<\/a>/g)].map((m) => ({ textContent: m[1].replace(/<[^>]*>/g, '') })),
    }
    return el
  },
}

let passed = 0
function test(name: string, fn: () => void) {
  try {
    fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (err) {
    console.error(`FAIL  ${name}\n      ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}

const NOW = new Date(2026, 11, 3, 12) // Thu Dec 3 2026
const col = (r: { columns: Array<{ label: string }> }, label: string): number => r.columns.findIndex((c) => c.label === label)
const cell = (r: { columns: Array<{ label: string }>; rows: Array<{ cells: unknown[] }> }, row: number, label: string) => r.rows[row].cells[col(r, label)]

// ================================================================ helpers

test('days parse from US and ISO text; impossible dates are rejected', () => {
  assert.equal(parseDay('04/15/1925')?.getFullYear(), 1925)
  assert.equal(parseDay('12/03/2026 8:05AM')?.getDate(), 3)
  assert.equal(parseDay('2026-12-03')?.getMonth(), 11)
  assert.equal(parseDay('02/31/2026'), null)
  assert.equal(parseDay(''), null)
  assert.equal(parseDay(null), null)
})

test('day counts, ages and next birthdays (including a birthday today and a Feb 29 birthday)', () => {
  assert.equal(daysBetween(new Date(2026, 11, 1), new Date(2026, 11, 3)), 2)
  assert.equal(daysBetween(new Date(2026, 11, 3), new Date(2026, 11, 1)), -2)
  assert.equal(ageOn(new Date(1930, 11, 4), NOW), 95)
  assert.equal(ageOn(new Date(1930, 11, 3), NOW), 96)
  const today = nextBirthday(new Date(1930, 11, 3), NOW)
  assert.deepEqual([today.daysUntil, today.turning], [0, 96])
  const soon = nextBirthday(new Date(1930, 11, 10), NOW)
  assert.deepEqual([soon.daysUntil, soon.turning], [7, 96])
  const passed = nextBirthday(new Date(1930, 0, 5), NOW)
  assert.equal(passed.date.getFullYear(), 2027)
  assert.equal(passed.turning, 97)
  const leap = nextBirthday(new Date(1932, 1, 29), NOW)
  assert.equal(leap.date.getDate(), 28, 'celebrated on Feb 28 in a year with no Feb 29')
})

test('stays read in plain words; top counts and averages skip blanks', () => {
  assert.equal(stayText(1), '1 day')
  assert.equal(stayText(30), '30 days')
  assert.equal(stayText(120), '3 months')
  assert.equal(stayText(800), '2 years 2 months')
  assert.deepEqual(topCounts(['a', 'b', 'a', '', null, 'c', 'a', 'b'], 2), [['a', 3], ['b', 2]])
  assert.equal(average([1, 2, 4]), 2.3)
  assert.equal(average([]), null)
})

test('cells format as money, hours, percent and counts; empty cells are blank', () => {
  assert.equal(formatCell(1234.5, { format: 'money' }), '$1,234.50')
  assert.equal(formatCell(-5, { format: 'money' }), '-$5.00')
  assert.equal(formatCell(12.345, { format: 'hours' }), '12.35')
  assert.equal(formatCell(83.333, { format: 'percent' }), '83.3%')
  assert.equal(formatCell(1200, { format: 'number' }), '1,200')
  assert.equal(formatCell(null, { format: 'money' }), '')
  assert.equal(formatCell('abc', { format: 'money' }), 'abc')
})

test('sorting is numeric for numbers, natural for room names, and always puts empty cells last', () => {
  const rows = [{ cells: ['Room 10', 5] }, { cells: ['Room 2', null] }, { cells: ['Room 1', 12] }]
  assert.deepEqual(sortRows(rows, 0, 'asc').map((r) => r.cells[0]), ['Room 1', 'Room 2', 'Room 10'])
  assert.deepEqual(sortRows(rows, 1, 'asc').map((r) => r.cells[1]), [5, 12, null])
  assert.deepEqual(sortRows(rows, 1, 'desc').map((r) => r.cells[1]), [12, 5, null])
})

test('the quick filter matches what is shown, ignoring case', () => {
  const columns = [{ key: 'a', label: 'A' }, { key: 'b', label: 'B', format: 'money' as const }]
  const rows = [{ cells: ['Ana Ruiz', 1500] }, { cells: ['Ben Okoro', 20] }]
  assert.equal(filterRows(rows, columns, 'ana').length, 1)
  assert.equal(filterRows(rows, columns, '$1,500').length, 1)
  assert.equal(filterRows(rows, columns, '').length, 2)
})

test('the CSV has a header, the rows as shown, a totals row, and escapes commas and quotes', () => {
  const columns = [{ key: 'n', label: 'Name' }, { key: 'p', label: 'Pay', format: 'money' as const }]
  const csv = toCsv({ columns, totals: ['Total', 20] }, [{ cells: ['Ruiz, Ana "A"', 12.5] }, { cells: ['Okoro', null] }])
  assert.equal(csv, 'Name,Pay\r\n"Ruiz, Ana ""A""",$12.50\r\nOkoro,\r\nTotal,$20.00')
  assert.equal(csvFileName('Staff Certification Report', '2026-12-03'), 'staff-certification-report-2026-12-03.csv')
})

test('dates and pay periods read in plain words', () => {
  assert.equal(dateText('2026-12-03'), 'Dec 3, 2026')
  assert.equal(dateText(new Date(2022, 2, 14)), 'Mar 14, 2022')
  assert.equal(dateText(null), '')
  assert.equal(periodLabel('2026-11-15', '2026-11-28'), 'Nov 15 – Nov 28, 2026')
})

test('every group and report is registered once, with a title and a question it answers', () => {
  assert.deepEqual(REPORT_GROUPS.map((g) => g.id), ['staff', 'resident', 'medication', 'community'])
  const ids = REPORT_GROUPS.flatMap((g) => g.reports.map((r) => `${g.id}/${r.id}`))
  assert.equal(new Set(ids).size, ids.length)
  for (const g of REPORT_GROUPS) for (const r of g.reports) {
    assert.equal(r.group, g.id)
    assert.ok(r.title.length > 3 && r.blurb.length > 20, `${r.id} needs a title and a blurb`)
  }
  assert.ok(findReport('staff', 'timecard'))
  assert.ok(findReport('staff', 'certifications'))
  assert.equal(findReport('staff', 'nope'), undefined)
  assert.equal(findReport('nope', 'timecard'), undefined)
})

// ================================================================ staff reports

const people = [
  { id: 'e1', name: 'Ana Ruiz', position: 'CMA' },
  { id: 'e2', name: 'Ben Okoro', position: 'CNA' },
  { id: 'e3', name: 'Rita Gomez', position: 'Caregiver' },
]
const line = (kind: 'worked' | 'leave', paidHours: number) => ({ kind, paidHours })
const card = (id: string, over: Record<string, unknown>) => ({ employeeId: id, isAgency: false, lines: [], exceptions: [], totals: {}, weeklyHours: {}, paidHours: 0, grossPay: 0, blocking: 0, agencyLines: [], ...over }) as never

test('timecard report: regular, overtime and leave hours; paid hours include leave; pay and approval stage', () => {
  const cards = [
    card('e1', { lines: [line('worked', 48), line('leave', 0)], totals: { OT: { hours: 8, amount: 300 }, PTO: { hours: 8, amount: 200 } }, paidHours: 48, grossPay: 1500, blocking: 0 }),
    card('e2', { lines: [line('worked', 30)], paidHours: 30, grossPay: 600, blocking: 2 }),
    card('e3', { isAgency: true, agencyLines: [{ hours: 10, amount: 300 }] }),
  ]
  const r = buildTimecardReport({ cards, employees: people, saved: [{ employeeId: 'e1', status: 'director_approved' }], show: 'all' })
  assert.equal(r.rows.length, 3)
  const ana = r.rows.find((x) => x.cells[0] === 'Ana Ruiz')!
  assert.deepEqual(ana.cells.slice(2), [40, 8, 8, 56, 1500, 0, 'Approved'])
  assert.equal(ana.tone, 'warn')
  const ben = r.rows.find((x) => x.cells[0] === 'Ben Okoro')!
  assert.equal(ben.tone, 'high')
  assert.equal(ben.cells[8], 'Not signed yet')
  assert.equal(r.rows.find((x) => x.cells[0] === 'Rita Gomez')!.cells[8], 'Agency (invoiced)')
  assert.deepEqual(r.totals, ['Total', null, 70, 8, 8, 86, 2100, 2, null])
})

test('timecard report filters: overtime only, open exceptions only, not yet approved', () => {
  const cards = [
    card('e1', { lines: [line('worked', 48)], totals: { OT: { hours: 8, amount: 300 } }, grossPay: 1500 }),
    card('e2', { lines: [line('worked', 30)], grossPay: 600, blocking: 2 }),
  ]
  const saved = [{ employeeId: 'e1', status: 'director_approved' as const }]
  const names = (show: string) => buildTimecardReport({ cards, employees: people, saved, show }).rows.map((r) => r.cells[0])
  assert.deepEqual(names('overtime'), ['Ana Ruiz'])
  assert.deepEqual(names('exceptions'), ['Ben Okoro'])
  assert.deepEqual(names('unapproved'), ['Ben Okoro'])
})

test('the default pay period is the one containing today, else the latest started, else the first', () => {
  const periods = [{ id: 'a', start: '2026-11-01', end: '2026-11-14' }, { id: 'b', start: '2026-11-15', end: '2026-11-28' }, { id: 'c', start: '2026-11-29', end: '2026-12-12' }] as never
  assert.equal(defaultPeriod(periods, '2026-12-03'), 'c')
  assert.equal(defaultPeriod(periods, '2026-12-20'), 'c')
  assert.equal(defaultPeriod(periods, '2026-11-20'), 'b')
  assert.equal(defaultPeriod(periods, '2026-10-01'), 'a')
  assert.equal(defaultPeriod([] as never, '2026-10-01'), '')
})

const emp = (over: Record<string, unknown>) => ({ recordId: 'r1', fullName: 'Ana Ruiz', position: 'CMA', status: 'Active', department: null, employmentType: 'Full-Time', hireDate: new Date(2024, 3, 3), mobilePhone: null, email: null, supervisor: null, ...over }) as never
const cred = (name: string, status: string, daysLeft: number | null) => ({ name, type: name, issued: new Date(2025, 0, 1), expires: daysLeft === null ? null : new Date(2026, 11, 3 + daysLeft), verified: null, status, daysLeft }) as never

test('certification report: missing first, then expired, then soonest to expire; filters and counts', () => {
  const staff = [
    { employee: emp({ recordId: 'r1', fullName: 'Ana Ruiz' }), held: [cred('CPR', 'current', 200), cred('First aid', 'expiring_30', 20), cred('TB test', 'expired', -5)], missing: [] },
    { employee: emp({ recordId: 'r2', fullName: 'Ben Okoro', position: 'CNA' }), held: [cred('CPR', 'current', 90)], missing: ['Dementia training'] },
    { employee: emp({ recordId: 'r3', fullName: 'Old Timer', status: 'Terminated' }), held: [cred('CPR', 'expired', -100)], missing: ['X'] },
  ]
  const attention = buildCertificationReport(staff, { show: 'attention', position: '' })
  assert.deepEqual(attention.rows.map((r) => `${r.cells[0]}|${r.cells[2]}`), ['Ben Okoro|Dementia training (required)', 'Ana Ruiz|TB test', 'Ana Ruiz|First aid'])
  assert.deepEqual(attention.summaries!.map((s) => s.value), ['2', '1', '1', '1'], 'current, expiring, expired, missing; discharged staff are left out')
  assert.equal(attention.rows[0].tone, 'high')
  assert.equal(buildCertificationReport(staff, { show: 'all', position: '' }).rows.length, 5)
  assert.deepEqual(buildCertificationReport(staff, { show: 'expired', position: '' }).rows.map((r) => r.cells[2]), ['TB test'])
  assert.deepEqual(buildCertificationReport(staff, { show: 'missing', position: '' }).rows.map((r) => r.cells[2]), ['Dementia training (required)'])
  assert.deepEqual(buildCertificationReport(staff, { show: 'all', position: 'CNA' }).rows.map((r) => r.cells[0]), ['Ben Okoro', 'Ben Okoro'])
  assert.equal(attention.rows[1].href, '/staff/r1')
})

test('hours by week: one column per week, overtime in amber, near-the-limit in blue', () => {
  const cards = [
    card('e1', { weeklyHours: { '2026-11-29': 44, '2026-12-06': 10 }, totals: { OT: { hours: 4, amount: 150 } } }),
    card('e2', { weeklyHours: { '2026-11-29': 38, '2026-12-06': 20 } }),
    card('e3', { weeklyHours: { '2026-11-29': 12 } }),
  ]
  const r = buildHoursByWeekReport(cards, people, 40)
  assert.deepEqual(r.columns.map((c) => c.label), ['Employee', 'Position', 'Week of Nov 29, 2026', 'Week of Dec 6, 2026', 'Worked', 'Overtime'])
  assert.deepEqual(r.rows.map((x) => x.cells), [['Ana Ruiz', 'CMA', 44, 10, 54, 4], ['Ben Okoro', 'CNA', 38, 20, 58, 0], ['Rita Gomez', 'Caregiver', 12, 0, 12, 0]])
  assert.deepEqual(r.rows.map((x) => x.tone), ['warn', 'info', undefined])
  assert.deepEqual(r.totals, ['Total', null, 94, 30, 124, 4])
})

test('time exceptions: open and resolved, filtered by status and type, most common named', () => {
  const ex = (key: string, type: string, status: string, resolution: string | null) => ({ key, employeeId: 'e1', date: '2026-12-01', type, details: 'details', status, resolution })
  const cards = [card('e1', { exceptions: [ex('1', 'late', 'open', null), ex('2', 'late', 'resolved', 'excused'), ex('3', 'no_show', 'open', null)] })]
  const all = buildTimeExceptions(cards, people, { status: 'all', type: '' })
  assert.equal(all.rows.length, 3)
  assert.deepEqual(all.summaries!.map((s) => s.value), ['2', '1', 'Late arrival'])
  assert.equal(buildTimeExceptions(cards, people, { status: 'open', type: '' }).rows.length, 2)
  assert.deepEqual(buildTimeExceptions(cards, people, { status: 'resolved', type: '' }).rows.map((r) => r.cells[5]), ['Resolved: Excused'])
  assert.equal(buildTimeExceptions(cards, people, { status: 'all', type: 'no_show' }).rows.length, 1)
})

test('staff roster: active by default, discharged on request, flags missing phones and incomplete records', () => {
  const list = [emp({ recordId: 'a', fullName: 'Ana Ruiz', mobilePhone: '(406) 555-0141' }), emp({ recordId: 'b', fullName: 'Ben Okoro', position: 'CNA' }), emp({ recordId: 'c', fullName: 'Jordan Former', status: 'Terminated' }), emp({ recordId: 'd', fullName: 'Blank Record', status: 'Unknown', position: null })]
  const active = buildRosterReport(list, { status: 'active', position: '' })
  assert.deepEqual(active.rows.map((r) => r.cells[0]), ['Ana Ruiz', 'Ben Okoro', 'Blank Record'])
  assert.deepEqual(active.summaries!.map((s) => s.value), ['3', '2', '1'])
  assert.deepEqual(buildRosterReport(list, { status: 'discharged', position: '' }).rows.map((r) => r.cells[0]), ['Jordan Former'])
  assert.equal(buildRosterReport(list, { status: 'all', position: '' }).rows.length, 4)
  assert.deepEqual(buildRosterReport(list, { status: 'active', position: 'CNA' }).rows.map((r) => r.cells[0]), ['Ben Okoro'])
})

// ================================================================ resident reports

const profile = (over: Record<string, unknown> = {}) => ({ demographics: { gender: 'Female', birthDate: '12/10/1930', religion: 'Lutheran', maritalStatus: 'Widowed', hospital: null }, admissions: [], diagnoses: [], allergies: [], providers: [], vitalSigns: [], contacts: [], ...over }) as never
const fact = (name: string, over: { profile?: unknown; former?: boolean; room?: string | null; billingId?: string | null; admitted?: Date | null } = {}): ResidentFact => ({
  row: { id: `id-${name}`, recordId: `rec-${name}`, name, recordName: name, room: over.room === undefined ? '101' : over.room, billingId: over.billingId ?? null, admitted: over.admitted ?? null, lastAdmission: null, updated: null },
  profile: ('profile' in over ? over.profile : profile()) as never,
  former: over.former ?? false,
})

test('residents are scoped to active, former or everyone', () => {
  const facts = [fact('A'), fact('B', { former: true })]
  assert.deepEqual(scope(facts, 'active').map((f) => f.row.name), ['A'])
  assert.deepEqual(scope(facts, 'former').map((f) => f.row.name), ['B'])
  assert.equal(scope(facts, 'all').length, 2)
})

test('resident directory: age from the birth date, link to the record, average age', () => {
  const r = buildDirectoryReport([fact('Ana', { billingId: 'ws1' }), fact('Ben', { profile: profile({ demographics: { gender: 'Male', birthDate: '12/03/1930', religion: null, maritalStatus: null, hospital: null } }) }), fact('Cy', { profile: null })], 'active', NOW)
  assert.deepEqual(r.rows.map((x) => x.cells[0]), ['Ana', 'Ben', 'Cy'])
  assert.deepEqual(r.rows.map((x) => x.cells[2]), [95, 96, null])
  assert.equal(r.rows[0].href, '/residents/ws1')
  assert.equal(r.rows[1].href, '/residents/profile/rec-Ben')
  assert.equal(r.summaries![1].value, '95.5')
})

test('birthday list: soonest first, this week marked, month filter, people without a birth date counted', () => {
  const b = (month: number, day: number) => profile({ demographics: { gender: null, birthDate: `${month}/${day}/1930`, religion: null, maritalStatus: null, hospital: null } })
  const facts = [fact('Late', { profile: b(12, 30) }), fact('Soon', { profile: b(12, 5) }), fact('Today', { profile: b(12, 3) }), fact('Spring', { profile: b(4, 15) }), fact('None', { profile: profile({ demographics: null }) })]
  const all = buildBirthdayReport(facts, '', NOW)
  assert.deepEqual(all.rows.map((r) => r.cells[0]), ['Today', 'Soon', 'Late', 'Spring'])
  assert.equal(all.rows[0].cells[4], 'Today')
  assert.deepEqual(all.rows.map((r) => r.tone), ['ok', 'ok', undefined, undefined])
  assert.equal(all.summaries![2].value, '1')
  assert.deepEqual(buildBirthdayReport(facts, '12', NOW).rows.map((r) => r.cells[0]), ['Today', 'Soon', 'Late'])
})

test('contacts: residents with no contact are red; a contact with no phone is amber', () => {
  const facts = [
    fact('Ana', { profile: profile({ contacts: [{ fullName: 'Sue', relationship: 'Daughter', contactType: 'Emergency', cellPhone: '(406) 555-0100', homePhone: null, workPhone: null, email: null }, { fullName: 'Tom', relationship: 'Son', contactType: null, cellPhone: null, homePhone: null, workPhone: null, email: null }] }) }),
    fact('Ben'),
  ]
  const r = buildContactsReport(facts, 'active')
  assert.deepEqual(r.rows.map((x) => [x.cells[0], x.cells[2], x.tone]), [['Ana', 'Sue', undefined], ['Ana', 'Tom', 'warn'], ['Ben', 'No contact on file', 'high']])
  assert.deepEqual(r.summaries!.map((s) => s.value), ['2', '1'])
})

test('diagnoses: current only by default, ended ones on request, search by text, most common named', () => {
  const dx = (diagnosis: string, end: string | null, isPrimary = false) => ({ diagnosis, isPrimary, start: '01/01/2020', end })
  const facts = [fact('Ana', { profile: profile({ diagnoses: [dx('Type 2 diabetes', null, true), dx('Old fracture', '01/01/2021'), dx('Hypertension', null)] }) }), fact('Ben', { profile: profile({ diagnoses: [dx('Hypertension', null)] }) })]
  const cur = buildDiagnosisReport(facts, { show: 'active', text: '', status: 'active' }, NOW)
  assert.equal(cur.rows.length, 3)
  assert.equal(buildDiagnosisReport(facts, { show: 'active', text: '', status: 'all' }, NOW).rows.length, 4)
  assert.deepEqual(buildDiagnosisReport(facts, { show: 'active', text: 'DIABETES', status: 'active' }, NOW).rows.map((r) => r.cells[0]), ['Ana'])
  assert.equal(cur.summaries![2].value, 'Hypertension')
  assert.equal(cur.rows[0].cells[3], 'Primary')
})

test('allergies: severe in red, residents with none recorded in amber and counted', () => {
  const facts = [fact('Ana', { profile: profile({ allergies: [{ allergyName: 'Penicillin', severity: 'Severe', onsetDate: null }, { allergyName: 'Pollen', severity: 'Mild', onsetDate: null }] }) }), fact('Ben')]
  const r = buildAllergyReport(facts, { show: 'active', text: '' })
  assert.deepEqual(r.rows.map((x) => [x.cells[0], x.cells[2], x.tone]), [['Ana', 'Penicillin', 'high'], ['Ana', 'Pollen', undefined], ['Ben', 'No allergies recorded', 'warn']])
  assert.deepEqual(r.summaries!.map((s) => s.value), ['1', '1', '1'])
  assert.deepEqual(buildAllergyReport(facts, { show: 'active', text: 'pollen' }).rows.map((x) => x.cells[2]), ['Pollen'])
})

test('care team: provider and role search, residents with no care team, busiest provider counts residents', () => {
  const team = (...names: string[]) => profile({ providers: names.map((n) => ({ provider: n, role: n.startsWith('Dr') ? 'Primary care' : 'Pharmacy' })) })
  const facts = [fact('Ana', { profile: team('Dr Chen', 'Dr Chen', 'Valley Pharmacy') }), fact('Ben', { profile: team('Dr Chen') }), fact('Cy')]
  const r = buildCareTeamReport(facts, { show: 'active', text: '' })
  assert.equal(r.summaries![1].value, '1')
  assert.deepEqual([r.summaries![2].value, r.summaries![2].sub], ['Dr Chen', '2 residents'])
  assert.deepEqual(buildCareTeamReport(facts, { show: 'active', text: 'pharmacy' }).rows.map((x) => x.cells[0]), ['Ana'])
})

test('record completeness: seven checks, worst first, gaps-only filter and the most common gap', () => {
  const full = profile({ diagnoses: [{ diagnosis: 'x', isPrimary: false, start: null, end: null }], allergies: [{ allergyName: 'x', severity: null, onsetDate: null }], providers: [{ provider: 'x', role: null }], contacts: [{ fullName: 'x' }], vitalSigns: [{ dateTimeTaken: '12/01/2026' }] })
  assert.deepEqual(completenessFlags(full), [true, true, true, true, true, true, true])
  assert.deepEqual(completenessFlags(profile({ demographics: null })), [false, false, false, false, false, false, false])
  const facts = [fact('Complete', { profile: full }), fact('Gaps', { profile: profile() }), fact('Bare', { profile: profile({ demographics: null }) })]
  const r = buildCompletenessReport(facts, true)
  assert.deepEqual(r.rows.map((x) => [x.cells[0], x.cells[9], x.tone]), [['Bare', 7, 'high'], ['Gaps', 5, 'high']])
  assert.equal(buildCompletenessReport(facts, false).rows.length, 3)
  assert.equal(r.summaries![0].value, '1 of 3')
})

test('admissions: date range, type and scope filters; average stay of active residents; newest first', () => {
  const adm = (dateTime: string, admissionType: string) => ({ dateTime, admissionType })
  const facts = [fact('Ana', { profile: profile({ admissions: [adm('06/01/2020 9:00AM', 'Admission'), adm('01/10/2024 9:00AM', 'Re-Admission')] }) }), fact('Ben', { profile: profile({ admissions: [adm('11/20/2026 9:00AM', 'Admission')] }) }), fact('Gone', { former: true, profile: profile({ admissions: [adm('03/03/2019 9:00AM', 'Admission')] }) })]
  const all = buildAdmissionsReport(facts, { from: '', to: '', type: '', show: 'all' }, NOW)
  assert.deepEqual(all.rows.map((r) => r.cells[0]), ['Ben', 'Ana', 'Ana', 'Gone'])
  assert.deepEqual(all.summaries!.slice(0, 3).map((s) => s.value), ['4', '3', '1'])
  assert.equal(buildAdmissionsReport(facts, { from: '2024-01-01', to: '2026-12-31', type: '', show: 'all' }, NOW).rows.length, 2)
  assert.equal(buildAdmissionsReport(facts, { from: '', to: '', type: 'Re-Admission', show: 'all' }, NOW).rows.length, 1)
  assert.equal(buildAdmissionsReport(facts, { from: '', to: '', type: '', show: 'former' }, NOW).rows[0].cells[3], 'Former')
})

test('latest vital signs: overdue and never-recorded residents are amber', () => {
  const v = (dateTimeTaken: string) => profile({ vitalSigns: [{ dateTimeTaken, bloodPressure: '120/80', respiratoryRate: '16', heartRate: '72', temperature: '98.6', weight: '150', glucose: null, o2Sats: '97' }] })
  const facts = [fact('Fresh', { profile: v('12/01/2026 8:00AM') }), fact('Stale', { profile: v('09/01/2026 8:00AM') }), fact('Never')]
  const r = buildVitalsReport(facts, 30, NOW)
  assert.deepEqual(r.rows.map((x) => [x.cells[0], x.tone]), [['Fresh', undefined], ['Never', 'warn'], ['Stale', 'warn']])
  assert.deepEqual(r.summaries!.map((s) => s.value), ['3', '1', '1'])
  assert.equal(r.rows[0].cells[10], 2)
})

// ================================================================ medication reports

const dataItem = (name: string, valueAsString: string | null, value: unknown = valueAsString) => ({ name, value, valueAsString })

test('controlled-substance schedule, PRN and dose status are read from the medication and directions', () => {
  assert.equal(controlledSchedule('Lortab 10/325 (C2)'), 'C2')
  assert.equal(controlledSchedule('Ativan (C-IV)'), 'C4')
  assert.equal(controlledSchedule('Tylenol 500 mg'), null)
  assert.equal(isPrn('Administer 1 Tablet as needed no more than once per 4 hours'), true)
  assert.equal(isPrn('Administer 1 Tablet at 7:00am, PRN no more than once per 24 hours'), true)
  assert.equal(isPrn('Administer 1 Tablet at Bedtime'), false)
  assert.equal(doseStatus('12/03/2026 8:05AM', null), 'given')
  assert.equal(doseStatus(null, null), 'not_charted')
  assert.equal(doseStatus('12/03/2026 8:05AM', 'Refused'), 'refused')
  assert.equal(doseStatus('12/03/2026 8:05AM', 'Med on hold'), 'held')
  assert.equal(doseStatus('12/03/2026 8:05AM', 'Resident asleep'), 'exception')
})

test('a MAR row becomes a dose: day, medication, charting, exception, controlled, PRN', () => {
  const e = parseMarEntry({
    id: 'm1',
    recordId: 'rec1',
    recordName: 'Test, Charles',
    room: '102',
    data: [dataItem('Creation Date', '12/03/2026'), dataItem('Medication', '<a href="x">Medications: Lortab (C2)</a>'), dataItem('Dosage', '10mg'), dataItem('Date/Time Administered', '12/03/2026 8:05AM'), dataItem('Instructions', 'Administer 1 Tablet as needed'), dataItem('Quantity Administered', '1.0'), dataItem('Notes', 'Pain 6 to 2 after 30 min')],
  })!
  assert.deepEqual([e.resident, e.day, e.medication, e.controlled, e.prn, e.status, e.quantity, e.notes], ['Charles Test', '2026-12-03', 'Lortab (C2)', 'C2', true, 'given', '1.0', 'Pain 6 to 2 after 30 min'])
  assert.equal(parseMarEntry({ id: 'm2', recordId: 'r', recordName: 'A, B', room: null, data: [dataItem('Creation Date', '')] }), null)
})

const dose = (over: Partial<MarEntry>): MarEntry => ({ id: 'x', recordId: 'r1', resident: 'Ana Ruiz', room: '101', day: '2026-12-02', sched: '8:00 AM', medication: 'Aspirin', dose: '81mg', route: 'Oral', sig: 'Administer 1 Tablet at 8:00am', administeredAt: null, exception: null, notes: null, quantity: null, status: 'not_charted', prn: false, controlled: null, ...over })

test('medication exceptions: refused in red, held in amber, type filter, missing notes counted', () => {
  const doses = [dose({ status: 'refused', exception: 'Refused', administeredAt: '12/02/2026 8:00AM', notes: 'Said she felt sick' }), dose({ id: 'y', status: 'held', exception: 'Med on hold', resident: 'Ben Okoro', recordId: 'r2', day: '2026-12-03' }), dose({ id: 'z', status: 'given' })]
  const r = buildDoseExceptions(doses, { type: '', text: '' })
  assert.deepEqual(r.rows.map((x) => [x.cells[1], x.tone]), [['Ben Okoro', 'warn'], ['Ana Ruiz', 'high']])
  assert.deepEqual(r.summaries!.slice(0, 5).map((s) => s.value), ['2', '1', '1', '2', '1'])
  assert.equal(buildDoseExceptions(doses, { type: 'refused', text: '' }).rows.length, 1)
  assert.equal(buildDoseExceptions(doses, { type: '', text: 'ben' }).rows.length, 1)
  assert.equal(buildDoseExceptions([dose({})], { type: '', text: '' }).rows.length, 0)
})

test('MAR completion: past uncharted doses are "not charted", today\'s are "still due"; percent, totals and grouping', () => {
  const doses = [
    dose({ day: '2026-12-02', status: 'given' }),
    dose({ id: '2', day: '2026-12-02', status: 'given' }),
    dose({ id: '3', day: '2026-12-02', status: 'refused', exception: 'Refused' }),
    dose({ id: '4', day: '2026-12-02', status: 'not_charted' }),
    dose({ id: '5', day: '2026-12-03', status: 'not_charted' }),
    dose({ id: '6', day: '2026-12-03', status: 'given', resident: 'Ben Okoro', recordId: 'r2' }),
  ]
  const byDay = buildCompletionReport(doses, { groupBy: 'day', text: '' }, '2026-12-03')
  assert.deepEqual(byDay.rows.map((r) => r.cells), [['Dec 3, 2026', 2, 1, 0, 0, 1, 100], ['Dec 2, 2026', 4, 2, 1, 1, 0, 75]])
  assert.equal(byDay.rows[1].tone, 'high')
  assert.deepEqual(byDay.totals, ['Total', 6, 3, 1, 1, 1, 80])
  assert.equal(byDay.summaries![0].value, '80%')
  const byResident = buildCompletionReport(doses, { groupBy: 'resident', text: '' }, '2026-12-03')
  assert.deepEqual(byResident.rows.map((r) => r.cells[0]), ['Ana Ruiz', 'Ben Okoro'])
  assert.equal(buildCompletionReport(doses, { groupBy: 'medication', text: '' }, '2026-12-03').rows.length, 1)
})

test('PRN report: only charted doses by default, every PRN line on request; given without a note is amber', () => {
  const doses = [dose({ prn: true, status: 'given', administeredAt: '12/02/2026 3:10PM', quantity: '1.0', sig: 'Administer 1 as needed. Follow up after 30 minutes.' }), dose({ id: 'n', prn: true, status: 'given', administeredAt: '12/02/2026 5:00PM', notes: 'Effective' }), dose({ id: 'u', prn: true, status: 'not_charted' }), dose({ id: 's', prn: false, status: 'given' })]
  const used = buildPrnReport(doses, { text: '' })
  assert.equal(used.rows.length, 2)
  assert.deepEqual(used.rows.map((r) => r.tone), ['warn', undefined])
  assert.equal(used.rows[0].cells[7], 'after 30 minutes')
  assert.equal(used.summaries![0].sub, '1 more are on the MAR but were not used')
  assert.equal(buildPrnReport(doses, { text: '', show: 'all' }).rows.length, 3)
})

test('controlled substances: summary by medication with quantities, or each dose', () => {
  const doses = [dose({ medication: 'Lortab (C2)', controlled: 'C2', status: 'given', quantity: '2.0' }), dose({ id: 'b', medication: 'Lortab (C2)', controlled: 'C2', status: 'given', quantity: '1.0' }), dose({ id: 'c', medication: 'Lortab (C2)', controlled: 'C2', status: 'refused', exception: 'Refused' }), dose({ id: 'd', medication: 'Lortab (C2)', controlled: 'C2', status: 'not_charted' }), dose({ id: 'e', medication: 'Aspirin' })]
  const s = buildControlledReport(doses, { view: 'summary', text: '' })
  assert.deepEqual(s.rows.map((r) => r.cells), [['Ana Ruiz', 'Lortab (C2)', 'C2', 4, 2, 3, 1, 1]])
  assert.deepEqual(s.totals, ['Total', null, null, 4, 2, 3, 1, 1])
  const each = buildControlledReport(doses, { view: 'doses', text: '' })
  assert.equal(each.rows.length, 4)
  assert.deepEqual(each.rows.map((r) => r.tone), [undefined, undefined, 'warn', 'high'])
})

test('medication list: one line per resident medication with its times in clock order; controlled and PRN typed', () => {
  const doses = [dose({ sched: '8:00 PM' }), dose({ id: 'b', sched: '8:00 AM' }), dose({ id: 'c', medication: 'Lortab (C2)', controlled: 'C2', sig: 'as needed', prn: true, sched: null }), dose({ id: 'd', medication: 'Tylenol', sig: 'Administer 1 as needed', prn: true })]
  const r = buildMedListReport(doses, { text: '' })
  assert.deepEqual(r.rows.map((x) => [x.cells[2], x.cells[6], x.cells[7]]), [['Aspirin', '8:00 AM, 8:00 PM', 'Scheduled'], ['Lortab (C2)', '—', 'Controlled C2'], ['Tylenol', '8:00 AM', 'When needed']])
})

test('date ranges are checked: both dates, in order, and no more than a month', () => {
  assert.deepEqual(checkRange('2026-12-01', '2026-12-03'), { from: '2026-12-01', to: '2026-12-03' })
  assert.throws(() => checkRange('', '2026-12-03'), /From and a To/)
  assert.throws(() => checkRange('2026-12-03', '2026-12-01'), /before the From/)
  assert.throws(() => checkRange('2026-10-01', '2026-12-03'), /up to 31 days/)
  assert.doesNotThrow(() => checkRange('2026-12-01', '2026-12-31'))
})

// ================================================================ community reports

const room = (over: Record<string, unknown>) => ({ key: 'k', roomName: '101', residentNames: [], residentTopIds: [], numberOfBeds: 1, openBeds: 1, residentsInRoomCount: 0, roomAvailable: true, ...over }) as never

test('census: beds in use, open beds, physical occupancy, filters and the in-a-room-but-not-a-resident note', () => {
  const rooms = [room({ roomName: '101', residentNames: ['A'], openBeds: 0 }), room({ roomName: '102', numberOfBeds: 2, openBeds: 1, residentNames: ['B'] }), room({ roomName: '103' }), room({ roomName: '104', roomAvailable: false, residentNames: ['C'], numberOfBeds: 1, openBeds: null })]
  assert.equal(occupiedBeds(rooms[0]), 1)
  assert.equal(occupiedBeds(rooms[3]), 1, 'with no open-bed count, the people listed are used')
  const r = buildCensusReport(rooms, { show: 'all' }, [{ name: 'Mary Sample', room: '103' }])
  assert.deepEqual(r.summaries!.map((s) => s.value), ['60%', '2', '3', '4', '—'])
  assert.deepEqual(r.rows.map((x) => x.cells[5]), ['Full', 'Open bed', 'Open bed', 'Full'], 'a room with no free bed is Full, not "Not available"')
  assert.equal(buildCensusReport(rooms, { show: 'open' }, []).rows.length, 2)
  assert.equal(buildCensusReport(rooms, { show: 'occupied' }, []).rows.length, 3)
  assert.match(r.notes!.join(' '), /Mary Sample \(room 103\)/)
})

const billing = (name: string, room: string, recurring: Array<[string, number]>, ancillary: Array<[string, number]>) =>
  ({ key: name, residentTopId: `ws-${name}`, roomName: room, residentName: name, activeRecurringCharges: recurring.map(([chargeName, cost]) => ({ residentTopId: `ws-${name}`, chargeName, cost, active: true })), ancillaryCharges: ancillary.map(([chargeName, cost]) => ({ residentTopId: `ws-${name}`, date: '', chargeName, cost })), total: [...recurring, ...ancillary].reduce((s, [, c]) => s + c, 0) }) as never

test('rent roll: recurring, ancillary and total per resident in room order, with totals; no recurring charges flagged', () => {
  const r = buildRentRollReport([billing('Ben', '10', [['Rent', 4000]], [['Laundry', 25]]), billing('Ana', '2', [['Rent', 3500], ['Care level 2', 800]], []), billing('Cy', '3', [], [])])
  assert.deepEqual(r.rows.map((x) => x.cells[0]), ['2', '3', '10'])
  assert.deepEqual(r.rows[0].cells.slice(3), [4300, 0, 4300])
  assert.deepEqual(r.totals, ['Total', null, null, 8300, 25, 8325])
  assert.equal(r.rows[1].tone, 'warn')
  assert.equal(r.rows[0].href, '/residents/ws-Ana')
  assert.equal(r.summaries![3].value, '$2,775')
})

test('census: a room taken out of the count is left out of every figure and named in the notes; rooms with no value still count; market rate adds up', () => {
  const rooms = [
    room({ roomName: '101', residentNames: ['A'], openBeds: 0, marketRate: 4000 }),
    room({ roomName: '102', numberOfBeds: 2, openBeds: 2, countsInCensus: true, marketRate: 6000 }),
    room({ roomName: '103', numberOfBeds: 2, openBeds: 2, countsInCensus: false, outOfCountReason: 'Renovation or repair', outOfCountSince: '2026-12-01', outOfCountExpectedBack: '2027-01-15' }),
  ]
  const r = buildCensusReport(rooms, { show: 'all' }, [])
  assert.deepEqual(r.rows.map((x) => x.cells[0]), ['101', '102'])
  assert.deepEqual(r.summaries!.map((s) => s.value), ['33.3%', '2', '1', '2', '$10,000', '1'])
  assert.equal(r.summaries![5].sub, '2 beds out of the count')
  assert.deepEqual(r.totals, ['Total', 3, 1, 2, null, null, 10000])
  assert.match(r.notes!.join(' '), /Not counted: 103 \(Renovation or repair, since 12\/01\/2026, expected back 01\/15\/2027\)/)
  const withPerson = buildCensusReport([room({ roomName: '9', countsInCensus: false, residentNames: ['Z'] })], { show: 'all' }, [])
  assert.match(withPerson.notes!.join(' '), /Residents are listed in rooms that are not counted: 9/)
})

test('occupancy & revenue: market rate against billing by room, financial occupancy, vacancy loss, and rooms with no rate kept out of the money figures', () => {
  const rooms = [
    room({ key: 'a', roomName: '101', classification: 'Assisted Living', numberOfBeds: 1, openBeds: 0, residentNames: ['A'], marketRate: 4000 }),
    room({ key: 'b', roomName: '102', classification: 'Assisted Living', numberOfBeds: 1, openBeds: 1, marketRate: 4000 }),
    room({ key: 'c', roomName: '103', classification: 'Memory Care', numberOfBeds: 2, openBeds: 1, residentNames: ['B'], marketRate: 6000 }),
    room({ key: 'd', roomName: '104', classification: 'Memory Care', numberOfBeds: 1, openBeds: 0, residentNames: ['C'] }),
    room({ key: 'e', roomName: '105', classification: 'Assisted Living', numberOfBeds: 1, openBeds: 1, marketRate: 5000, countsInCensus: false }),
  ]
  const bills = [billing('A', '101', [['Rent', 3600]], []), billing('B', '103', [['Rent', 5000], ['Care', 500]], []), billing('C', '104', [['Rent', 7000]], [])].map((b, i) => ({ ...(b as object), roomKey: ['a', 'c', 'd'][i] })) as never
  const r = buildOccupancyRevenueReport(rooms, bills, { care: 'all' })
  assert.deepEqual(r.rows.map((x) => x.cells[0]), ['101', '102', '103', '104'], 'the room taken out of the count is not here')
  assert.deepEqual(r.rows[0].cells, ['101', 'Assisted Living', 1, 1, 4000, 3600, 90, 400])
  assert.deepEqual(r.rows[1].cells, ['102', 'Assisted Living', 1, 0, 4000, 0, 0, 4000])
  assert.deepEqual(r.rows[2].cells, ['103', 'Memory Care', 2, 1, 6000, 5500, (5500 / 6000) * 100, 500])
  assert.deepEqual(r.rows[3].cells, ['104', 'Memory Care', 1, 1, null, 7000, null, null])
  assert.equal(r.rows[3].tone, 'warn')
  // money figures use only the three rooms with a rate: potential 14,000, billed 9,100, loss 4,900
  assert.deepEqual(r.summaries!.map((s) => s.value), ['5', '60%', '$14,000', '$9,100', '65%', '$4,900', '$3,500', '1'])
  assert.deepEqual(r.totals, ['Total', null, 5, 3, 14000, 16100, 65, 4900])
  const memory = buildOccupancyRevenueReport(rooms, bills, { care: 'Memory Care' })
  assert.deepEqual(memory.rows.map((x) => x.cells[0]), ['103', '104'])
  assert.equal(memory.summaries![0].value, '3')
  assert.equal(buildOccupancyRevenueReport([], [], { care: 'all' }).summaries![1].value, '—')
})

test('occupancy & revenue and the rate and room reports are registered in Community Reports; the huddle reports live under Morning Huddle', () => {
  assert.ok(findReport('community', 'occupancy-revenue'))
  assert.equal(findReport('community', 'huddle-actions'), undefined)
  assert.equal(findReport('community', 'huddle-log'), undefined)
  assert.ok(findReport('community', 'room-rate-history'))
  assert.ok(findReport('community', 'room-changes'))
  assert.equal(REPORT_GROUPS.find((g) => g.id === 'community')!.reports.length, 8)
})

test('revenue by charge: totals, residents billed, average and share, largest first', () => {
  const r = buildRevenueReport([billing('Ana', '1', [['Rent', 3000], ['Care level', 1000]], [['Laundry', 20]]), billing('Ben', '2', [['Rent', 3000]], [])])
  assert.deepEqual(r.rows.map((x) => x.cells.slice(0, 5)), [['Rent', 'Recurring', 2, 6000, 3000], ['Care level', 'Recurring', 1, 1000, 1000], ['Laundry', 'Ancillary', 1, 20, 20]])
  assert.equal(Math.round(Number(r.rows[0].cells[5]) * 10) / 10, 85.5)
  assert.deepEqual(r.totals, ['Total', null, null, 7020, null, 100])
  assert.equal(r.summaries![2].value, 'Rent')
})

test('length of stay: longest first, average and median, buckets, residents with no admission counted', () => {
  const adm = (dateTime: string) => profile({ admissions: [{ dateTime, admissionType: 'Admission' }, { dateTime: '12/01/2026 9:00AM', admissionType: 'Re-Admission' }] })
  const facts = [fact('New', { profile: adm('11/20/2026 9:00AM') }), fact('Mid', { profile: adm('03/01/2026 9:00AM') }), fact('Long', { profile: adm('06/01/2020 9:00AM') }), fact('Nothing'), fact('Gone', { former: true, profile: adm('01/01/2010 9:00AM') })]
  const r = buildLengthOfStayReport(facts, NOW)
  assert.deepEqual(r.rows.map((x) => x.cells[0]), ['Long', 'Mid', 'New'])
  assert.equal(r.rows[0].cells[3], daysBetween(new Date(2020, 5, 1), NOW))
  const labels = Object.fromEntries(r.summaries!.map((s) => [s.label, s.value]))
  assert.equal(labels['Under 3 months'], '1')
  assert.equal(labels['3 to 12 months'], '1')
  assert.equal(labels['3 years or more'], '1')
  assert.equal(labels['No admission on file'], '1')
})

test('move-ins by month: admissions and re-admissions in the chosen year with a running total', () => {
  const adm = (dateTime: string, admissionType: string) => ({ dateTime, admissionType })
  const facts = [fact('A', { profile: profile({ admissions: [adm('03/05/2026 9:00AM', 'Admission'), adm('09/01/2025 9:00AM', 'Admission')] }) }), fact('B', { profile: profile({ admissions: [adm('03/20/2026 9:00AM', 'Admission'), adm('12/01/2026 9:00AM', 'Re-Admission'), adm('12/02/2026 9:00AM', 'Pending Resident')] }) }), fact('C', { former: true, profile: profile({ admissions: [adm('03/28/2026 9:00AM', 'Admission')] }) })]
  const r = buildMoveInsReport(facts, '2026')
  assert.equal(r.rows.length, 12)
  assert.deepEqual(r.rows[2].cells, ['March 2026', 3, 0, 3, 3])
  assert.deepEqual(r.rows[11].cells, ['December 2026', 0, 1, 1, 4])
  assert.deepEqual(r.totals, ['Total', 3, 1, 4, null])
  assert.deepEqual([r.summaries![0].value, r.summaries![1].value], ['4', 'March'])
  assert.equal(buildMoveInsReport(facts, '2025').summaries![0].value, '1')
})

console.log(`\n${passed} passed`)
