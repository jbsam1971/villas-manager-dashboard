// Tests for adding a new provider (src/lib/addProvider.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/addProvider.test.ts --format cjs --platform node --file "$TEMP/addProvider.test.cjs" && node "$TEMP/addProvider.test.cjs"

import assert from 'node:assert/strict'
import { BLANK_PROVIDER, formatPhone, PROVIDER_TYPES, providerContactValues, providerInfoValues, providerRecordInput, recordName, STATUS_FIELD, validateNewProvider } from '../src/lib/addProvider.ts'
import type { NewProvider } from '../src/lib/addProvider.ts'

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

const good: NewProvider = { ...BLANK_PROVIDER, firstName: ' Maria ', lastName: 'Chen', providerType: 'Primary care MD' }

test('a complete form has no errors', () => {
  assert.deepEqual(validateNewProvider(good, []), {})
})

test('name and provider type are required; the rest is optional', () => {
  assert.deepEqual(Object.keys(validateNewProvider({ ...BLANK_PROVIDER }, [])).sort(), ['firstName', 'lastName', 'providerType'])
})

test('bad email, NPI, DEA, phones, zip and state are each named', () => {
  const e = validateNewProvider({ ...good, email: 'maria@', npi: '12345', dea: '1234567AB', workPhone: '555-12', cellPhone: '12', fax: 'abc', zip: '5990', state: 'Montana' }, [])
  assert.deepEqual(Object.keys(e).sort(), ['cellPhone', 'dea', 'email', 'fax', 'npi', 'state', 'workPhone', 'zip'])
  assert.deepEqual(validateNewProvider({ ...good, npi: '1234567890', dea: 'ab1234567', zip: '59901-1234', state: 'mt', workPhone: '4065550123' }, []), {})
})

test('a provider already on file with the same name is refused unless the box is selected', () => {
  assert.match(validateNewProvider(good, ['chen, maria']).allowDuplicate ?? '', /Maria Chen is already on the provider list/)
  assert.deepEqual(validateNewProvider({ ...good, allowDuplicate: true }, ['Chen, Maria']), {})
})

test('the record is created as a Provider with the name and email on its base entry', () => {
  const r = providerRecordInput({ ...good, email: ' maria.chen@example.com ' }, '111000___148502')
  assert.deepEqual(r.categories, [{ topId: '1000003___131965' }])
  assert.equal(r.entityType, '1000003__FID_individualRecordType')
  assert.equal(r.displayName, 'Chen, Maria')
  assert.deepEqual(r.fieldValues, { '1000101___185143': 'Maria', '1000101___185144': 'Chen', '1000101___185146': 'maria.chen@example.com' })
  assert.equal(recordName(good), 'Chen, Maria')
})

test('the provider starts active, with the type by option id and the numbers', () => {
  const v = providerInfoValues({ ...good, npi: '1234567890', dea: 'ab1234567' })
  assert.equal(v[STATUS_FIELD], true)
  assert.equal(v['1000101__GID_240942'], PROVIDER_TYPES.find((t) => t.name === 'Primary care MD')!.id)
  assert.equal(v['1000101___2421642'], '1234567890')
  assert.equal(v['1000101___2421667'], 'AB1234567')
  assert.ok(!('1000101___2421642' in providerInfoValues(good)))
})

test('only the filled-in contact details are saved, phones tidied and the state in capitals', () => {
  assert.deepEqual(providerContactValues(good), {})
  assert.deepEqual(providerContactValues({ ...good, organization: ' Valley Clinic ', workPhone: '4065550123', fax: '406-555-0124', address: '12 Main St', city: 'Kalispell', state: 'mt', zip: '59901' }), {
    '1000101__GID_185191': 'Valley Clinic',
    '1000101__GID_185196': '(406) 555-0123',
    '1000101__GID_185197': '(406) 555-0124',
    '1000101__GID_185192': '12 Main St',
    '1000101__GID_185193': 'Kalispell',
    '1000101__GID_185194': 'MT',
    '1000101__GID_185195': '59901',
  })
  assert.equal(formatPhone('1-406-555-0123'), '(406) 555-0123')
})

test('every provider type has a distinct option id', () => {
  assert.equal(new Set(PROVIDER_TYPES.map((t) => t.id)).size, PROVIDER_TYPES.length)
  assert.equal(PROVIDER_TYPES.length, 21)
})

console.log(`\n${passed} passed`)
