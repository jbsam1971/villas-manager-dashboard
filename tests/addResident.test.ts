// Tests for adding a new resident (src/lib/addResident.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/addResident.test.ts --format cjs --platform node --file "$TEMP/addResident.test.cjs" && node "$TEMP/addResident.test.cjs"

import assert from 'node:assert/strict'
import { admissionValues, BLANK_RESIDENT, plainName, recordName, residentInfoValues, residentRecordInput, usDateTime, validateNewResident } from '../src/lib/addResident.ts'
import type { NewResident } from '../src/lib/addResident.ts'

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

const TODAY = '2026-12-03'
const good: NewResident = { ...BLANK_RESIDENT, firstName: ' Eleanor ', lastName: 'Harbor', admissionDate: '2026-12-01', admissionTime: '14:05' }

test('a complete form has no errors', () => {
  assert.deepEqual(validateNewResident(good, [], TODAY), {})
})

test('name and move-in date are required; the rest is optional', () => {
  assert.deepEqual(Object.keys(validateNewResident({ ...BLANK_RESIDENT }, [], TODAY)).sort(), ['admissionDate', 'firstName', 'lastName'])
})

test('birth date and move-in date are checked: valid, not in the future, move-in not before birth', () => {
  assert.ok(validateNewResident({ ...good, birthDate: '1930-02-31' }, [], TODAY).birthDate)
  assert.match(validateNewResident({ ...good, birthDate: '2027-01-01' }, [], TODAY).birthDate ?? '', /future/)
  assert.match(validateNewResident({ ...good, birthDate: '2026-12-02' }, [], TODAY).admissionDate ?? '', /before the birth date/)
  assert.ok(validateNewResident({ ...good, admissionDate: '2026-13-01' }, [], TODAY).admissionDate)
  assert.deepEqual(validateNewResident({ ...good, birthDate: '1931-05-02' }, [], TODAY), {})
})

test('a resident already on file with the same name is refused unless the box is selected', () => {
  const e = validateNewResident(good, ['harbor, eleanor', 'Doe, John'], TODAY)
  assert.match(e.allowDuplicate ?? '', /Eleanor Harbor is already on the resident list/)
  assert.deepEqual(validateNewResident({ ...good, allowDuplicate: true }, ['Harbor, Eleanor'], TODAY), {})
})

test('the record is named "Last, First" and shown as "First Last"', () => {
  assert.equal(recordName(good), 'Harbor, Eleanor')
  assert.equal(plainName('Harbor, Eleanor'), 'Eleanor Harbor')
  assert.equal(plainName('Madonna'), 'Madonna')
})

test('the record is created as a Lead in the unit (the admission makes them a Resident) with the name on its base entry', () => {
  const r = residentRecordInput(good, '111000___148502')
  assert.deepEqual(r.categories, [{ topId: '1000003__FID_Lead' }], 'created as a Lead: the admission makes them a Resident')
  assert.deepEqual(r.parents, [{ topId: '111000___148502' }])
  assert.equal(r.displayName, 'Harbor, Eleanor')
  assert.deepEqual(r.fieldValues, { '1000101___185143': 'Eleanor', '1000101___185144': 'Harbor' })
})

test('only the filled-in Resident Information values are sent, gender by option id and dates as MM/DD/YYYY', () => {
  assert.deepEqual(residentInfoValues(good), {})
  const v = residentInfoValues({ ...good, birthDate: '1931-05-02', gender: 'Female', maritalStatus: 'Widowed', religion: ' Lutheran ', hospital: 'St. Vincent' })
  assert.deepEqual(v, {
    '1000101__SID_PERSONALINFO-BIRTHDATE': '05/02/1931',
    '1000101__GID_2820159': '1000013___340077',
    '1000101__GID_186500': 'Widowed',
    '1000101__GID_186505': 'Lutheran',
    '1000101__GID_190718': 'St. Vincent',
  })
})

test('the admission is an "Admission" entry with the platform date-time format', () => {
  assert.equal(usDateTime('2026-12-03', '14:05'), '12/03/2026 2:05PM')
  assert.equal(usDateTime('2026-12-03', '00:30'), '12/03/2026 12:30AM')
  assert.equal(usDateTime('2026-12-03', '12:00'), '12/03/2026 12:00PM')
  assert.deepEqual(admissionValues(good), { '1000101__GID_2203211': '12/01/2026 2:05PM', '1000101__GID_2203232': '1000013___672273' })
})

console.log(`\n${passed} passed`)
