// Tests for Past Entries (src/lib/entries). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/entries.test.ts --format cjs --platform node --file "$TEMP/entries.v1.test.cjs" && node "$TEMP/entries.v1.test.cjs"

import assert from 'node:assert/strict'
import {
  addDays,
  countText,
  dateFilter,
  entriesCsv,
  entryDay,
  isRealIso,
  kindOfType,
  matchesSearch,
  plainText,
  presetRange,
  rangeKeyFor,
  rangeLabel,
  sortEntries,
  validateRange,
  valueText,
} from '../src/lib/entries/entryLogic.ts'
import type { Entry } from '../src/lib/entries/entryLogic.ts'
import { shortFieldId, summaryText, toEntry } from '../src/lib/entries/entryData.ts'
import { controlOf, inputFromText, isoFromUs, platformDateTime, platformTime, platformValue, timeFromText, validateInputs, valuesToSend } from '../src/lib/entries/entryForm.ts'
import type { FormBox } from '../src/lib/entries/entryForm.ts'
import { FEATURES, SOURCES, sourceByKey } from '../src/lib/entries/sources.ts'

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

test('named ranges count back from today; the default "last 30 days" is exactly 30 days including today', () => {
  assert.deepEqual(presetRange('today', TODAY), { from: TODAY, to: TODAY })
  assert.deepEqual(presetRange('yesterday', TODAY), { from: '2026-12-03', to: '2026-12-03' })
  assert.deepEqual(presetRange('7d', TODAY), { from: '2026-11-28', to: TODAY })
  assert.deepEqual(presetRange('30d', TODAY), { from: '2026-11-05', to: TODAY })
  assert.deepEqual(presetRange('90d', TODAY), { from: '2026-09-06', to: TODAY })
  assert.deepEqual(presetRange('month', TODAY), { from: '2026-12-01', to: TODAY })
  assert.deepEqual(presetRange('last-month', TODAY), { from: '2026-11-01', to: '2026-11-30' })
  assert.deepEqual(presetRange('year', TODAY), { from: '2026-01-01', to: TODAY })
  assert.deepEqual(presetRange('all', TODAY), { from: '', to: '' })
})

test('last month works across a year end and a short month', () => {
  assert.deepEqual(presetRange('last-month', '2027-01-15'), { from: '2026-12-01', to: '2026-12-31' })
  assert.deepEqual(presetRange('last-month', '2027-03-10'), { from: '2027-02-01', to: '2027-02-28' })
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
})

test('the chosen range button is recognised from its dates, otherwise it is custom', () => {
  assert.equal(rangeKeyFor('2026-11-05', TODAY, TODAY), '30d')
  assert.equal(rangeKeyFor('', '', TODAY), 'all')
  assert.equal(rangeKeyFor('2026-11-06', TODAY, TODAY), 'custom')
})

test('range labels read naturally', () => {
  assert.equal(rangeLabel('', ''), 'All dates')
  assert.equal(rangeLabel('2026-11-05', '2026-12-04'), 'Nov 5 – Dec 4, 2026')
  assert.equal(rangeLabel('2026-12-04', '2026-12-04'), 'Dec 4, 2026')
  assert.equal(rangeLabel('2026-11-05', ''), 'From Nov 5, 2026')
  assert.equal(rangeLabel('', '2026-12-04'), 'Up to Dec 4, 2026')
  assert.equal(rangeLabel('2025-12-20', '2026-01-05'), 'Dec 20, 2025 – Jan 5, 2026')
})

test('typed dates must be real and in order', () => {
  assert.equal(validateRange('2026-11-05', TODAY), null)
  assert.equal(validateRange('', ''), null)
  assert.match(validateRange('2026-02-30', TODAY) ?? '', /from/)
  assert.match(validateRange('2026-11-05', '2026-13-01') ?? '', /to/)
  assert.match(validateRange(TODAY, '2026-11-05') ?? '', /after/)
  assert.equal(isRealIso('2026-02-29'), false)
  assert.equal(isRealIso('2028-02-29'), true)
  assert.equal(isRealIso('12/04/2026'), false)
})

