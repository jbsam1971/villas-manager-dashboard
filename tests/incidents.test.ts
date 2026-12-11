// Tests for the incident rules (src/lib/incidents.ts) and how an Incident Report entry is read (src/lib/incidentData.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/incidents.test.ts --format cjs --platform node --file "$TEMP/incidents.test.cjs" && node "$TEMP/incidents.test.cjs"

import assert from 'node:assert/strict'
import { daysOpen, fallsHeatmap, fallsPer1000, incidentsHref, inRange, isClosed, isFall, openTooLong, parseUsDateTime, stateReport, stateReportsDue, statusOf, viewOf, waitingFor } from '../src/lib/incidents.ts'
import type { Incident } from '../src/lib/incidents.ts'
import { toIncident } from '../src/lib/incidentData.ts'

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

const NOW = new Date(2026, 11, 11, 12, 0) // Fri Dec 11 2026, noon
const inc = (p: Partial<Incident>): Incident => ({ id: 'i', recordId: 'r', at: null, types: [], where: [], description: '', critical: false, reportedAt: null, nurseSigned: false, adminSigned: false, resident: null, ...p })
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000)

test('platform date-times are read as local times, with or without a time of day', () => {
  assert.equal(parseUsDateTime('01/29/2019 9:53AM')!.getHours(), 9)
  assert.equal(parseUsDateTime('01/29/2019 12:15PM')!.getHours(), 12)
  assert.equal(parseUsDateTime('01/29/2019 12:15AM')!.getHours(), 0)
  assert.equal(parseUsDateTime('03/22/2017 11:00 PM')!.getHours(), 23)
  assert.equal(parseUsDateTime('12/15/2016')!.getDate(), 15)
  assert.equal(parseUsDateTime(''), null)
  assert.equal(parseUsDateTime('soon'), null)
})

test('closed only when both the nurse and the administrator have signed', () => {
  assert.equal(isClosed(inc({ nurseSigned: true, adminSigned: true })), true)
  assert.equal(isClosed(inc({ nurseSigned: true })), false)
  assert.deepEqual(waitingFor(inc({ nurseSigned: true })), ['administrator'])
  assert.deepEqual(waitingFor(inc({})), ['nurse', 'administrator'])
})

test('open over 72 hours: not closed and older than 72 hours, oldest first', () => {
  const list = [
    inc({ id: 'young', at: hoursAgo(70) }),
    inc({ id: 'old', at: hoursAgo(200), nurseSigned: true }),
    inc({ id: 'older', at: hoursAgo(300) }),
    inc({ id: 'closed', at: hoursAgo(500), nurseSigned: true, adminSigned: true }),
  ]
  assert.deepEqual(openTooLong(list, NOW).map((i) => i.id), ['older', 'old'])
  assert.equal(daysOpen(list[2], NOW), 12)
})

test('state report: only critical incidents; due the community’s hours after the incident; done once a reported time is filled in', () => {
  assert.equal(stateReport(inc({ at: hoursAgo(1) }), NOW, 24), null)
  const due = stateReport(inc({ critical: true, at: hoursAgo(10) }), NOW, 24)!
  assert.equal(due.reported, false)
  assert.equal(due.overdue, false)
  assert.equal(due.dueAt!.getTime(), hoursAgo(-14).getTime())
  assert.equal(stateReport(inc({ critical: true, at: hoursAgo(30) }), NOW, 24)!.overdue, true)
  assert.equal(stateReport(inc({ critical: true, at: hoursAgo(30) }), NOW, 48)!.overdue, false)
  assert.equal(stateReport(inc({ critical: true, at: hoursAgo(30), reportedAt: hoursAgo(5) }), NOW, 24)!.reported, true)
  const list = stateReportsDue([inc({ id: 'b', critical: true, at: hoursAgo(5) }), inc({ id: 'a', critical: true, at: hoursAgo(50) }), inc({ id: 'x', critical: true, at: hoursAgo(5), reportedAt: NOW })], NOW, 24)
  assert.deepEqual(list.map((x) => x.incident.id), ['a', 'b'])
})

test('the status line puts the state report first, then the 72-hour limit, then missing signatures', () => {
  assert.match(statusOf(inc({ critical: true, at: hoursAgo(30) }), NOW, 24).text, /^State report overdue/)
  assert.equal(statusOf(inc({ critical: true, at: hoursAgo(3) }), NOW, 24).tone, 'med')
  assert.equal(statusOf(inc({ at: hoursAgo(100) }), NOW, 24).text, 'Open 4 days · needs nurse and administrator signature')
  assert.equal(statusOf(inc({ at: hoursAgo(5), nurseSigned: true }), NOW, 24).text, 'Needs administrator signature')
  assert.deepEqual(statusOf(inc({ at: hoursAgo(500), nurseSigned: true, adminSigned: true }), NOW, 24), { text: 'Closed', tone: 'done' })
})

