// Tests for the date wording on the resident record (src/lib/dateText.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/dateText.test.ts --format cjs --platform node --file "$TEMP/dateText.v1.test.cjs" && node "$TEMP/dateText.v1.test.cjs"

import assert from 'node:assert/strict'
import { agoText, friendlyDates, hasEnded, vitalsFreshness } from '../src/lib/dateText.ts'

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

test('a platform date reads like the Timeline', () => {
  assert.equal(friendlyDates('06/11/2018'), 'Jun 11, 2018')
  assert.equal(friendlyDates('1/2/2018'), 'Jan 2, 2018')
})

test('a date with a time keeps the time, written like the Timeline', () => {
  assert.equal(friendlyDates('04/11/2017 2:27PM'), 'Apr 11, 2017 · 2:27PM')
  assert.equal(friendlyDates('04/11/2017 8:58 AM'), 'Apr 11, 2017 · 8:58AM')
  assert.equal(friendlyDates('04/11/2017 14:05'), 'Apr 11, 2017 · 2:05PM')
  assert.equal(friendlyDates('04/11/2017 0:30'), 'Apr 11, 2017 · 12:30AM')
})

test('dates inside a longer sentence are changed and the rest is left alone', () => {
  assert.equal(friendlyDates('Start: 06/11/2018 · End: 07/01/2018'), 'Start: Jun 11, 2018 · End: Jul 1, 2018')
  assert.equal(friendlyDates('Blood Pressure: 165/87'), 'Blood Pressure: 165/87')
})

test('something that is not a real date is left exactly as it was', () => {
  assert.equal(friendlyDates('13/45/2018'), '13/45/2018')
  assert.equal(friendlyDates('Apr 14, 2023'), 'Apr 14, 2023')
  assert.equal(friendlyDates(''), '')
})

test('nothing in, nothing out', () => {
  assert.equal(friendlyDates(null), null)
  assert.equal(friendlyDates(undefined), null)
})

test('how long ago is in plain words', () => {
  assert.equal(agoText(0), 'today')
  assert.equal(agoText(1), 'yesterday')
  assert.equal(agoText(12), '12 days ago')
  assert.equal(agoText(150), '5 months ago')
  assert.equal(agoText(3500), '9 years ago')
})

test('recent vital signs are not flagged', () => {
  const f = vitalsFreshness('12/05/2026 9:00AM', '2026-12-08')
  assert.equal(f.stale, false)
  assert.equal(f.text, 'Taken Dec 5, 2026 · 9:00AM · 3 days ago')
})

test('old vital signs are flagged with how old they are', () => {
  const f = vitalsFreshness('04/11/2017 2:27PM', '2026-12-08')
  assert.equal(f.stale, true)
  assert.equal(f.text, 'Taken Apr 11, 2017 · 2:27PM · 9 years ago')
})

test('thirty days is still fine, thirty-one is not', () => {
  assert.equal(vitalsFreshness('11/08/2026', '2026-12-08').stale, false)
  assert.equal(vitalsFreshness('11/07/2026', '2026-12-08').stale, true)
})

test('a reading with no readable date is flagged, never treated as fresh', () => {
  assert.equal(vitalsFreshness(null, '2026-12-08').stale, true)
  assert.equal(vitalsFreshness(null, '2026-12-08').text, 'Date taken not recorded')
  assert.equal(vitalsFreshness('sometime', '2026-12-08').stale, true)
})

test('an end date has come when it is today or earlier', () => {
  assert.equal(hasEnded('12/08/2026', '2026-12-08'), true)
  assert.equal(hasEnded('12/07/2026', '2026-12-08'), true)
  assert.equal(hasEnded('12/09/2026', '2026-12-08'), false)
})

test('no end date, or one that cannot be read, is not ended', () => {
  assert.equal(hasEnded(null, '2026-12-08'), false)
  assert.equal(hasEnded('', '2026-12-08'), false)
  assert.equal(hasEnded('someday', '2026-12-08'), false)
})

console.log(`\n${passed} passed`)
