// Tests for the room revenue figures (src/lib/revenue.ts, src/lib/roomRates.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/revenue.test.ts --format cjs --platform node --file "$TEMP/revenue.v1.test.cjs" && node "$TEMP/revenue.v1.test.cjs"

import assert from 'node:assert/strict'
import { forecast, percent, revenueSnapshot, wholeMoney } from '../src/lib/revenue.ts'
import type { MoneyRoom } from '../src/lib/revenue.ts'
import { groupByRoom, parseRateSet, rateInEffect, rateValues, RATE_FIELD, validateCharged, validateStartDay } from '../src/lib/roomRates.ts'
import type { RateSet } from '../src/lib/roomRates.ts'
import { rangesFromSets } from '../src/lib/roomTimeline.ts'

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

const TODAY = '2026-12-04'
const set = (roomEntryId: string, rate: number | null, day: string, recordedMs = 0): RateSet => ({ id: `${roomEntryId}-${day}-${recordedMs}`, roomEntryId, roomName: roomEntryId, rate, day, changedAt: '', recordedMs, changedBy: '', note: '' })
const room = (id: string, market: number | null, occupied: boolean, o: Partial<MoneyRoom> = {}): MoneyRoom => ({ id, name: id, counts: true, occupied, market, expectedBack: '', ...o })

test('the rate in effect on a day is the latest one on or before it; a later row on the same day wins; future rows wait', () => {
  const sets = [set('r1', 2500, '2026-01-01'), set('r1', 2600, '2026-07-01'), set('r1', 2700, '2026-07-01', 5), set('r1', 2900, '2027-01-01')]
  assert.equal(rateInEffect(sets, '2025-12-31'), null)
  assert.equal(rateInEffect(sets, '2026-06-30')?.rate, 2500)
  assert.equal(rateInEffect(sets, '2026-07-01')?.rate, 2700)
  assert.equal(rateInEffect(sets, TODAY)?.rate, 2700)
  assert.equal(rateInEffect(sets, '2027-01-01')?.rate, 2900)
  assert.equal(rateInEffect([set('r1', null, '2026-01-01')], TODAY), null, 'a row with no usable amount is ignored')
})

test('the money picture: market 3,000 but charging 2,500 shows what could be collected against what is', () => {
  const rooms = [room('a', 3000, true), room('b', 3000, false), room('c', 4000, true)]
  const rates = groupByRoom([set('a', 2500, '2026-01-01'), set('c', 4000, '2026-01-01')])
  const s = revenueSnapshot(rooms, rates, TODAY)
  assert.equal(s.countedRooms, 3)
  assert.equal(s.occupiedRooms, 2)
  assert.equal(s.vacantRooms, 1)
  assert.equal(s.potential, 10000, 'all three rooms full at market')
  assert.equal(s.expected, 6500, 'room a at 2,500 plus room c at 4,000')
  assert.equal(s.vacancyGap, 3000, 'room b is empty')
  assert.equal(s.discountGap, 500, 'room a is charged 500 under market')
  assert.equal(s.potential, s.expected + s.vacancyGap + s.discountGap)
  assert.equal(percent(s.collectedShare), '65%')
})

test('rooms out of the count are left out; occupied rooms with no charged rate, and counted rooms with no market rate, are flagged not guessed', () => {
  const rooms = [room('a', 3000, true), room('b', null, false), room('x', 5000, false, { counts: false })]
  const s = revenueSnapshot(rooms, new Map(), TODAY)
  assert.equal(s.countedRooms, 2)
  assert.equal(s.potential, 3000)
  assert.equal(s.expected, 0)
  assert.equal(s.occupiedWithoutCharge, 1)
  assert.equal(s.countedWithoutMarket, 1)
  assert.equal(s.discountGap, 0, 'no discount is claimed without a charged rate')
  assert.equal(revenueSnapshot([], new Map(), TODAY).collectedShare, 0)
})

test('the forecast holds today’s occupancy, applies planned rate changes, and brings rooms back into the count when they are due', () => {
  const rooms = [room('a', 3000, true), room('b', 3000, false), room('c', 3500, false, { counts: false, expectedBack: '2027-02-10' })]
  const rates = groupByRoom([set('a', 2500, '2026-01-01'), set('a', 2700, '2027-01-01')])
  const f = forecast(rooms, rates, TODAY, 4)
  assert.deepEqual(f.map((m) => m.day), [TODAY, '2027-01-01', '2027-02-01', '2027-03-01'])
  assert.deepEqual(f.map((m) => m.expected), [2500, 2700, 2700, 2700])
  assert.deepEqual(f.map((m) => m.potential), [6000, 6000, 6000, 9500], 'room c is back by March but not on Feb 1')
  assert.deepEqual(f.map((m) => m.gap), [3500, 3300, 3300, 6800])
  assert.deepEqual(f.map((m) => m.countedRooms), [2, 2, 2, 3])
  assert.equal(f[0].label, 'Dec 2026')
})