test('dates: on or between the chosen days; undated incidents only when no dates are chosen', () => {
  const list = [inc({ id: 'a', at: new Date(2026, 11, 1, 23, 30) }), inc({ id: 'b', at: new Date(2026, 11, 8, 0, 5) }), inc({ id: 'u' })]
  assert.deepEqual(inRange(list, '2026-12-01', '2026-12-07').map((i) => i.id), ['a'])
  assert.deepEqual(inRange(list, '2026-12-02', '').map((i) => i.id), ['b'])
  assert.deepEqual(inRange(list, '', '').map((i) => i.id), ['a', 'b', 'u'])
})

test('falls: any incident type starting with "Fall"; heat map by weekday and 4-hour block; plain insight', () => {
  assert.equal(isFall(inc({ types: ['Resident Injury', 'Fall'] })), true)
  assert.equal(isFall(inc({ types: ['Fall with injury'] })), true)
  assert.equal(isFall(inc({ types: ['Wandering'] })), false)
  const falls = [inc({ at: new Date(2026, 11, 7, 5, 0) }), inc({ at: new Date(2026, 11, 7, 6, 59) }), inc({ at: new Date(2026, 11, 13, 22, 0) }), inc({})]
  const h = fallsHeatmap(falls)
  assert.equal(h.rows[0].day, 'Mon')
  assert.equal(h.rows[0].cells[1], 2)
  assert.equal(h.rows[6].cells[5], 1)
  assert.equal(h.total, 4)
  assert.equal(h.undated, 1)
  assert.match(h.insight, /Mon between 4–8a \(2 of 4\)/)
  assert.equal(fallsHeatmap([]).insight, 'No falls in these dates.')
  assert.equal(fallsPer1000(3, 2700), 1.1)
  assert.equal(fallsPer1000(1, 0), null)
})

test('the Incidents page views and their addresses', () => {
  const list = [inc({ id: 'f', types: ['Fall'], at: hoursAgo(1) }), inc({ id: 'o', at: hoursAgo(100) }), inc({ id: 's', critical: true, at: hoursAgo(2), nurseSigned: true, adminSigned: true })]
  assert.deepEqual(viewOf(list, 'falls', NOW, 24).map((i) => i.id), ['f'])
  assert.deepEqual(viewOf(list, 'open', NOW, 24).map((i) => i.id), ['o'])
  assert.deepEqual(viewOf(list, 'state', NOW, 24).map((i) => i.id), ['s'])
  assert.deepEqual(viewOf(list, 'all', NOW, 24).map((i) => i.id), ['f', 's', 'o'])
  assert.equal(incidentsHref('all'), '/incidents')
  assert.equal(incidentsHref('falls', '2026-09-13', '2026-12-11'), '/incidents?view=falls&from=2026-09-13&to=2026-12-11')
})

test('reading an entry: option names, signatures, critical Yes, reported time', () => {
  const opt = (n: string) => ({ topId: 'x', id: 'x', displayName: n })
  const i = toIncident(
    'e1',
    'r1',
    [
      { name: 'Date/Time', value: null, valueAsString: '10/03/2016 11:00AM' },
      { name: 'Incident Type (Multi)', value: [opt('<FONT>Fall</FONT>'), opt('Resident Injury')], valueAsString: 'x' },
      { name: 'Where', value: [opt('Hall')], valueAsString: 'x' },
      { name: 'Critical Incident Report', value: opt('Yes'), valueAsString: 'x' },
      { name: 'Nurse Signature', value: null, valueAsString: '<nurse A>, 10/31/2016 2:45:57PM PDT' },
      { name: 'Administrator Signature', value: null, valueAsString: null },
    ] as never,
    null,
  )
  assert.deepEqual(i.types, ['Fall', 'Resident Injury'])
  assert.deepEqual(i.where, ['Hall'])
  assert.equal(i.critical, true)
  assert.equal(i.nurseSigned, true)
  assert.equal(i.adminSigned, false)
  assert.equal(i.reportedAt, null)
  assert.equal(i.at!.getFullYear(), 2016)
})

console.log(`\n${passed} passed`)
