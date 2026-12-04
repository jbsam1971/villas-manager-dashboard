// Tests for room history as date ranges (src/lib/roomTimeline.ts) and its reports (src/lib/reports/roomHistoryReports.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/roomTimeline.test.ts --format cjs --platform node --file "$TEMP/roomTimeline.test.cjs" && node "$TEMP/roomTimeline.test.cjs"

import assert from 'node:assert/strict'
import { bedRanges, bedsFromText, dayBefore, effectiveDay, kindOf, mismatch, outOfCountRanges, overlaps, rangeDays, rateFromText, rateRanges } from '../src/lib/roomTimeline.ts'
import type { LogLike } from '../src/lib/roomTimeline.ts'
import { buildRateHistoryReport, buildRoomChangesReport } from '../src/lib/reports/roomHistoryReports.ts'
import { logValues, LOG_FIELD, LOG_CHANGED_BY } from '../src/lib/roomRules.ts'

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

let n = 0
const row = (over: Partial<LogLike>): LogLike => ({ id: `l${++n}`, roomName: '101', roomEntryId: 'R101', changedAt: '12/04/2026 9:00AM', recordedMs: 1_000 + n, effective: '12/04/2026', changeType: 'Market rate changed', oldValue: '', newValue: '', changedBy: 'Jennifer', note: '', ...over })
const rate = (effective: string, from: string, to: string, over: Partial<LogLike> = {}) => row({ changeType: 'Market rate changed', effective, oldValue: from, newValue: to, ...over })
const added = (effective: string, text: string) => row({ changeType: 'Room added', effective, oldValue: '', newValue: text })

test('the log’s text is read back: rates, beds, and the kind of change', () => {
  assert.equal(rateFromText('$4,000.00'), 4000)
  assert.equal(rateFromText('$1,250.50 a month'), 1250.5)
  assert.equal(rateFromText('not set'), null)
  assert.equal(bedsFromText('3 beds'), 3)
  assert.equal(bedsFromText('1 bed, Memory Care, $5,000.00 a month'), 1)
  assert.equal(bedsFromText('not set'), null)
  assert.equal(kindOf('Market rate changed'), 'rate')
  assert.equal(kindOf('Taken out of count'), 'out')
  assert.equal(kindOf('Something else'), 'other')
  assert.equal(effectiveDay({ effective: '07/01/2026', changedAt: '12/04/2026 9:00AM' }), '2026-07-01')
  assert.equal(effectiveDay({ effective: '', changedAt: '12/04/2026 9:00AM' }), '2026-12-04', 'no effective day: the day it was recorded')
})

test('a room added with a rate, then two rate changes, makes three date ranges that meet end to start', () => {
  const rs = rateRanges([added('2026-01-01'.replace(/(\d+)-(\d+)-(\d+)/, '$2/$3/$1'), '2 beds, Assisted Living, $4,000.00 a month'), rate('07/01/2026', '$4,000.00', '$4,200.00'), rate('10/15/2026', '$4,200.00', '$4,500.00')])
  assert.deepEqual(rs.map((r) => [r.value, r.from, r.to]), [
    [4000, '2026-01-01', '2026-06-30'],
    [4200, '2026-07-01', '2026-10-14'],
    [4500, '2026-10-15', null],
  ])
})

test('a rate set before the history began starts "before records began"', () => {
  const rs = rateRanges([rate('07/01/2026', '$4,000.00', '$4,200.00')])
  assert.deepEqual(rs.map((r) => [r.value, r.from, r.to]), [
    [4000, null, '2026-06-30'],
    [4200, '2026-07-01', null],
  ])
})

test('a change typed in late still lands in the right place, because ranges follow the effective day', () => {
  const rs = rateRanges([
    rate('10/15/2026', '$4,200.00', '$4,500.00', { recordedMs: 10 }),
    rate('07/01/2026', '$4,000.00', '$4,200.00', { recordedMs: 20 }),
  ])
  assert.deepEqual(rs.map((r) => [r.value, r.from, r.to]), [
    [4000, null, '2026-06-30'],
    [4200, '2026-07-01', '2026-10-14'],
    [4500, '2026-10-15', null],
  ])
})