test('the platform date filter takes the first day on and everything before the day after the last', () => {
  assert.deepEqual(dateFilter('f1', '2026-11-05', '2026-12-04'), [
    { fieldId: 'f1', operation: '>=', value: '11/05/2026' },
    { fieldId: 'f1', operation: '<', value: '12/05/2026' },
  ])
  assert.deepEqual(dateFilter('f1', '', '2026-12-31'), [{ fieldId: 'f1', operation: '<', value: '01/01/2027' }])
  assert.deepEqual(dateFilter('f1', '2026-11-05', ''), [{ fieldId: 'f1', operation: '>=', value: '11/05/2026' }])
  assert.deepEqual(dateFilter('f1', '', ''), [])
})

test('field kinds come from the platform’s type names; passwords and layout items are hidden', () => {
  assert.equal(kindOfType('RelateSingleSelectDropDownField'), 'option')
  assert.equal(kindOfType('RelateCheckboxField'), 'bool')
  assert.equal(kindOfType('RelateMultiSelectCheckBoxesField'), 'option')
  assert.equal(kindOfType('RelateRadioButtonField'), 'bool')
  assert.equal(kindOfType('RelatePlainTextMemoField'), 'memo')
  assert.equal(kindOfType('RelateDateTimeField'), 'date')
  assert.equal(kindOfType('RelatePlainTextField'), 'text')
  assert.equal(kindOfType('RelateRelationshipField'), 'relationship')
  assert.equal(kindOfType('RelatePasswordField'), 'hidden')
})

test('values are shown as words: Yes/No, option names, link text; tags and entities are taken out', () => {
  assert.equal(valueText('bool', { value: true, valueAsString: 'true' }), 'Yes')
  assert.equal(valueText('bool', { value: false, valueAsString: 'false' }), 'No')
  assert.equal(valueText('bool', { value: null, valueAsString: '' }), '')
  assert.equal(valueText('option', { value: { displayName: 'Assisted Living' }, valueAsString: '1000013___696955' }), 'Assisted Living')
  assert.equal(valueText('option', { value: null, valueAsString: '1000013___696955' }), '', 'a raw option id is never shown')
  assert.equal(valueText('option', { value: null, valueAsString: 'Yes' }), 'Yes')
  assert.equal(valueText('relationship', { value: null, valueAsString: '<a href="/x">Maria Chen</a>, <a href="/y">Jo</a>' }), 'Maria Chen, Jo')
  assert.equal(valueText('text', { value: 'x', valueAsString: ' hello ' }), 'hello')
  assert.equal(valueText('memo', { value: 'x', valueAsString: 'a<br>b &amp; <b>c</b>' }), 'a\nb & c')
  assert.equal(valueText('hidden', { value: 'secret', valueAsString: 'secret' }), '')
  assert.equal(plainText('<script>alert(1)</script>Hi'), 'alert(1)Hi', 'tags removed; never treated as markup')
})

test('an entry’s day comes from its date field, falling back to the day it was created', () => {
  assert.equal(entryDay('12/04/2026 9:00AM', null), '2026-12-04')
  assert.equal(entryDay('', '2026-11-30T13:22:48.749-08:00'), '2026-11-30')
  assert.equal(entryDay('', null), '')
  assert.equal(entryDay('not a date', ''), '')
})

const mk = (o: Partial<Entry>): Entry => ({ id: 'x', version: 1, dateIso: '2026-12-01', summary: '', record: '', createdBy: '', createdAt: '2026-12-01T10:00:00.000-08:00', modifiedBy: '', modifiedAt: '', fields: [], ...o })

