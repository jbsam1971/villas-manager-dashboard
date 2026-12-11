// Tests for hospital transfers (src/lib/transfers.ts) and how the entries are read (src/lib/transferData.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/transfers.test.ts --format cjs --platform node --file "$TEMP/transfers.test.cjs" && node "$TEMP/transfers.test.cjs"

import assert from 'node:assert/strict'
import { buildTransfers, dateFromValue, daysOut, outcomeText, stillOut, transferCounts, transfersHref, transfersInRange, transferView } from '../src/lib/transfers.ts'
import type { AdmissionEntry, MoveEntry } from '../src/lib/transfers.ts'
import { toAdmission, toMove } from '../src/lib/transferData.ts'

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

const NOW = new Date(2026, 11, 11, 12, 0)
const d = (m: number, day: number, h = 10) => new Date(2026, m, day, h, 0)
const move = (id: string, recordId: string, at: Date | null, type: string): MoveEntry => ({ id, recordId, at, type, reason: '', destination: '' })
const adm = (id: string, recordId: string, at: Date | null, type = 'Re-Admission'): AdmissionEntry => ({ id, recordId, at, type })

test('platform date values have 0-based months', () => {
  const x = dateFromValue({ year: 2026, month: 11, dayOfMonth: 4, hourOfDay: 12, minute: 0, second: 0 })!
  assert.equal(x.getMonth(), 11)
  assert.equal(x.getDate(), 4)
  assert.equal(x.getHours(), 12)
  assert.equal(dateFromValue(null), null)
  assert.equal(dateFromValue('12/04/2026'), null)
})

test('only Medical Transfer entries are hospital transfers; a later admission means returned', () => {
  const list = buildTransfers(
    [move('t1', 'A', d(10, 20), 'Medical Transfer'), move('x', 'A', d(10, 1), 'Internal Transfer'), move('y', 'B', d(10, 2), 'Temporary Leave')],
    [adm('old', 'A', d(9, 1), 'Admission'), adm('back', 'A', d(10, 24))],
  )
  assert.equal(list.length, 1)
  assert.equal(list[0].outcome, 'returned')
  assert.equal(list[0].outcomeAt!.getDate(), 24)
  assert.equal(daysOut(list[0], NOW), 4)
})

test('no return yet = still out (days counted to now); a move-out or death first = did not return', () => {
  const list = buildTransfers(
    [move('t1', 'A', d(11, 8), 'Medical Transfer'), move('t2', 'B', d(10, 1), 'Medical Transfer'), move('gone', 'B', d(10, 9), 'Deceased')],
    [adm('pending', 'A', d(11, 9), 'Pending Resident'), adm('other', 'C', d(11, 9))],
    () => null,
    NOW,
  )
  const a = list.find((t) => t.move.id === 't1')!
  const b = list.find((t) => t.move.id === 't2')!
  assert.equal(a.outcome, 'out')
  assert.equal(daysOut(a, NOW), 3)
  assert.equal(outcomeText(a, NOW).text, 'Still out (3 days)')
  assert.equal(b.outcome, 'left')
  assert.match(outcomeText(b, NOW).text, /^Did not return · moved out Nov 9, 2026/)
  assert.deepEqual(list.map((t) => t.move.id), ['t1', 't2'])
})

test('after 30 days with nothing entered: "no return recorded", not still out', () => {
  const [t] = buildTransfers([move('t', 'A', d(9, 1), 'Medical Transfer')], [], () => null, NOW)
  assert.equal(t.outcome, 'unrecorded')
  assert.equal(daysOut(t, NOW), null)
  assert.equal(outcomeText(t, NOW).text, 'No return recorded · check the record')
  assert.equal(stillOut([t]).length, 0)
  assert.equal(transferCounts([t]).unrecorded, 1)
})

test('a return before a later move-out still counts as returned', () => {
  const [t] = buildTransfers([move('t', 'A', d(9, 1), 'Medical Transfer'), move('m', 'A', d(10, 1), 'Move Out/Discharge')], [adm('r', 'A', d(9, 3))])
  assert.equal(t.outcome, 'returned')
})

test('counts, dates, still-out list (longest first), views and addresses', () => {
  const list = buildTransfers(
    [move('a', 'A', d(11, 1), 'Medical Transfer'), move('b', 'B', d(11, 5), 'Medical Transfer'), move('c', 'C', d(8, 1), 'Medical Transfer')],
    [adm('rb', 'B', d(11, 7))],
    () => null,
    NOW,
  )
  assert.deepEqual(transferCounts(transfersInRange(list, '2026-11-11', '2026-12-11')), { sentOut: 2, returned: 1, stillOut: 1, didNotReturn: 0, unrecorded: 0 })
  assert.deepEqual(stillOut(list).map((t) => t.move.id), ['a'])
  assert.equal(list.find((t) => t.move.id === 'c')!.outcome, 'unrecorded')
  assert.deepEqual(transferView(list, 'returned').map((t) => t.move.id), ['b'])
  assert.equal(transfersHref('all'), '/transfers')
  assert.equal(transfersHref('out', '2026-11-11', ''), '/transfers?view=out&from=2026-11-11')
})

test('reading entries: type choice name, dates from date values', () => {
  const m = toMove('e', 'r', [
    { name: 'Date', value: { year: 2013, month: 11, dayOfMonth: 12, hourOfDay: 12, minute: 22, second: 0 }, valueAsString: null },
    { name: 'Type Move/Trans', value: { topId: 'x', id: 'x', displayName: 'Medical Transfer' }, valueAsString: null },
    { name: 'Reasons', value: null, valueAsString: 'Short of breath' },
  ] as never)
  assert.equal(m.type, 'Medical Transfer')
  assert.equal(m.at!.getFullYear(), 2013)
  assert.equal(m.reason, 'Short of breath')
  const a = toAdmission('e', 'r', [{ name: 'Admission Type', value: { topId: 'x', id: 'x', displayName: 'Re-Admission' }, valueAsString: null }] as never)
  assert.equal(a.type, 'Re-Admission')
  assert.equal(a.at, null)
})

console.log(`\n${passed} passed`)
