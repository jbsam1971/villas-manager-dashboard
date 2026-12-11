// Tests for survey readiness (src/lib/survey.ts, src/lib/surveyData.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/survey.test.ts --format cjs --platform node --file "$TEMP/survey.test.cjs" && node "$TEMP/survey.test.cjs"

import assert from 'node:assert/strict'
import { attentionList, newest, readinessLines, reviewStatus, reviewText, staffCurrent } from '../src/lib/survey.ts'
import type { ResidentReadiness, StaffReadiness } from '../src/lib/survey.ts'
import { staffReadiness, usToIso } from '../src/lib/surveyData.ts'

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

const TODAY = '2026-12-11'

test('dates from the platform', () => {
  assert.equal(usToIso('12/03/2024'), '2024-12-03')
  assert.equal(usToIso('1/5/2027'), '2027-01-05')
  assert.equal(usToIso(''), null)
})

test('the newest plan decides, by its own date; an undated one only when nothing is dated', () => {
  assert.deepEqual(newest([{ done: '2023-01-31', next: '2023-07-30' }, { done: '2026-07-09', next: '2027-01-05' }, { done: null, next: null }]), { done: '2026-07-09', next: '2027-01-05' })
  assert.deepEqual(newest([{ done: null, next: '2020-01-01' }]), { done: null, next: '2020-01-01' })
  assert.equal(newest([]), null)
})

test('current, due within 14 days, overdue, no review date, none on file', () => {
  assert.equal(reviewStatus({ done: '2026-07-09', next: '2027-01-05' }, TODAY).status, 'current')
  assert.equal(reviewStatus({ done: 'x', next: '2026-12-25' }, TODAY).status, 'soon')
  assert.equal(reviewStatus({ done: 'x', next: '2026-12-26' }, TODAY).status, 'current')
  assert.equal(reviewStatus({ done: 'x', next: '2026-12-11' }, TODAY).status, 'soon')
  const late = reviewStatus({ done: '2024-06-06', next: '2024-12-03' }, TODAY)
  assert.equal(late.status, 'overdue')
  assert.equal(late.days, -738)
  assert.match(reviewText(late).text, /^Overdue 738 days \(was due Dec 3, 2024\)$/)
  assert.equal(reviewStatus({ done: '2019-05-03', next: null }, TODAY).status, 'nodate')
  assert.equal(reviewText(reviewStatus(null, TODAY)).text, 'None on file')
  assert.equal(reviewText(reviewStatus({ done: 'x', next: '2026-12-11' }, TODAY)).text, 'Due today')
})

const res = (name: string, plan: [string | null, string | null] | null, assess: [string | null, string | null] | null): ResidentReadiness => ({
  recordId: name,
  name,
  room: null,
  href: `/residents/${name}`,
  plan: reviewStatus(plan && { done: plan[0], next: plan[1] }, TODAY),
  assessment: reviewStatus(assess && { done: assess[0], next: assess[1] }, TODAY),
})
const staff = (name: string, expired: string[] = [], missing: string[] = [], soon: string[] = []): StaffReadiness => ({ name, position: null, href: `/staff/${name}`, expired, missing, expiringSoon: soon })

test('dashboard lines count residents and staff, with plain notes and where each one links', () => {
  const residents = [res('A', ['2026-07-09', '2027-01-05'], ['2026-07-09', '2026-12-20']), res('B', ['2024-06-06', '2024-12-03'], null), res('C', null, ['2026-01-01', '2026-06-01'])]
  const people = [staff('S1'), staff('S2', ['TB test']), staff('S3', [], ['CPR'], ['Food handler'])]
  const [plans, assessments, certs] = readinessLines(residents, people)
  assert.deepEqual([plans.done, plans.total], [1, 3])
  assert.equal(plans.note, '1 past due · oldest 738 days · 1 missing or with no review date')
  assert.equal(plans.href, '/survey?part=plans')
  assert.deepEqual([assessments.done, assessments.total], [0, 3])
  assert.equal(assessments.note, '1 past due · oldest 193 days · 1 due within 14 days · 1 missing or with no review date')
  assert.deepEqual([certs.done, certs.total], [1, 3])
  assert.equal(certs.note, '1 person with an expired credential · 1 person missing a required one · 1 with one expiring within 30 days')
  assert.equal(certs.href, '/reports/staff/certifications')
  assert.equal(readinessLines([res('A', ['x', '2027-06-01'], ['x', '2027-06-01'])], []).every((l) => l.note === 'All current'), true)
  assert.equal(staffCurrent(people[0]), true)
})

test('the attention list: most urgent first; "everyone" includes the current ones', () => {
  const residents = [res('Soon', ['x', '2026-12-20'], ['x', '2027-06-01']), res('Fine', ['x', '2027-06-01'], ['x', '2027-06-01']), res('None', null, ['x', '2027-06-01']), res('Late', ['x', '2026-11-01'], ['x', '2027-06-01'])]
  assert.deepEqual(attentionList(residents, 'plans', false).map((r) => r.name), ['None', 'Late', 'Soon'])
  assert.deepEqual(attentionList(residents, 'assessments', false).map((r) => r.name), [])
  assert.deepEqual(attentionList(residents, 'all', true).map((r) => r.name), ['None', 'Late', 'Soon', 'Fine'])
})

test('staff standing comes from the certification checks', () => {
  const s = staffReadiness({
    employee: { fullName: 'Pat Example', position: 'Caregiver', recordId: 'r1', status: 'Active' },
    held: [
      { name: 'CPR', status: 'expired' },
      { name: 'TB test', status: 'expiring_7' },
      { name: 'First aid', status: 'expiring_60' },
    ],
    missing: ['Food handler'],
  } as never)
  assert.deepEqual(s.expired, ['CPR'])
  assert.deepEqual(s.expiringSoon, ['TB test'])
  assert.deepEqual(s.missing, ['Food handler'])
  assert.equal(s.href, '/staff/r1')
})

console.log(`\n${passed} passed`)
