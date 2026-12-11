// Tests for editing resident information from the record page (src/lib/recordEdit.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/recordEdit.test.ts --format cjs --platform node --file "$TEMP/recordEdit.v1.test.cjs" && node "$TEMP/recordEdit.v1.test.cjs"

import assert from 'node:assert/strict'
import { inputFromText, platformValue, sameInput, valuesToSend } from '../src/lib/entries/entryForm.ts'
import type { FormBox } from '../src/lib/entries/entryForm.ts'
import { boxesFor, endInfo, endValues, entryTitle, errorText, fieldNumber, startingInputs, withAlsoSet } from '../src/lib/recordEdit.ts'
import type { FormInfo } from '../src/lib/entries/entryData.ts'
import { EDIT } from '../src/lib/editSpecs.ts'
import type { Entry } from '../src/lib/entries/entryLogic.ts'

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

const info: FormInfo = {
  label: 'Allergies',
  summaryNames: ['Allergy Name'],
  fields: [
    { id: '1000101__GID_2785387', name: 'Onset Date', kind: 'date', control: 'date', required: false, choices: [] },
    { id: '1000101__GID_2785386', name: 'Allergy Name', kind: 'text', control: 'text', required: true, choices: [] },
    { id: '1000101__GID_2785388', name: 'Severity', kind: 'option', control: 'select', required: false, choices: [{ id: 's1', label: 'Mild' }, { id: 's2', label: 'Severe' }] },
    { id: '1000101___1', name: 'A file', kind: 'text', control: null, required: false, choices: [] },
    { id: '1000101___2', name: 'Creation DateTime', kind: 'date', control: 'datetime', required: false, choices: [] },
  ],
}

const entry = (fields: Array<[string, string]>, summary = ''): Entry => ({
  id: 'e1',
  version: 2,
  dateIso: '',
  summary,
  record: '',
  createdBy: '',
  createdAt: '',
  modifiedBy: '',
  modifiedAt: '',
  fields: fields.map(([label, text]) => ({ label, text, kind: 'text' as const })),
})

test('the editor offers every field that can be typed in, and leaves out the rest', () => {
  const boxes = boxesFor(info, {})
  assert.deepEqual(boxes.map((b) => b.name), ['Onset Date', 'Allergy Name', 'Severity'])
})

test('chosen fields come in the order asked for, whichever way the platform writes the id', () => {
  const boxes = boxesFor(info, { fieldIds: ['1000101___2785388', '1000101___2785386'] })
  assert.deepEqual(boxes.map((b) => b.name), ['Severity', 'Allergy Name'])
  assert.equal(fieldNumber('1000101__GID_248241'), fieldNumber('1000101___248241'))
})

test('a chosen field the form does not have is skipped, not invented', () => {
  assert.deepEqual(boxesFor(info, { fieldIds: ['1000101___999'] }), [])
})

test('named fields are the only ones shown, in the order asked for', () => {
  const boxes = boxesFor(info, { names: ['severity', 'Allergy Name', 'Nope'] })
  assert.deepEqual(boxes.map((b) => b.name), ['Severity', 'Allergy Name'])
})

test('a new entry starts empty, or with the values handed in', () => {
  const boxes = boxesFor(info, {})
  assert.deepEqual(startingInputs(boxes), { '1000101__GID_2785387': '', '1000101__GID_2785386': '', '1000101__GID_2785388': '' })
  assert.equal(startingInputs(boxes, null, { 'Allergy Name': 'Latex' })['1000101__GID_2785386'], 'Latex')
})

test('changing an entry starts from what it says now', () => {
  const boxes = boxesFor(info, {})
  const start = startingInputs(boxes, entry([['Allergy Name', 'Penicillin'], ['Onset Date', '06/11/2018'], ['Severity', 'Severe']]))
  assert.equal(start['1000101__GID_2785386'], 'Penicillin')
  assert.equal(start['1000101__GID_2785387'], '2018-06-11')
  assert.equal(start['1000101__GID_2785388'], 's2')
})

test('an entry is named by what it says, without the field labels', () => {
  assert.equal(entryTitle(entry([], 'Allergy Name: Penicillin · Severity: Severe'), 'allergy'), 'Penicillin · Severe')
  assert.equal(entryTitle(entry([['Allergy Name', 'Latex']], ''), 'allergy'), 'Latex')
  assert.equal(entryTitle(entry([], ''), 'allergy'), 'This allergy')
})

test('a list line uses the fields chosen for it', () => {
  const e = entry([['First Name', 'Papa'], ['Last Name', 'Loo'], ['Relationship to Resident', 'Grandson'], ['Home Phone', '(555) 555-1234']])
  assert.equal(entryTitle(e, 'contact', ['First Name', 'Last Name', 'Relationship to Resident']), 'Papa · Loo · Grandson')
})

test('a multiple-choice box starts empty, then from what is saved, and compares by what it holds', () => {
  const multi: FormBox[] = [{ id: 'm', name: 'Type of Contact', control: 'multi', required: false, choices: [{ id: 'c1', label: 'Emergency contact' }, { id: 'c2', label: 'Power of attorney' }, { id: 'c3', label: 'Billing, family' }] }]
  assert.deepEqual(startingInputs(multi), { m: [] })
  const saved = entry([['Type of Contact', 'Emergency contact, Billing, family']])
  assert.deepEqual(startingInputs(multi, saved), { m: ['c1', 'c3'] })
  assert.equal(sameInput(['c1', 'c3'], ['c3', 'c1']), true)
  assert.equal(sameInput(['c1'], ['c1', 'c2']), false)
  assert.deepEqual(valuesToSend(multi, { m: ['c3', 'c1'] }, { m: ['c1', 'c3'] }), {})
  assert.deepEqual(valuesToSend(multi, { m: ['c2'] }, { m: ['c1', 'c3'] }), { m: ['c2'] })
  assert.deepEqual(valuesToSend(multi, { m: [] }), {})
})

