// Tests for the eMAR sign-off (no PIN): the signature record, the witness list and the note that goes on the dose.
//
// Run from `villas-manager-dashboard`:
//   node_modules/.bin/rolldown tests/emarSignoff.test.ts --format cjs --platform node --file "$TEMP/emarSignoff.test.cjs" && node "$TEMP/emarSignoff.test.cjs"

import assert from 'node:assert/strict'
import { buildAttestationNote } from '../src/lib/emarData.ts'
import { ATTESTATION_TEXT, ATTESTATION_VERSION, DEMO_DEVICE_ID, getSignedInStaff, getWitnessOptions, makeSignature, WITNESS_ATTESTATION_TEXT } from '../src/lib/placeholders/signatures.ts'

let passed = 0
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (err) {
    console.error(`FAIL  ${name}\n      ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}

async function main() {
  console.log('eMAR sign-off')

  await test('a signature records who, credential, when, a unique id, the device and the wording version, with no PIN', () => {
    const staff = getSignedInStaff()
    const a = makeSignature(staff, 'Nov 24, 2026 at 8:12 AM')
    const b = makeSignature(staff, 'Nov 24, 2026 at 8:13 AM')
    assert.equal(a.fullName, staff.fullName)
    assert.equal(a.credential, staff.credential)
    assert.equal(a.signedAt, 'Nov 24, 2026 at 8:12 AM')
    assert.equal(a.method, 'Confirmed')
    assert.equal(a.deviceId, DEMO_DEVICE_ID)
    assert.equal(a.attestationVersion, ATTESTATION_VERSION)
    assert.match(a.signatureId, /^ES-\d{6}$/)
    assert.notEqual(a.signatureId, b.signatureId)
    assert.equal(JSON.stringify(a).includes('demoPin'), false)
  })

  await test('the wording was bumped and never mentions a PIN', () => {
    assert.notEqual(ATTESTATION_VERSION, 'v1')
    assert.match(ATTESTATION_TEXT, /selecting Sign/)
    assert.match(WITNESS_ATTESTATION_TEXT, /selecting Witness/)
    assert.doesNotMatch(ATTESTATION_TEXT, /PIN/i)
    assert.doesNotMatch(WITNESS_ATTESTATION_TEXT, /PIN/i)
  })

  await test('the witness has to be someone other than the signer', () => {
    const staff = getSignedInStaff()
    const options = getWitnessOptions(staff.staffId)
    assert.ok(options.length > 0)
    assert.ok(options.every((s) => s.staffId !== staff.staffId))
  })

  await test('the dose note names the signer and witness with their signature ids and says confirmed, not PIN verified', () => {
    const staff = getSignedInStaff()
    const witness = getWitnessOptions(staff.staffId)[0]
    const sig = makeSignature(staff, 'Nov 24, 2026 at 8:12 AM')
    const wit = makeSignature(witness, 'Nov 24, 2026 at 8:13 AM')
    const note = buildAttestationNote('Given', sig, wit)
    assert.match(note, new RegExp(`signed by ${staff.fullName}, ${staff.credential} at Nov 24, 2026 at 8:12 AM \\(confirmed, ID ${sig.signatureId}\\)`))
    assert.match(note, new RegExp(`Witnessed by ${witness.fullName}, ${witness.credential} at Nov 24, 2026 at 8:13 AM \\(ID ${wit.signatureId}\\)`))
    assert.doesNotMatch(note, /PIN/i)
    assert.doesNotMatch(buildAttestationNote('Given', sig), /Witnessed/)
  })

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
}

void main()
