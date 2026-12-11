// Tests for the room rules (src/lib/roomRules.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/rooms.test.ts --format cjs --platform node --file "$TEMP/rooms.test.cjs" && node "$TEMP/rooms.test.cjs"

import assert from 'node:assert/strict'
import {
  backInCountValues,
  BLANK_ROOM,
  CHANGE_TYPE,
  countsInCensus,
  isoToPlatformDate,
  LOG_FIELD,
  logValues,
  newRoomValues,
  outOfCountValues,
  parseRate,
  platformDateToIso,
  platformMoney,
  ROOM_FIELD,
  validateBackInCount,
  validateBeds,
  validateEffectiveDay,
  validateNewRoom,
  validateOutOfCount,
  validateRate,
} from '../src/lib/roomRules.ts'
import type { NewRoom } from '../src/lib/roomRules.ts'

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

const good: NewRoom = { ...BLANK_ROOM, name: ' 201 ', beds: '2', classification: 'Assisted Living', marketRate: '$4,500' }

test('money and dates convert both ways, and nonsense is refused', () => {
  assert.equal(parseRate('$1,250.50'), 1250.5)
  assert.equal(parseRate('1250'), 1250)
  assert.equal(parseRate(' 0 '), 0)
  for (const bad of ['', 'abc', '-5', '12.345', '1e3', '999999']) assert.equal(parseRate(bad), null, bad)
  assert.equal(platformMoney(4500), '$4,500.00')
  assert.equal(platformMoney(1250.5), '$1,250.50')
  assert.equal(isoToPlatformDate('2026-12-04'), '12/04/2026')
  assert.equal(isoToPlatformDate('12/04/2026'), '')
  assert.equal(platformDateToIso('12/04/2026'), '2026-12-04')
  assert.equal(platformDateToIso('1/5/2027 9:00AM'), '2027-01-05')
  assert.equal(platformDateToIso(''), '')
  assert.equal(platformDateToIso(null), '')
})

test('a room with no value for "counts" still counts; only an explicit No takes it out', () => {
  assert.equal(countsInCensus(null), true)
  assert.equal(countsInCensus(undefined), true)
  assert.equal(countsInCensus(true), true)
  assert.equal(countsInCensus(false), false)
})

test('a new room needs a name, 1 to 20 beds and a care type; the market rate is optional but must be a real amount', () => {
  assert.deepEqual(validateNewRoom(good, []), {})
  assert.deepEqual(Object.keys(validateNewRoom({ ...BLANK_ROOM, beds: '' }, [])).sort(), ['beds', 'classification', 'name'])
  for (const beds of ['0', '21', '1.5', 'two', '-1']) assert.ok(validateNewRoom({ ...good, beds }, []).beds, beds)
  assert.ok(validateNewRoom({ ...good, marketRate: 'lots' }, []).marketRate)
  assert.deepEqual(validateNewRoom({ ...good, marketRate: '' }, []), {})
})

test('a room name already on file is refused unless the box is selected (ignoring case and spaces)', () => {
  assert.match(validateNewRoom(good, ['201']).allowDuplicate ?? '', /"201" is already on file/)
  assert.deepEqual(validateNewRoom({ ...good, allowDuplicate: true }, ['201']), {})
})

test('a new room is saved counting, with the money as the platform writes it and the care type by option id', () => {
  const v = newRoomValues({ ...good, notes: ' corner room ' })
  assert.equal(v[ROOM_FIELD.name], '201')
  assert.equal(v[ROOM_FIELD.beds], 2)
  assert.equal(v[ROOM_FIELD.countsInCensus], true)
  assert.equal(v[ROOM_FIELD.marketRate], '$4,500.00')
  assert.equal(v[ROOM_FIELD.classification], '1000013___696955')
  assert.equal(v[ROOM_FIELD.notes], 'corner room')
  const bare = newRoomValues({ ...good, marketRate: '', notes: '' })
  assert.ok(!(ROOM_FIELD.marketRate in bare) && !(ROOM_FIELD.notes in bare))
})

test('the rate can be cleared (blank) but not set to nonsense', () => {
  assert.equal(validateRate(''), null)
  assert.equal(validateRate('4,500'), null)
  assert.ok(validateRate('abc'))
})

