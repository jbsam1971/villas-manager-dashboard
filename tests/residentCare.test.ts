// Tests for the resident People / Care plan / Safety rules (src/lib/residentCare.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/residentCare.test.ts --format cjs --platform node --file "$TEMP/residentCare.v1.test.cjs" && node "$TEMP/residentCare.v1.test.cjs"

import assert from 'node:assert/strict'
import { spanText, behaviorSummary, carePlanTasks, cleanAssistance, currentPlan, directivesFrom, groupByRole, interventionsToWatch, missingRoles, recentIncidents, reviewStatus, splitRoles, wanderingText } from '../src/lib/residentCare.ts'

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
const c = (o: Partial<Parameters<typeof groupByRole>[0][number]>) => ({ fullName: 'A', relationship: null, contactType: null, homePhone: null, cellPhone: null, workPhone: null, email: null, ...o })

test('roles are split from the platform text', () => {
  assert.deepEqual(splitRoles('Mental Health POA, Responsible party'), ['Mental Health POA', 'Responsible party'])
  assert.deepEqual(splitRoles(null), [])
})

test('contacts are grouped by role in nurse order; a person with two roles appears under both; no role goes last', () => {
  const g = groupByRole([
    c({ fullName: 'Pat', contactType: 'Financially responsible party' }),
    c({ fullName: 'Lee', contactType: 'Mental Health POA, Responsible party', cellPhone: '(555) 111-2222', homePhone: '(555) 333-4444' }),
    c({ fullName: 'Sam', contactType: 'Emergency contact' }),
    c({ fullName: 'Nobody Assigned' }),
  ])
  assert.deepEqual(g.map((x) => x.role), ['Emergency contact', 'Responsible party', 'Mental Health POA', 'Financially responsible party', 'Other contacts'])
  assert.equal(g[1].people[0].name, 'Lee')
  assert.equal(g[2].people[0].name, 'Lee')
  assert.deepEqual(g[1].people[0].phones, ['Cell (555) 111-2222', 'Home (555) 333-4444'])
})

test('a missing emergency contact or responsible party is reported, not hidden', () => {
  assert.deepEqual(missingRoles(groupByRole([])), ['Emergency contact', 'Responsible party'])
  assert.deepEqual(missingRoles(groupByRole([c({ contactType: 'Emergency contact' })])), ['Responsible party'])
})

test('advance directives: empty slots are dropped; gaps are named', () => {
  const d = directivesFrom([
    { type: 'Living Will', signed: true, dated: '03/01/2025', url: 'https://x/doc' },
    { type: null, signed: false, dated: null, url: null },
    { type: 'Durable POA', signed: false, dated: null, url: null },
  ])
  assert.equal(d.length, 2)
  assert.equal(d[0].dated, 'Mar 1, 2025')
  assert.deepEqual(d[0].gaps, [])
  assert.deepEqual(d[1].gaps, ['No date recorded', 'Not signed', 'No document attached'])
})

test('review status: overdue is red, soon is amber, later is green, none is said plainly', () => {
  const o = reviewStatus('11/20/2026', TODAY)
  assert.equal(o.tone, 'high')
  assert.equal(o.overdue, true)
  assert.match(o.text, /overdue by 14 days/)
  assert.equal(reviewStatus('12/04/2026', TODAY).text, 'Review due today')
  assert.equal(reviewStatus('12/10/2026', TODAY).tone, 'warn')
  assert.equal(reviewStatus('02/01/2027', TODAY).tone, 'ok')
  const none = reviewStatus(null, TODAY)
  assert.equal(none.tone, 'warn')
  assert.equal(none.overdue, false)
})

test('long spans are said in months or years, not hundreds of days', () => {
  assert.equal(spanText(1), '1 day')
  assert.equal(spanText(14), '14 days')
  assert.equal(spanText(90), '3 months')
  assert.equal(spanText(2671), '7.3 years')
  assert.match(reviewStatus('08/12/2019', TODAY).text, /overdue by 7.3 years/)
})

test('the current service plan is the newest by plan date', () => {
  const p = [
    { planDate: '06/06/2024', nextReview: 'a' },
    { planDate: '07/09/2026', nextReview: 'b' },
    { planDate: null, nextReview: 'c' },
  ]
  assert.equal(currentPlan(p)!.nextReview, 'b')
  assert.equal(currentPlan([]), undefined)
})

test('care tasks: the sort code is removed, repeats fold into one line, most hands-on first', () => {
  assert.equal(cleanAssistance('<!--04-->Total Assistance'), 'Total Assistance')
  const t = carePlanTasks([
    { service: 'Eating', category: 'Meal', assistance: '<!--03-->Moderate Assistance' },
    { service: 'Eating', category: 'Meal', assistance: '<!--03-->Moderate Assistance' },
    { service: 'Incontinence care', category: 'Continence', assistance: '<!--04-->Total Assistance' },
    { service: 'Feed Pterodactyl', category: 'null', assistance: '<!--04-->Total Assistance' },
    { service: null, category: null, assistance: null },
  ])
  assert.equal(t.length, 3)
  assert.deepEqual(t.map((x) => x.service), ['Feed Pterodactyl', 'Incontinence care', 'Eating'])
  assert.equal(t[0].category, '')
})

test('behaviors: discontinued ones are only counted; overdue reviews come first', () => {
  const b = (o: object) => ({ behavior: 'X', startedOn: null, nextReview: '02/01/2027', discontinued: false, details: '', ...o })
  const s = behaviorSummary([b({ behavior: 'Kicking' }), b({ behavior: 'Yelling', nextReview: '08/12/2019' }), b({ behavior: 'Old', discontinued: true })], TODAY)
  assert.deepEqual(s.active.map((x) => x.behavior), ['Yelling', 'Kicking'])
  assert.equal(s.active[0].review.overdue, true)
  assert.equal(s.discontinuedCount, 1)
})

test('wandering is never shown as a confirmed problem or as safe when the box is just unchecked', () => {
  assert.equal(wanderingText(null).tone, 'warn')
  assert.equal(wanderingText({ assessedOn: '05/03/2019', markedNoProblems: false }).tone, 'warn')
  assert.match(wanderingText({ assessedOn: '05/03/2019', markedNoProblems: false }).text, /Not marked as free/)
  assert.equal(wanderingText({ assessedOn: '05/03/2019', markedNoProblems: true }).tone, 'ok')
})

test('fall interventions: only those needing follow-up or not working are surfaced', () => {
  const i = (o: object) => ({ initiated: '11/01/2026', intervention: 'Bed alarm', effective: true, followUpRequired: false, reviewedOn: null, ...o })
  const w = interventionsToWatch([i({}), i({ effective: false, initiated: '11/05/2026' }), i({ followUpRequired: true, initiated: '11/20/2026' })])
  assert.equal(w.length, 2)
  assert.equal(w[0].initiated, '11/20/2026')
})

test('incidents: last 90 days only, newest first, and the family line says when nobody was told', () => {
  const r = recentIncidents(
    [
      { when: '11/01/2026 9:00AM', types: ['Fall'], description: 'a', familyNotified: '11/01/2026 10:00AM' },
      { when: '12/01/2026', types: ['Wandering'], description: 'b', familyNotified: null },
      { when: '05/01/2026', types: ['Fall'], description: 'old', familyNotified: null },
    ],
    TODAY,
  )
  assert.equal(r.length, 2)
  assert.equal(r[0].description, 'b')
  assert.equal(r[0].familyLine, 'Family notification not recorded')
  assert.match(r[1].familyLine, /^Family told /)
})

console.log(`\n${passed} passed`)