test('two changes on the same day leave only the later one; clearing the rate is a range with no rate', () => {
  const rs = rateRanges([rate('07/01/2026', '$4,000.00', '$4,100.00', { recordedMs: 1 }), rate('07/01/2026', '$4,100.00', '$4,200.00', { recordedMs: 2 }), rate('09/01/2026', '$4,200.00', 'not set')])
  assert.deepEqual(rs.map((r) => [r.value, r.from, r.to]), [
    [4000, null, '2026-06-30'],
    [4200, '2026-07-01', '2026-08-31'],
    [null, '2026-09-01', null],
  ])
})

test('each range keeps who made the change, when it was recorded, and the note', () => {
  const rs = rateRanges([rate('07/01/2026', '$4,000.00', '$4,200.00', { changedBy: 'Dana', changedAt: '06/20/2026 2:00PM', note: 'Yearly increase' })])
  assert.equal(rs[1].changedBy, 'Dana')
  assert.equal(rs[1].recorded, '06/20/2026 2:00PM')
  assert.equal(rs[1].note, 'Yearly increase')
})

test('beds follow the same ranges', () => {
  const rs = bedRanges([added('01/01/2026', '2 beds, Assisted Living'), row({ changeType: 'Beds changed', effective: '03/01/2026', oldValue: '2 beds', newValue: '1 bed' })])
  assert.deepEqual(rs.map((r) => [r.value, r.from, r.to]), [
    [2, '2026-01-01', '2026-02-28'],
    [1, '2026-03-01', null],
  ])
})

test('time out of the count: when it started, when it ended, and why; a room still out has no end', () => {
  const out = (eff: string, reason: string) => row({ changeType: 'Taken out of count', effective: eff, oldValue: 'Counted', newValue: `Not counted: ${reason}` })
  const back = (eff: string) => row({ changeType: 'Put back in count', effective: eff, oldValue: 'Not counted', newValue: 'Counted' })
  const rs = outOfCountRanges([out('03/01/2026', 'Renovation or repair'), back('03/21/2026'), out('11/01/2026', 'Model or show room, expected back 01/01/2027')])
  assert.deepEqual(rs.map((r) => [r.from, r.to, r.detail]), [
    ['2026-03-01', '2026-03-20', 'Renovation or repair'],
    ['2026-11-01', null, 'Model or show room, expected back 01/01/2027'],
  ])
  assert.deepEqual(outOfCountRanges([]), [])
})

test('days a range lasted: both ends count, no start has no length, no end runs to today', () => {
  assert.equal(rangeDays('2026-07-01', '2026-07-31', '2026-12-04'), 31)
  assert.equal(rangeDays('2026-07-01', null, '2026-07-10'), 10)
  assert.equal(rangeDays(null, '2026-06-30', '2026-12-04'), null)
  assert.equal(dayBefore('2026-03-01'), '2026-02-28')
})

test('a range overlaps the days asked for when any of its days fall inside; an open question matches all', () => {
  assert.equal(overlaps('2026-07-01', '2026-08-31', '2026-08-15', '2026-09-30'), true)
  assert.equal(overlaps('2026-07-01', '2026-08-31', '2026-09-01', ''), false)
  assert.equal(overlaps('2026-07-01', null, '2026-12-01', ''), true)
  assert.equal(overlaps(null, '2026-06-30', '', '2026-05-01'), true)
  assert.equal(overlaps('2026-07-01', '2026-08-31', '', '2026-06-30'), false)
  assert.equal(overlaps('2026-07-01', '2026-08-31', '', ''), true)
})

test('a change made in BlueStep itself shows as a mismatch with what the room says now', () => {
  const rs = rateRanges([rate('07/01/2026', '$4,000.00', '$4,200.00')])
  assert.equal(mismatch(rs, 4200), null)
  assert.deepEqual(mismatch(rs, 4300), { last: 4200 })
  assert.equal(mismatch([], 4300), null, 'no history: nothing to compare')
})

const ROOMS = [
  { id: 'R101', roomName: '101', marketRate: 4200 },
  { id: 'R102', roomName: '102', marketRate: 3000 },
  { id: 'R103', roomName: '103', marketRate: null },
]

