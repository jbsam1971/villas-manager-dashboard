// Tests for the one-form room edit (src/lib/roomEdit.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/roomEdit.test.ts --format cjs --platform node --file "$TEMP/roomEdit.v1.test.cjs" && node "$TEMP/roomEdit.v1.test.cjs"

import assert from 'node:assert/strict'
import { planRoomEdit, stepText } from '../src/lib/roomEdit.ts'
import type { RoomEditInputs } from '../src/lib/roomEdit.ts'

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
const room = { marketRate: 3000 as number | null, numberOfBeds: 2 as number | null, countsInCensus: true, residentsInRoomCount: 1 as number | null }
const same: RoomEditInputs = { marketRate: '3000', charged: '', beds: '2', counts: true, reason: '', expectedBack: '', effective: TODAY, note: '' }
const plan = (o: Partial<RoomEditInputs>, r = room, charged: number | null = null) => planRoomEdit(r, charged, { ...same, ...o }, TODAY)

test('touching nothing saves nothing', () => {
  const p = plan({})
  assert.deepEqual(p.steps, [])
  assert.deepEqual(p.errors, {})
})

test('only the boxes that differ are saved, in one go: market rate, rate charged, beds', () => {
  const p = plan({ marketRate: '3,200', charged: '2,500', beds: '3' }, room, 2400)
  assert.deepEqual(p.steps, [{ kind: 'market', rate: 3200 }, { kind: 'charged', rate: 2500 }, { kind: 'beds', beds: 3 }])
  assert.deepEqual(p.errors, {})
})

test('a rate charged that matches what is charged now, or is left blank, saves nothing', () => {
  assert.deepEqual(plan({ charged: '2,500' }, room, 2500).steps, [])
  assert.deepEqual(plan({ charged: '' }, room, 2500).steps, [])
})

test('a blank market rate clears it; a bad one is refused with a plain message', () => {
  assert.deepEqual(plan({ marketRate: '' }).steps, [{ kind: 'market', rate: null }])
  assert.ok(plan({ marketRate: 'lots' }).errors.marketRate)
  assert.ok(plan({ charged: 'abc' }).errors.charged)
})

test('beds cannot go below the people living there', () => {
  assert.ok(plan({ beds: '0' }).errors.beds)
  assert.ok(plan({ beds: '1' }, { ...room, residentsInRoomCount: 2 }).errors.beds)
})

test('taking a room out of the count needs a reason and nobody living there; putting it back needs nothing more', () => {
  const empty = { ...room, residentsInRoomCount: 0 }
  assert.ok(plan({ counts: false }, empty).errors.reason, 'a reason is needed')
  assert.ok(plan({ counts: false, reason: 'Renovation or repair' }).errors.counts, 'someone lives there')
  assert.deepEqual(plan({ counts: false, reason: 'Renovation or repair' }, empty).steps, [{ kind: 'out' }])
  assert.deepEqual(plan({ counts: true }, { ...empty, countsInCensus: false }).steps, [{ kind: 'back' }])
  assert.deepEqual(plan({ counts: false }, { ...empty, countsInCensus: false }).steps, [], 'already not counted')
})

test('a later start date is fine for a planned rate charged, but not for changes that apply as soon as they are saved', () => {
  assert.deepEqual(plan({ charged: '2,700', effective: '2027-01-01' }, room, 2500).errors, {})
  assert.ok(plan({ charged: '2,700', beds: '3', effective: '2027-01-01' }, room, 2500).errors.effective)
  assert.ok(plan({ charged: '2,700', effective: 'nope' }, room, 2500).errors.effective)
  assert.deepEqual(plan({ beds: '3', effective: '2026-11-01' }).errors, {}, 'an earlier date records a change made earlier')
})

test('each saved step reads as a plain sentence', () => {
  assert.equal(stepText({ kind: 'market', rate: 3200 }), 'market rate is now $3,200.00')
  assert.equal(stepText({ kind: 'charged', rate: 2500 }), 'rate charged is now $2,500.00')
  assert.equal(stepText({ kind: 'beds', beds: 1 }), 'the room now has 1 bed')
})

console.log(`\n${passed} passed`)