test('a Yes/No box reads, starts and sends as true, false or nothing', () => {
  assert.equal(inputFromText('yesno', 'Yes', []), 'yes')
  assert.equal(inputFromText('yesno', 'No', []), 'no')
  assert.equal(inputFromText('yesno', '', []), '')
  assert.equal(platformValue('yesno', 'yes'), true)
  assert.equal(platformValue('yesno', 'no'), false)
  assert.equal(platformValue('yesno', ''), '')
})

test('a box can be shown under a clearer name than the platform’s', () => {
  const boxes = boxesFor(info, { names: ['Allergy Name'], labels: { 'Allergy Name': 'Allergy' } })
  assert.equal(boxes[0].label, 'Allergy')
  assert.equal(boxes[0].name, 'Allergy Name')
})

test('answers the platform needs alongside are added only when their trigger is being saved', () => {
  const withType: FormInfo = { ...info, fields: [...info.fields, { id: 'type', name: 'Diagnosis Type', kind: 'bool', control: 'yesno', required: false, choices: [] }] }
  const spec = { alsoSet: [{ when: 'Allergy Name', name: 'Diagnosis Type', value: 'no' }] }
  const boxes = boxesFor(withType, { names: ['Allergy Name', 'Onset Date'] })
  assert.deepEqual(withAlsoSet(withType, spec, boxes, { '1000101__GID_2785386': 'Latex' }), { '1000101__GID_2785386': 'Latex', type: false })
  assert.deepEqual(withAlsoSet(withType, spec, boxes, { '1000101__GID_2785387': '12/01/2026' }), { '1000101__GID_2785387': '12/01/2026' })
  assert.deepEqual(withAlsoSet(withType, {}, boxes, { a: 1 }), { a: 1 })
})

test('an entry knows whether it has been ended', () => {
  const withEnd: FormInfo = { ...info, fields: [...info.fields, { id: 'end', name: 'End Date', kind: 'date', control: 'date', required: false, choices: [] }] }
  assert.deepEqual(endInfo(withEnd, entry([['End Date', '12/08/2026']]), 'End Date'), { fieldId: 'end', endedOn: '12/08/2026' })
  assert.deepEqual(endInfo(withEnd, entry([['End Date', '']]), 'End Date'), { fieldId: 'end', endedOn: '' })
  assert.equal(endInfo(info, entry([]), 'End Date').fieldId, null)
})

test('ending an entry sends today’s date and anything else the platform wants', () => {
  const f: FormInfo = { ...info, fields: [...info.fields, { id: 'end', name: 'End', kind: 'date', control: 'date', required: false, choices: [] }, { id: 'disc', name: 'Discontinue', kind: 'bool', control: 'checkbox', required: false, choices: [] }] }
  assert.deepEqual(endValues(f, { endName: 'End' }, '12/09/2026'), { end: '12/09/2026' })
  assert.deepEqual(endValues(f, { endName: 'End', endAlso: [{ name: 'Discontinue', value: true }] }, '12/09/2026'), { end: '12/09/2026', disc: true })
  assert.equal(endValues(f, { endName: 'Nope' }, '12/09/2026'), null)
  assert.equal(endValues(f, {}, '12/09/2026'), null)
})

test('a clash with someone else’s change is explained in plain words', () => {
  assert.match(errorText(new Error('CONCURRENT_MODIFICATION: row')), /Someone else changed this/)
  assert.equal(errorText(new Error('Nope')), 'Nope')
})

test('batch A: insurance shows its chosen boxes in order with plain names, and never the file or signature fields', () => {
  const ins: FormInfo = {
    label: 'Insurance Information',
    summaryNames: [],
    fields: [
      { id: '1000101___9', name: 'Verfied', kind: 'text', control: null, required: false, choices: [] },
      { id: '1000101___8', name: 'Insurance link', kind: 'text', control: null, required: false, choices: [] },
      { id: '1000101___3', name: 'Medicare #', kind: 'text', control: 'text', required: false, choices: [] },
      { id: '1000101___1', name: 'Insurance Company', kind: 'text', control: 'text', required: false, choices: [] },
      { id: '1000101___2', name: 'sec Insurance Company', kind: 'text', control: 'text', required: false, choices: [] },
    ],
  }
  const boxes = boxesFor(ins, EDIT.insurance)
  assert.deepEqual(boxes.map((b) => b.label), ['Primary insurance company', 'Secondary insurance company', 'Medicare number'])
})

test('batch A: every on-screen name belongs to a field the card actually edits (no typos)', () => {
  for (const [key, spec] of Object.entries(EDIT)) {
    const s = spec as { labels?: Record<string, string>; names?: string[]; titleNames?: string[] }
    for (const n of Object.keys(s.labels ?? {})) assert.ok(s.names?.includes(n), `${key}: label for "${n}" has no matching field`)
    for (const n of s.titleNames ?? []) assert.ok(!s.names || s.names.includes(n) || ['Full Name', 'Diagnosis'].includes(n), `${key}: title field "${n}" is not edited (platform-filled names excepted)`)
  }
  assert.equal(EDIT.documents.formId, '1000001__FID_residentDocuments')
  assert.equal(EDIT.immunizations.multi, true)
  assert.equal(EDIT.insurance.multi, false)
})

console.log(`\n${passed} passed`)
