// Tests for the onboarding checklist and employee document rules (src/lib/onboarding.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/onboarding.test.ts --format cjs --platform node --file "$TEMP/onboarding.test.cjs" && node "$TEMP/onboarding.test.cjs"

import assert from 'node:assert/strict'
import { addIsoDays, checklistToStart, completionPatch, documentState, missingDocuments, onboardingAttention, STANDARD_CHECKLIST, summarizeDocuments, summarizeOnboarding, taskState } from '../src/lib/onboarding.ts'
import type { EmployeeDocument, OnboardingTask } from '../src/lib/onboarding.ts'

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

const TODAY = '2026-12-01'

function task(over: Partial<OnboardingTask> = {}): OnboardingTask {
  return { id: 't', version: 1, task: 'Orientation', due: '2026-12-10', status: 'not_started', completedOn: null, completedBy: null, notes: null, ...over }
}
function doc(over: Partial<EmployeeDocument> = {}): EmployeeDocument {
  return { id: 'd', version: 1, type: 'Certificate or license', title: 'CPR card', file: null, addedOn: null, expiresOn: null, visibleTo: 'HR only', signed: null, signedOn: null, notes: null, ...over }
}

test('dates move by days across month and year ends', () => {
  assert.equal(addIsoDays('2026-12-30', 3), '2027-01-02')
  assert.equal(addIsoDays('2026-03-01', -1), '2026-02-28')
})

test('the standard checklist is created from the hire date, with pre-hire tasks due before the first day', () => {
  const start = checklistToStart([], '2026-12-07', 'CNA', TODAY)
  const by = Object.fromEntries(start.map((t) => [t.task, t.due]))
  assert.equal(by['Offer letter signed'], '2026-11-30')
  assert.equal(by['I-9 employment verification'], '2026-12-10')
  assert.equal(by['W-4 tax form'], '2026-12-07')
  assert.equal(by['Competency check-off'], '2027-01-06')
})

test('medication delegation training is only for medication aides', () => {
  assert.ok(!checklistToStart([], '2026-12-07', 'CNA', TODAY).some((t) => /delegation/i.test(t.task)))
  assert.ok(checklistToStart([], '2026-12-07', 'CMA', TODAY).some((t) => /delegation/i.test(t.task)))
  assert.ok(!checklistToStart([], '2026-12-07', null, TODAY).some((t) => /delegation/i.test(t.task)))
  assert.equal(checklistToStart([], '2026-12-07', 'CMA', TODAY).length, STANDARD_CHECKLIST.length)
})

test('starting the checklist twice never duplicates a task, and counts from today when there is no hire date', () => {
  const first = checklistToStart([], null, 'CNA', TODAY)
  assert.equal(first.find((t) => t.task === 'W-4 tax form')?.due, TODAY)
  const rest = checklistToStart([{ task: 'w-4 tax form' }, { task: 'Orientation' }], null, 'CNA', TODAY)
  assert.equal(rest.length, first.length - 2)
  assert.deepEqual(checklistToStart(first.map((t) => ({ task: t.task })), null, 'CNA', TODAY), [])
})

test('task states: overdue, due this week, upcoming, done and waived', () => {
  assert.equal(taskState(task({ due: '2026-11-30' }), TODAY), 'overdue')
  assert.equal(taskState(task({ due: '2026-12-01' }), TODAY), 'due_soon')
  assert.equal(taskState(task({ due: '2026-12-08' }), TODAY), 'due_soon')
  assert.equal(taskState(task({ due: '2026-12-09' }), TODAY), 'upcoming')
  assert.equal(taskState(task({ due: null }), TODAY), 'upcoming')
  assert.equal(taskState(task({ due: '2026-11-01', status: 'done' }), TODAY), 'done')
  assert.equal(taskState(task({ due: '2026-11-01', status: 'waived' }), TODAY), 'waived')
})