test('search needs every word, in any field, ignoring case; blank shows everything', () => {
  const e = mk({ summary: 'Huddle Dec 1', record: 'Maria Chen', createdBy: 'Jennifer S', fields: [{ label: 'Notes', text: 'Fall in the dining room', kind: 'memo' }] })
  assert.equal(matchesSearch(e, ''), true)
  assert.equal(matchesSearch(e, '   '), true)
  assert.equal(matchesSearch(e, 'fall dining'), true)
  assert.equal(matchesSearch(e, 'MARIA jennifer'), true)
  assert.equal(matchesSearch(e, 'fall kitchen'), false)
})

test('sorting is by day then by when recorded, either way; entries with no day go last', () => {
  const a = mk({ id: 'a', dateIso: '2026-12-01', createdAt: '2026-12-01T09:00:00-08:00' })
  const b = mk({ id: 'b', dateIso: '2026-12-01', createdAt: '2026-12-01T11:00:00-08:00' })
  const c = mk({ id: 'c', dateIso: '2026-12-03' })
  const none = mk({ id: 'n', dateIso: '' })
  assert.deepEqual(sortEntries([a, none, c, b], 'newest').map((e) => e.id), ['c', 'b', 'a', 'n'])
  assert.deepEqual(sortEntries([a, none, c, b], 'oldest').map((e) => e.id), ['a', 'b', 'c', 'n'])
})

test('the CSV has a header, one column per field, and quotes commas, quotes and line breaks', () => {
  const e = mk({ record: 'Chen, Maria', createdBy: 'Jen', fields: [{ label: 'Notes', text: 'said "hi"\nthen left', kind: 'memo' }, { label: 'Owner', text: 'Sam', kind: 'text' }] })
  const csv = entriesCsv([e], ['Owner', 'Notes', 'Missing'])
  const lines = csv.split('\r\n')
  assert.equal(lines[0], 'Date,Record,Recorded by,Recorded at,Owner,Notes,Missing')
  assert.ok(csv.includes('"Chen, Maria"'))
  assert.ok(csv.includes('"said ""hi""\nthen left"'))
  assert.ok(csv.endsWith(',Sam,"said ""hi""\nthen left",'))
})

test('counts read naturally', () => {
  assert.equal(countText(0), 'No entries')
  assert.equal(countText(1), '1 entry')
  assert.equal(countText(1234), '1,234 entries')
})

test('every form is listed once, under a known feature, with a unique address and at least one date to try', () => {
  assert.equal(new Set(SOURCES.map((s) => s.key)).size, SOURCES.length)
  assert.equal(new Set(SOURCES.map((s) => s.formId)).size, SOURCES.length)
  for (const s of SOURCES) {
    assert.ok((FEATURES as readonly string[]).includes(s.feature), s.key)
    assert.ok(s.dates.length > 0 && s.label && s.about, s.key)
  }
  for (const f of FEATURES) assert.ok(SOURCES.some((s) => s.feature === f), f)
  assert.equal(sourceByKey('huddle-notes')?.formId, '1000001__FID_huddleLog')
  assert.equal(sourceByKey('nope'), undefined)
})

test('long global field ids are shortened to the form the data reader accepts; ordinary ids are left alone', () => {
  assert.equal(shortFieldId('1000101__GID_1000101__GID_2645348'), '1000101___2645348')
  assert.equal(shortFieldId('1000101__GID_2750263'), '1000101__GID_2750263', 'a single global id works as it is')
  assert.equal(shortFieldId('1000103___2083207'), '1000103___2083207')
})

test('the one-line summary labels each value and leaves dates out; a dates-only summary falls back to the first filled fields', () => {
  const fields = [
    { label: 'Date', text: '10/08/2026', kind: 'date' as const },
    { label: 'Respiratory Rate', text: '90', kind: 'text' as const },
    { label: 'O2 Sats', text: '2', kind: 'text' as const },
    { label: 'Led By', text: 'Sam', kind: 'text' as const },
    { label: 'Notes', text: '', kind: 'memo' as const },
  ]
  assert.equal(summaryText(fields, ['Date', 'Respiratory Rate', 'O2 Sats']), 'Respiratory Rate: 90 · O2 Sats: 2')
  assert.equal(summaryText(fields, ['Date']), 'Respiratory Rate: 90 · O2 Sats: 2')
  assert.equal(summaryText(fields, ['Notes']), 'Respiratory Rate: 90 · O2 Sats: 2', 'an empty summary field is skipped')
})