test('the market rate report: a room’s ranges, a room with no history, and a room changed outside the dashboard', () => {
  const log = [rate('07/01/2026', '$4,000.00', '$4,200.00'), rate('08/01/2026', '$2,000.00', '$2,500.00', { roomEntryId: 'R102', roomName: '102' })]
  const r = buildRateHistoryReport(log, ROOMS, { room: 'all', from: '', to: '' }, '2026-12-04')
  const cells = r.rows.map((x) => `${x.cells[0]}|${x.cells[1]}|${x.cells[2]}|${x.cells[3]}`)
  assert.deepEqual(cells, [
    '101|4000|Before records began|Jun 30, 2026',
    '101|4200|Jul 1, 2026|Now',
    '102|2000|Before records began|Jul 31, 2026',
    '102|2500|Aug 1, 2026|Now',
    '102|3000|Not recorded|Now',
  ])
  assert.equal(r.rows[4].tone, 'warn', 'room 102 shows $3,000 now but the history ends at $2,500')
  assert.equal(r.rows[1].cells[4], 157, 'Jul 1 to Dec 4 inclusive')
  assert.equal(r.summaries.find((s) => s.label === 'Rate changes')?.value, '2')
  assert.equal(r.summaries.find((s) => s.label === 'Changed outside the dashboard')?.value, '1')
  assert.ok(r.rows.every((x) => x.cells.length === r.columns.length))
})

test('the market rate report: one room, a date range, and a room with a rate but no history', () => {
  const log = [rate('07/01/2026', '$4,000.00', '$4,200.00')]
  const one = buildRateHistoryReport(log, ROOMS, { room: 'R101', from: '2026-08-01', to: '' }, '2026-12-04')
  assert.deepEqual(one.rows.map((x) => x.cells[1]), [4200], 'the older range ended before August')
  const none = buildRateHistoryReport([], ROOMS, { room: 'all', from: '', to: '' }, '2026-12-04')
  assert.deepEqual(none.rows.map((x) => `${x.cells[0]}|${x.cells[1]}`), ['101|4200', '102|3000'], 'room 103 has no rate and no history, so no row')
})

test('the change history report: newest first, filtered by room, kind and effective day', () => {
  const log = [
    row({ recordedMs: 1, roomName: '101', roomEntryId: 'R101', changeType: 'Market rate changed', effective: '07/01/2026', oldValue: '$4,000.00', newValue: '$4,200.00' }),
    row({ recordedMs: 3, roomName: '102', roomEntryId: 'R102', changeType: 'Beds changed', effective: '09/01/2026', oldValue: '2 beds', newValue: '1 bed' }),
    row({ recordedMs: 2, roomName: '101', roomEntryId: 'R101', changeType: 'Taken out of count', effective: '08/01/2026', oldValue: 'Counted', newValue: 'Not counted: Renovation or repair' }),
  ]
  const all = buildRoomChangesReport(log, { room: 'all', type: 'all', from: '', to: '' })
  assert.deepEqual(all.rows.map((x) => x.cells[2]), ['Beds changed', 'Taken out of count', 'Market rate changed'])
  assert.equal(buildRoomChangesReport(log, { room: 'R101', type: 'all', from: '', to: '' }).rows.length, 2)
  assert.equal(buildRoomChangesReport(log, { room: 'all', type: 'rate', from: '', to: '' }).rows.length, 1)
  assert.equal(buildRoomChangesReport(log, { room: 'all', type: 'all', from: '2026-08-15', to: '' }).rows.length, 1)
  assert.equal(all.summaries.find((s) => s.label === 'Rooms changed')?.value, '2')
  assert.ok(all.rows.every((x) => x.cells.length === all.columns.length))
})

test('a change is logged under the signed-in person’s name, or the dashboard’s own name when it is not known', () => {
  const base = { roomName: '101', roomEntryId: 'R101', kind: 'rate' as const, changedAt: '12/04/2026 9:00AM', effective: '2026-12-04', oldValue: '$1.00', newValue: '$2.00', note: '' }
  assert.equal(logValues({ ...base, changedBy: ' Jennifer Samoska ' })[LOG_FIELD.changedBy], 'Jennifer Samoska')
  assert.equal(logValues(base)[LOG_FIELD.changedBy], LOG_CHANGED_BY)
  assert.equal(logValues({ ...base, changedBy: '  ' })[LOG_FIELD.changedBy], LOG_CHANGED_BY)
})

console.log(`\n${passed} passed`)
