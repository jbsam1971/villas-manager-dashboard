// Test for the availability tidy-up on the employee record (src/lib/staff.ts): weekday order, repeats shown once.
import assert from 'node:assert/strict'
import { tidyAvailability } from '../src/lib/staff.ts'

const row = (day: string | null, shifts = 'Day', maxHours: number | null = 40, notes: string | null = null) => ({ day, shifts, maxHours, notes })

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

test('availability is listed Monday first through Sunday, unknown days last', () => {
  const out = tidyAvailability([row('Sunday'), row('Friday'), row(null), row('Monday'), row('Wednesday')])
  assert.deepEqual(out.map((r) => r.day), ['Monday', 'Wednesday', 'Friday', 'Sunday', null])
})

test('an identical repeated row (same day, shifts, hours and notes) shows once; a different one stays', () => {
  const out = tidyAvailability([row('Monday'), row('monday'), row('Monday', 'Evening'), row('Tuesday')])
  assert.equal(out.length, 3)
  assert.deepEqual(out.map((r) => `${r.day}:${r.shifts}`), ['Monday:Day', 'Monday:Evening', 'Tuesday:Day'])
})

console.log(`\n${passed} passed`)