test('a platform row becomes an entry: option names not ids, the community record hidden, the day from the date field', () => {
  const info = {
    label: 'Huddle Log',
    summaryNames: ['Huddle Date', 'Led By'],
    fields: [
      { id: 'f1', name: 'Huddle Date', kind: 'date' as const },
      { id: 'f2', name: 'Led By', kind: 'text' as const },
      { id: 'f3', name: 'Status', kind: 'option' as const },
      { id: 'f4', name: 'Creation DateTime', kind: 'date' as const },
    ],
  }
  const row = {
    id: 'e1',
    rowVersion: 3,
    createDate: '2026-12-04T09:00:00.000-08:00',
    modifyDate: '2026-12-04T10:00:00.000-08:00',
    creator: { displayName: 'Jen' },
    modifier: { displayName: 'Sam' },
    record: { id: '1000002___1154509', displayName: 'Demo Unit' },
    data: [
      { name: 'Huddle Date', value: '12/04/2026', valueAsString: '12/04/2026' },
      { name: 'Led By', value: 'Sam', valueAsString: 'Sam' },
      { name: 'Status', value: null, valueAsString: '1000013___696955' },
      { name: 'Creation DateTime', value: 'x', valueAsString: '12/04/2026 9:00AM' },
    ],
  }
  const e = toEntry(row, info, info.fields[0])
  assert.equal(e.dateIso, '2026-12-04')
  assert.equal(e.record, '', 'the community itself is not shown as a record')
  assert.equal(e.summary, 'Led By: Sam')
  assert.deepEqual(e.fields.map((f) => f.label), ['Huddle Date', 'Led By', 'Status'], 'creation time is metadata, not a field')
  assert.equal(e.fields[2].text, '', 'a raw option id is never shown')
  assert.equal(e.createdBy, 'Jen')
  const resident = toEntry({ ...row, record: { id: '1000002___999', displayName: 'Chen, Maria' } }, info, null)
  assert.equal(resident.record, 'Chen, Maria')
  assert.equal(resident.dateIso, '2026-12-04', 'with no date field the day it was created is used')
})

test('field types map to boxes; links, files, signatures and radio groups without choices cannot be typed in', () => {
  assert.equal(controlOf('RelatePlainTextField', false), 'text')
  assert.equal(controlOf('RelatePlainTextMemoField', false), 'memo')
  assert.equal(controlOf('RelateDateField', false), 'date')
  assert.equal(controlOf('RelateDateTimeField', false), 'datetime')
  assert.equal(controlOf('RelateTimeField', false), 'time')
  assert.equal(controlOf('RelateCheckboxField', false), 'checkbox')
  assert.equal(controlOf('RelateNumberIntegerField', false), 'number')
  assert.equal(controlOf('RelateNumberFloatField', false), 'number')
  assert.equal(controlOf('RelateNumberMoneyField', false), 'money')
  assert.equal(controlOf('RelateRadioButtonField', false), 'yesno')
  assert.equal(controlOf('RelateMultiSelectCheckBoxesField', true), 'multi')
  assert.equal(controlOf('RelateMultiSelectCheckBoxesField', false), null)
  assert.equal(controlOf('RelateEmailAddressField', false), 'text')
  assert.equal(controlOf('RelateZipCodeField', false), 'text')
  assert.equal(controlOf('RelatePhoneNumberField', false), 'text')
  assert.equal(controlOf('RelateSingleSelectDropDownField', true), 'select')
  assert.equal(controlOf('RelateSingleSelectDropDownField', false), null)
  for (const t of ['RelateRelationshipField', 'RelateSignatureSimpleField', 'RelateDocumentLinkNameField', 'RelateMergeReportField', 'RelateSpacerField']) assert.equal(controlOf(t, true), null, t)
})

