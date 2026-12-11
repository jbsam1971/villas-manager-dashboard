// Tests for the community's rules and goals on the Settings page (src/lib/communitySettings.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/communitySettings.test.ts --format cjs --platform node --file "$TEMP/communitySettings.test.cjs" && node "$TEMP/communitySettings.test.cjs"

import assert from 'node:assert/strict'
import { EMPTY_SETTINGS, parseSettings, readNumber, settingErrors, settingInputs, settingValues, SETTINGS, stateHours } from '../src/lib/communitySettings.ts'
import type { SettingKey } from '../src/lib/communitySettings.ts'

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

const blank = Object.fromEntries(SETTINGS.map((s) => [s.key, ''])) as Record<SettingKey, string>

test('numbers are read with commas and percent signs ignored; blank is not set', () => {
  assert.equal(readNumber('1,234.5'), 1234.5)
  assert.equal(readNumber('93%'), 93)
  assert.equal(readNumber(''), null)
  assert.equal(readNumber(null), null)
  assert.equal(readNumber('abc'), null)
})

test('the state deadline falls back to 24 hours when blank', () => {
  assert.equal(stateHours(EMPTY_SETTINGS), 24)
  assert.equal(stateHours({ ...EMPTY_SETTINGS, stateReportHours: 2 }), 2)
})

test('saved values are read by field name', () => {
  const s = parseSettings([
    { name: 'State Report Hours', value: 48, valueAsString: '48' },
    { name: 'Occupancy Budget Pct', value: null, valueAsString: '93.0' },
    { name: 'Overtime Goal Pct', value: null, valueAsString: '' },
  ] as never)
  assert.equal(s.stateReportHours, 48)
  assert.equal(s.occupancyBudget, 93)
  assert.equal(s.overtimeGoal, null)
  assert.equal(s.fallsGoal, null)
})

test('checks: blank is fine; hours and days are whole numbers; each has a sensible range', () => {
  assert.deepEqual(settingErrors(blank), {})
  const e = settingErrors({ ...blank, stateReportHours: '1.5', occupancyBudget: '120', medPassGoal: 'lots', fallsGoal: '6.5' })
  assert.equal(e.stateReportHours, 'Use a whole number.')
  assert.equal(e.occupancyBudget, 'Use a number from 0 to 100.')
  assert.equal(e.medPassGoal, 'Type a number, or leave it blank.')
  assert.equal(e.fallsGoal, undefined)
})

test('every box is sent, blank ones cleared, by platform field id; and shown back as typed', () => {
  const v = settingValues({ ...blank, stateReportHours: ' 24 ', careHoursBudget: '2.90' })
  assert.equal(v['1000101___4760413'], '24')
  assert.equal(v['1000101___4760418'], '2.9')
  assert.equal(v['1000101___4760419'], '')
  assert.equal(Object.keys(v).length, 7)
  assert.equal(settingInputs({ ...EMPTY_SETTINGS, fallsGoal: 7 }).fallsGoal, '7')
})

console.log(`\n${passed} passed`)