test('forecast months roll over the year end', () => {
  const f = forecast([room('a', 1000, true)], new Map(), '2026-11-20', 3)
  assert.deepEqual(f.map((m) => m.day), ['2026-11-20', '2026-12-01', '2027-01-01'])
})

test('rooms out of the count are listed with the market rate they would add, and stay out of could-collect', () => {
  const rooms = [room('a', 3000, true), room('x', 3565, false, { counts: false, reason: 'Renovation or repair', expectedBack: '2027-02-10' }), room('y', null, false, { counts: false })]
  const s = revenueSnapshot(rooms, new Map(), TODAY)
  assert.equal(s.potential, 3000, 'off line rooms are not in could-collect')
  assert.equal(s.offline.length, 2)
  assert.equal(s.offlineMarket, 3565, 'a room with no market rate adds nothing')
  assert.deepEqual(s.offline[0], { id: 'x', name: 'x', market: 3565, reason: 'Renovation or repair', expectedBack: '2027-02-10' })
  assert.equal(revenueSnapshot([room('a', 1000, true)], new Map(), TODAY).offlineMarket, 0)
})

test('money reads naturally', () => {
  assert.equal(wholeMoney(12500), '$12,500')
  assert.equal(wholeMoney(-499.6), '-$500')
  assert.equal(percent(0.834), '83%')
})

test('a rate row reads back from the platform’s text, and saving one sends the room, the amount as $x.xx and the start day', () => {
  const d = [
    { name: 'Room', value: '202', valueAsString: '202' },
    { name: 'Room Entry ID', value: 'e9', valueAsString: 'e9' },
    { name: 'Rate Charged', value: 2500, valueAsString: '$2,500.00' },
    { name: 'Effective Date', value: '', valueAsString: '12/04/2026' },
    { name: 'Changed At', value: '', valueAsString: '12/04/2026 9:00AM' },
    { name: 'Changed By', value: '', valueAsString: 'Jen' },
    { name: 'Note', value: '', valueAsString: '' },
  ]
  const s = parseRateSet('row1', d)
  assert.equal(s.rate, 2500)
  assert.equal(s.day, '2026-12-04')
  assert.equal(s.roomEntryId, 'e9')
  assert.ok(s.recordedMs > 0)
  const v = rateValues({ name: '202', id: 'e9' }, '2,500', '2026-12-04', ' annual ', 'Jen', new Date(2026, 11, 4, 9, 0))
  assert.equal(v[RATE_FIELD.rate], '$2,500.00')
  assert.equal(v[RATE_FIELD.effective], '12/04/2026')
  assert.equal(v[RATE_FIELD.roomEntryId], 'e9')
  assert.equal(v[RATE_FIELD.note], 'annual')
  assert.ok(!(RATE_FIELD.note in rateValues({ name: '202', id: 'e9' }, '2500', '2026-12-04', '', 'Jen', new Date())))
  assert.throws(() => rateValues({ name: '202', id: 'e9' }, 'lots', '2026-12-04', '', 'Jen', new Date()))
})

test('the amount must be a real figure and the start day a real date (a future start is allowed)', () => {
  assert.equal(validateCharged('2,500'), null)
  assert.ok(validateCharged(''))
  assert.ok(validateCharged('abc'))
  assert.equal(validateStartDay('2027-01-01'), null)
  assert.ok(validateStartDay(''))
  assert.ok(validateStartDay('2026-02-30'))
})

test('dated settings become ranges: each runs until the next starts, the last is open, and a later entry on the same day wins', () => {
  const r = rangesFromSets([
    { day: '2026-07-01', order: 1, value: 2600, changedBy: 'a', recorded: '', note: '' },
    { day: '2026-01-01', order: 0, value: 2500, changedBy: 'a', recorded: '', note: '' },
    { day: '2026-07-01', order: 5, value: 2700, changedBy: 'b', recorded: '', note: '' },
  ])
  assert.equal(r.at(-1)?.value, 2700, 'the later entry on the same day is the one in force')
  assert.equal(r.at(-1)?.to, null, 'the last range has no end')
  assert.equal(r.length, 2, 'two rows on the same day make one range')
  assert.equal(r[0].value, 2500)
  assert.equal(r[0].from, '2026-01-01')
  assert.equal(r[0].to, '2026-06-30', 'it lasts until the day before the next one starts')
  assert.deepEqual(rangesFromSets([]), [])
})

console.log(`\n${passed} passed`)
