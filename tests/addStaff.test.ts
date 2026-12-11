// Tests for adding a new staff member (src/lib/addStaff.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/addStaff.test.ts --format cjs --platform node --file "$TEMP/addStaff.test.cjs" && node "$TEMP/addStaff.test.cjs"

import assert from 'node:assert/strict'
import { BLANK_STAFF, employmentValues, formatPhone, POSITIONS, recordInput, STATUS_ACTIVE, usDate, usMoney, validateNewStaff } from '../src/lib/addStaff.ts'
import type { NewStaff } from '../src/lib/addStaff.ts'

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

const good: NewStaff = { ...BLANK_STAFF, firstName: ' Jordan ', lastName: 'Former', position: 'CNA', employmentType: 'Part-Time', hireDate: '2022-03-14', hourlyRate: '19.5' }

test('a complete form has no errors', () => {
  assert.deepEqual(validateNewStaff(good, []), {})
})

test('name, position and hire date are required; the rest is optional', () => {
  const e = validateNewStaff({ ...BLANK_STAFF }, [])
  assert.deepEqual(Object.keys(e).sort(), ['firstName', 'hireDate', 'lastName', 'position'])
})

test('bad email, phone, date and rate are each named', () => {
  const e = validateNewStaff({ ...good, email: 'jordan@', mobilePhone: '555-12', hireDate: '2022-02-31', hourlyRate: 'lots', emergencyPhone: '12' }, [])
  assert.deepEqual(Object.keys(e).sort(), ['email', 'emergencyPhone', 'hireDate', 'hourlyRate', 'mobilePhone'])
})

test('a position or employment type that is not on the list is refused', () => {
  assert.ok(validateNewStaff({ ...good, position: 'Wizard' }, []).position)
  assert.ok(validateNewStaff({ ...good, employmentType: 'Volunteer' }, []).employmentType)
})

test('the same name as someone already on file is refused unless the box is selected', () => {
  const e = validateNewStaff(good, ['jordan former', 'Ana Ruiz'])
  assert.match(e.allowDuplicate ?? '', /Jordan Former is already on the staff list/)
  assert.deepEqual(validateNewStaff({ ...good, allowDuplicate: true }, ['Jordan Former']), {})
})

test('phones are tidied to (406) 555-0123 and dates and money use the platform formats', () => {
  assert.equal(formatPhone('4065550123'), '(406) 555-0123')
  assert.equal(formatPhone('1-406-555-0123'), '(406) 555-0123')
  assert.equal(formatPhone('555-12'), '555-12')
  assert.equal(usDate('2022-03-14'), '03/14/2022')
  assert.equal(usMoney('22'), '$22.00')
  assert.equal(usMoney('$1,234.5'), '$1234.50')
})

test('the record is created as a Staff record in the unit with a trimmed name and email on its base entry', () => {
  const r = recordInput({ ...good, email: ' jordan.former@example.com ' }, '111000___148502')
  assert.equal(r.entityType, '1000003__FID_individualRecordType')
  assert.deepEqual(r.categories, [{ topId: '1000003__FID_staff' }])
  assert.deepEqual(r.parents, [{ topId: '111000___148502' }])
  assert.equal(r.displayName, 'Jordan Former')
  assert.deepEqual(r.fieldValues, { '1000101___185143': 'Jordan', '1000101___185144': 'Former', '1000101___185146': 'jordan.former@example.com' })
  assert.ok(!('1000101___185146' in recordInput(good, 'u').fieldValues))
})

test('the employment values start the person Active and use option ids for position and FLSA', () => {
  const v = employmentValues({ ...good, mobilePhone: '4065550123', department: 'Care staff', onSchedule: false })
  assert.equal(v['1000101___185205'], 'Part-Time')
  assert.equal(v['1000101___2061481'], POSITIONS.find((p) => p.name === 'CNA')!.id)
  assert.equal(v['1000101___185206'], '03/14/2022')
  assert.equal(v['1000101___3758670'], STATUS_ACTIVE)
  assert.equal(v['1000101___2109068'], false)
  assert.equal(v['1000101___185212'], '$19.50')
  assert.equal(v['1000101___3758671'], '1000013___1313988')
  assert.equal(v['1000101___3759429'], '(406) 555-0123')
  assert.equal(v['1000101___3758672'], 'Care staff')
  assert.ok(!('1000101___3758673' in v), 'blank optional fields are not sent')
})

test('every position has a distinct option id', () => {
  assert.equal(new Set(POSITIONS.map((p) => p.id)).size, POSITIONS.length)
  assert.equal(POSITIONS.length, 24)
})

console.log(`\n${passed} passed`)