test('beds: a whole number from 1 to 20, never below the residents living there', () => {
  assert.equal(validateBeds('3', { residentsInRoomCount: 2 }), null)
  assert.equal(validateBeds('2', { residentsInRoomCount: 2 }), null)
  assert.match(validateBeds('1', { residentsInRoomCount: 2 }) ?? '', /2 residents live in this room now/)
  assert.match(validateBeds('1', { residentsInRoomCount: 2 }) ?? '', /Move a resident first/)
  assert.equal(validateBeds('1', { residentsInRoomCount: null }), null)
  for (const bad of ['', '0', '21', '1.5', 'x']) assert.ok(validateBeds(bad, { residentsInRoomCount: 0 }), bad)
})

test('taking a room out of the count needs an empty room, a reason and a start date; the expected date cannot come first', () => {
  const o = { reason: 'Renovation or repair', since: '2026-12-01', expectedBack: '2027-01-15', note: '' }
  assert.deepEqual(validateOutOfCount(o, { residentsInRoomCount: 0 }), {})
  assert.deepEqual(validateOutOfCount({ ...o, expectedBack: '' }, { residentsInRoomCount: 0 }), {})
  assert.ok(validateOutOfCount(o, { residentsInRoomCount: 1 }).room)
  assert.ok(validateOutOfCount({ ...o, reason: '' }, { residentsInRoomCount: 0 }).reason)
  assert.ok(validateOutOfCount({ ...o, since: '' }, { residentsInRoomCount: 0 }).since)
  assert.ok(validateOutOfCount({ ...o, since: '2026-02-30' }, { residentsInRoomCount: 0 }).since, 'a date that does not exist is refused')
  assert.match(validateOutOfCount({ ...o, expectedBack: '2026-11-01' }, { residentsInRoomCount: 0 }).expectedBack ?? '', /cannot be before/)
  assert.equal(validateBackInCount('2026-12-04'), null)
  assert.ok(validateBackInCount(''))
})

test('out-of-count and back-in-count values: flag, reason by option id, dates; going back clears the reason and dates', () => {
  const out = outOfCountValues({ reason: 'Model or show room', since: '2026-12-01', expectedBack: '', note: '' })
  assert.deepEqual(out, {
    [ROOM_FIELD.countsInCensus]: false,
    [ROOM_FIELD.outOfCountReason]: '1000013___2314887',
    [ROOM_FIELD.outOfCountSince]: '12/01/2026',
    [ROOM_FIELD.expectedBack]: '',
  })
  assert.equal(outOfCountValues({ reason: 'Other', since: '2026-12-01', expectedBack: '2027-02-01', note: '' })[ROOM_FIELD.expectedBack], '02/01/2027')
  assert.deepEqual(backInCountValues(), { [ROOM_FIELD.countsInCensus]: true, [ROOM_FIELD.outOfCountReason]: '', [ROOM_FIELD.outOfCountSince]: '', [ROOM_FIELD.expectedBack]: '' })
})

test('a change-log row carries the room, the change type by option id, old and new values; blank dates and notes are left out', () => {
  const v = logValues({ roomName: '201', roomEntryId: 'e1', kind: 'rate', changedAt: '12/04/2026 9:00AM', effective: '2026-12-04', oldValue: '$4,000.00', newValue: '$4,500.00', note: ' annual increase ' })
  assert.equal(v[LOG_FIELD.room], '201')
  assert.equal(v[LOG_FIELD.roomEntryId], 'e1')
  assert.equal(v[LOG_FIELD.changeType], CHANGE_TYPE.rate.id)
  assert.equal(v[LOG_FIELD.effectiveDate], '12/04/2026')
  assert.equal(v[LOG_FIELD.note], 'annual increase')
  assert.equal(v[LOG_FIELD.oldValue], '$4,000.00')
  const bare = logValues({ roomName: '201', roomEntryId: 'e1', kind: 'added', changedAt: 'x', effective: '', oldValue: '', newValue: 'y', note: '' })
  assert.ok(!(LOG_FIELD.effectiveDate in bare) && !(LOG_FIELD.note in bare))
})

test('a change’s effective day is a real date, today or earlier, never later (it applies the moment it is saved)', () => {
  assert.equal(validateEffectiveDay('2026-12-04', '2026-12-04'), null)
  assert.equal(validateEffectiveDay('2026-11-01', '2026-12-04'), null, 'a change typed in late')
  assert.ok(validateEffectiveDay('2026-12-05', '2026-12-04'))
  assert.ok(validateEffectiveDay('', '2026-12-04'))
  assert.ok(validateEffectiveDay('2026-02-31', '2026-12-04'))
})

console.log(`\n${passed} passed`)