test('the summary counts finished (done and waived), overdue and due-soon tasks', () => {
  const s = summarizeOnboarding([task({ status: 'done' }), task({ status: 'waived' }), task({ due: '2026-11-20' }), task({ due: '2026-12-03' }), task({ due: '2027-01-01' })], TODAY)
  assert.deepEqual(s, { total: 5, finished: 2, overdue: 1, dueSoon: 1, percent: 40, complete: false })
  assert.equal(summarizeOnboarding([task({ status: 'done' })], TODAY).complete, true)
  assert.deepEqual(summarizeOnboarding([], TODAY), { total: 0, finished: 0, overdue: 0, dueSoon: 0, percent: 0, complete: false })
})

test('marking done stamps today and who; reopening clears them', () => {
  assert.deepEqual(completionPatch('done', TODAY, 'HR'), { status: 'done', completedOn: TODAY, completedBy: 'HR' })
  assert.deepEqual(completionPatch('waived', TODAY, 'HR'), { status: 'waived', completedOn: TODAY, completedBy: 'HR' })
  assert.deepEqual(completionPatch('not_started', TODAY, 'HR'), { status: 'not_started', completedOn: null, completedBy: null })
})

test('document states: expired, expiring within 30 days, unsigned papers, otherwise ok', () => {
  assert.equal(documentState(doc({ expiresOn: '2026-11-30' }), TODAY), 'expired')
  assert.equal(documentState(doc({ expiresOn: '2026-12-31' }), TODAY), 'expiring')
  assert.equal(documentState(doc({ expiresOn: '2027-01-01' }), TODAY), 'ok')
  assert.equal(documentState(doc({ type: 'I-9', signed: false }), TODAY), 'unsigned')
  assert.equal(documentState(doc({ type: 'I-9', signed: null }), TODAY), 'unsigned')
  assert.equal(documentState(doc({ type: 'I-9', signed: true }), TODAY), 'ok')
  assert.equal(documentState(doc({ type: 'Photo ID', signed: false }), TODAY), 'ok')
})

test('required papers with no record are listed as missing', () => {
  assert.deepEqual(missingDocuments([]), ['Offer letter', 'I-9', 'W-4', 'Handbook acknowledgment'])
  assert.deepEqual(missingDocuments([doc({ type: 'i-9' }), doc({ type: 'Offer letter' })]), ['W-4', 'Handbook acknowledgment'])
})

test('the document summary counts each problem once', () => {
  const s = summarizeDocuments([doc({ expiresOn: '2026-11-01' }), doc({ expiresOn: '2026-12-15' }), doc({ type: 'W-4', signed: false }), doc({ type: 'Offer letter', signed: true })], TODAY)
  assert.deepEqual(s, { total: 4, expired: 1, expiring: 1, unsigned: 1, missing: ['I-9', 'Handbook acknowledgment'] })
})

test('the overview attention lines name the overdue tasks and the documents that need action', () => {
  const lines = onboardingAttention(
    [task({ task: 'Background check', due: '2026-11-20' }), task({ task: 'I-9 employment verification', due: '2026-11-25' }), task({ task: 'Orientation', due: '2026-12-20' })],
    [doc({ title: 'CPR card', expiresOn: '2026-12-10' }), doc({ title: 'Old license', expiresOn: '2026-10-01' })],
    TODAY,
  )
  assert.equal(lines[0].tone, 'high')
  assert.match(lines[0].title, /2 onboarding tasks are overdue/)
  assert.match(lines[0].text, /Background check, I-9 employment verification/)
  assert.ok(lines.some((l) => l.tone === 'high' && /1 document has expired/.test(l.title) && /Old license/.test(l.text)))
  assert.ok(lines.some((l) => l.tone === 'warn' && /expires within 30 days/.test(l.title) && /CPR card \(2026-12-10\)/.test(l.text)))
  assert.deepEqual(onboardingAttention([task({ status: 'done' })], [], TODAY), [])
})

console.log(`\n${passed} passed`)
