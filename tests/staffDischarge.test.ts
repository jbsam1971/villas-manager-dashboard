// Tests for discharging and reinstating staff (src/lib/staffDischarge.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/staffDischarge.test.ts --format cjs --platform node --file "$TEMP/staffDischarge.test.cjs" && node "$TEMP/staffDischarge.test.cjs"

import assert from 'node:assert/strict'
import { dischargeValues, reinstateValues, STATUS_TERMINATED, validateDischarge } from '../src/lib/staffDischarge.ts'
import { STATUS_ACTIVE } from '../src/lib/addStaff.ts'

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

test('a last day and a reason are required, and the last day cannot be before the hire date', () => {
  assert.equal(validateDischarge('2026-12-01', 'Moved away', '2022-03-14'), null)
  assert.match(validateDischarge('', 'Moved away', null) ?? '', /last day/i)
  assert.match(validateDischarge('2026-02-31', 'Moved away', null) ?? '', /not valid/)
  assert.match(validateDischarge('2026-13-01', 'Moved away', null) ?? '', /not valid/)
  assert.match(validateDischarge('2022-01-01', 'Moved away', '2022-03-14') ?? '', /before the hire date/)
  assert.match(validateDischarge('2026-12-01', '   ', null) ?? '', /reason/i)
})

test('discharging saves Terminated, the last day (MM/DD/YYYY) and the trimmed reason', () => {
  assert.deepEqual(dischargeValues('2026-12-01', ' Moved away '), {
    '1000101___3758670': STATUS_TERMINATED,
    '1000101___185207': '12/01/2026',
    '1000101___3758679': 'Moved away',
  })
})

test('reinstating makes them Active again and clears the last day and the reason', () => {
  assert.deepEqual(reinstateValues(), { '1000101___3758670': STATUS_ACTIVE, '1000101___185207': '', '1000101___3758679': '' })
})

console.log(`\n${passed} passed`)