test('dates and times convert to the platform’s text and back', () => {
  assert.equal(platformTime('21:16'), '9:16PM')
  assert.equal(platformTime('00:05'), '12:05AM')
  assert.equal(platformTime('12:00'), '12:00PM')
  assert.equal(platformTime('25:00'), '')
  assert.equal(timeFromText('9:16PM'), '21:16')
  assert.equal(timeFromText('12:05 AM'), '00:05')
  assert.equal(timeFromText('12:00PM'), '12:00')
  assert.equal(platformDateTime('2026-12-04T21:16'), '12/04/2026 9:16PM')
  assert.equal(platformDateTime('2026-12-04'), '')
  assert.equal(isoFromUs('10/08/2026 8:16PM'), '2026-10-08')
  assert.equal(inputFromText('datetime', '10/08/2026 8:16PM', []), '2026-10-08T20:16')
  assert.equal(inputFromText('date', '10/08/2026', []), '2026-10-08')
  assert.equal(inputFromText('checkbox', 'Yes', []), true)
  assert.equal(inputFromText('checkbox', '', []), false)
  assert.equal(inputFromText('select', 'severe', [{ id: 'o1', label: 'Mild' }, { id: 'o2', label: 'Severe' }]), 'o2')
  assert.equal(inputFromText('money', '$1,250.50', []), '1250.50')
})

test('values sent to the platform: dates as MM/DD/YYYY, money as $x.xx, a cleared box as empty, checkboxes as true/false', () => {
  assert.equal(platformValue('date', '2026-12-04'), '12/04/2026')
  assert.equal(platformValue('date', ''), '')
  assert.equal(platformValue('money', '1250.5'), '$1250.50')
  assert.equal(platformValue('money', ''), '')
  assert.equal(platformValue('checkbox', true), true)
  assert.equal(platformValue('text', '  hi '), 'hi')
})

const boxes: FormBox[] = [
  { id: 'a', name: 'Item', control: 'text', required: true, choices: [] },
  { id: 'b', name: 'Due', control: 'date', required: false, choices: [] },
  { id: 'c', name: 'Cost', control: 'number', required: false, choices: [] },
  { id: 'd', name: 'Done', control: 'checkbox', required: false, choices: [] },
]

test('a form needs its required boxes, real numbers and real dates', () => {
  assert.deepEqual(validateInputs(boxes, { a: 'x', b: '', c: '', d: false }), {})
  assert.match(validateInputs(boxes, { a: '', b: '', c: '', d: false }).a ?? '', /Item is required/)
  assert.match(validateInputs(boxes, { a: 'x', b: '', c: 'abc', d: false }).c ?? '', /must be a number/)
  assert.equal(validateInputs(boxes, { a: 'x', b: '', c: '1,250.50', d: false }).c, undefined)
  assert.match(validateInputs(boxes, { a: 'x', b: 'tomorrow', c: '', d: false }).b ?? '', /not a real date/)
})

test('a new entry sends what was filled in; a change sends only what was changed', () => {
  assert.deepEqual(valuesToSend(boxes, { a: 'Call pharmacy', b: '2026-12-10', c: '', d: false }), { a: 'Call pharmacy', b: '12/10/2026', d: false })
  const before = { a: 'Call pharmacy', b: '2026-12-10', c: '', d: false }
  assert.deepEqual(valuesToSend(boxes, { ...before, d: true }, before), { d: true })
  assert.deepEqual(valuesToSend(boxes, { ...before, b: '' }, before), { b: '' }, 'clearing a box is a change')
  assert.deepEqual(valuesToSend(boxes, before, before), {})
})

console.log(`\n${passed} passed`)
