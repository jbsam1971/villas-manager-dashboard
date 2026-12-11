// Tests for the resident About me / Insurance / Documents / Timeline / Recent changes rules (src/lib/residentLife.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/residentLife.test.ts --format cjs --platform node --file "$TEMP/residentLife.v1.test.cjs" && node "$TEMP/residentLife.v1.test.cjs"

import assert from 'node:assert/strict'
import { changesFrom, clean, coverageFrom, dailyRhythm, documentAlerts, documentsFrom, expiryStatus, filterTimeline, foodFrom, followUpStatus, immunizationsFrom, interestsFrom, lifeStory, sortChanges, timelineFrom, whenMs } from '../src/lib/residentLife.ts'
import type { BioFacts, InfoFacts, InsuranceFacts, TimelineSources } from '../src/lib/residentLife.ts'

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

const TODAY = '2026-12-07'
const bio = (o: Partial<BioFacts> = {}): BioFacts => ({ profession: '', military: null, militaryDetail: '', hobbies: '', favoriteActivities: '', family: '', addressBefore: '', favoriteMemory: '', accomplishments: '', limitations: '', daysOfWorship: '', wakeUp: '', bedtime: '', naps: null, napTimes: '', hairAppointments: '', earlierPhotoUrl: null, ...o })
const info = (o: Partial<InfoFacts> = {}): InfoFacts => ({ religion: '', hospital: '', maritalStatus: '', placeOfBirth: '', languages: '', ethnicity: '', ...o })

test('text cleaning drops the word null, tags and spare spaces', () => {
  assert.equal(clean('null'), '')
  assert.equal(clean('  <b>Hi</b>&nbsp;there  '), 'Hi there')
  assert.equal(clean(null), '')
})

test('life story shows only what is recorded, in the order a caregiver talks about it', () => {
  const s = lifeStory(bio({ profession: 'Teacher', family: '4 children', military: true, militaryDetail: 'Navy' }), info({ placeOfBirth: 'Syracuse, Utah' }))
  assert.deepEqual(s.map((r) => r.label), ['Work', 'Military', 'Born in', 'Family'])
  assert.equal(s[1].value, 'Served: Navy')
  assert.deepEqual(lifeStory(null, null), [])
})

test('the day as the resident likes it: naps say yes or no only when answered', () => {
  const r = dailyRhythm(bio({ wakeUp: '8:00AM', naps: true, napTimes: 'after lunch' }), info({ religion: 'LDS' }))
  assert.deepEqual(r.map((x) => x.label), ['Usually wakes', 'Naps', 'Religion'])
  assert.equal(r[1].value, 'Yes, after lunch')
  assert.equal(dailyRhythm(bio({ naps: false }), null)[0].value, 'No')
  assert.deepEqual(dailyRhythm(bio(), info()), [])
})

test('interests: most important first, inactive ones dropped, the rank digit removed from the words', () => {
  const slot = (o: object) => ({ item: 'Crochet', importance: '3 Important', frequency: '', needsHelp: null, help: '', withOthers: null, comments: '', inactive: null, ...o })
  const r = interestsFrom([slot({}), slot({ item: 'Singing Time', importance: '4 Very Important' }), slot({ item: 'Old hobby', inactive: true }), slot({ item: '' })])
  assert.deepEqual(r.map((x) => x.item), ['Singing Time', 'Crochet'])
  assert.equal(r[0].importance, 'Very Important')
})

test('food list: empty answers are dropped; no list on file is null', () => {
  assert.equal(foodFrom(null), null)
  const f = foodFrom({ date: null, diet: '', requests: ['', 'No nuts'], allergies: ['null'], portion: 'Small', likes: [{ label: 'Dairy', value: 'Cheese' }, { label: 'Meat', value: '' }] })!
  assert.deepEqual(f.requests, ['No nuts'])
  assert.deepEqual(f.allergies, [])
  assert.equal(f.likes.length, 1)
})

test('coverage: plans with a company or policy are listed; missing numbers are said plainly', () => {
  const i: InsuranceFacts = {
    slots: [
      { kind: 'Primary', company: 'ABC Insurance', policy: '', group: '', effective: '04/11/2017', cardUrl: null },
      { kind: 'Secondary', company: '', policy: '', group: '', effective: null, cardUrl: null },
      { kind: 'Prescription', company: 'RX Insurance', policy: 'P1', group: '', effective: null, cardUrl: null },
    ],
    medicare: '',
    medicaid: '',
    hasMedicaid: true,
    medCardUrl: null,
    rep: 'Sam',
    repPhone: '555-1111',
  }
  const c = coverageFrom(i)
  assert.deepEqual(c.plans.map((p) => p.kind), ['Primary', 'Prescription'])
  assert.deepEqual(c.plans[0].gaps, ['Policy number not recorded'])
  assert.equal(c.plans[0].effectiveText, 'Apr 11, 2017')
  assert.equal(c.rep, 'Sam · 555-1111')
  assert.ok(c.gaps.some((g) => /Medicaid/.test(g)))
  assert.deepEqual(coverageFrom(null).gaps, ['No insurance company is recorded'])
})

test('a plan other than primary alone is flagged: no primary insurance is recorded', () => {
  const c = coverageFrom({ slots: [{ kind: 'Prescription', company: 'RX', policy: '', group: '', effective: null, cardUrl: null }], medicare: '', medicaid: '', hasMedicaid: null, medCardUrl: null, rep: '', repPhone: '' })
  assert.ok(c.gaps.includes('No primary insurance is recorded'))
})

test('follow-up: overdue is red with a readable span, soon is amber, none is nothing', () => {
  assert.equal(followUpStatus(null, TODAY), null)
  const o = followUpStatus('11/01/2026', TODAY)!
  assert.equal(o.tone, 'high')
  assert.match(o.text, /overdue by 36 days/)
  assert.match(followUpStatus('06/01/2026', TODAY)!.text, /overdue by 6 months/)
  assert.equal(followUpStatus('12/07/2026', TODAY)!.text, 'Follow-up due today')
  assert.equal(followUpStatus('12/10/2026', TODAY)!.tone, 'warn')
  assert.equal(followUpStatus('03/01/2027', TODAY)!.tone, 'ok')
})

test('immunizations: newest first, unnamed rows dropped', () => {
  const r = immunizationsFrom(
    [
      { name: 'Flu', date: '10/01/2025', notes: '', followUp: null, url: null },
      { name: 'Shingles', date: '11/14/2026', notes: 'arm', followUp: null, url: null },
      { name: '', date: '01/01/2020', notes: '', followUp: null, url: null },
    ],
    TODAY,
  )
  assert.deepEqual(r.map((x) => x.name), ['Shingles', 'Flu'])
  assert.equal(r[0].dateText, 'Nov 14, 2026')
})

test('documents: only real files, newest first, and the expected kinds that are absent are named', () => {
  const d = documentsFrom([
    { kind: 'Insurance card', title: 'Front', date: '01/01/2026', url: '/download/1' },
    { kind: 'Financial agreement', title: 'Signed', date: '06/01/2026', url: '/download/2' },
    { kind: 'Advance directive', title: 'Living Will', date: null, url: '' },
  ], TODAY)
  assert.deepEqual(d.docs.map((x) => x.kind), ['Financial agreement', 'Insurance card'])
  assert.deepEqual(d.missing, ['Medicare/Medicaid card', 'Advance directive'])
})

test('expiry: expired is red with a readable span, soon is amber, later is green, no date means not tracked', () => {
  assert.equal(expiryStatus(null, TODAY), null)
  const e = expiryStatus('11/01/2026', TODAY)!
  assert.equal(e.tone, 'high')
  assert.equal(e.state, 'expired')
  assert.match(e.text, /Expired 36 days ago/)
  assert.equal(expiryStatus('12/07/2026', TODAY)!.text, 'Expires today')
  assert.equal(expiryStatus('12/20/2026', TODAY)!.state, 'soon')
  assert.equal(expiryStatus('01/15/2027', TODAY)!.state, 'ok')
  assert.equal(expiryStatus('01/15/2027', TODAY)!.tone, 'ok')
})

test('documents needing attention come first: expired (longest first), then expiring soon, then the rest', () => {
  const doc = (kind: string, expires: string | null, date: string | null = null) => ({ kind, title: kind, date, url: '/d/' + kind, expires })
  const d = documentsFrom([doc('Photo ID', '03/01/2028', '01/01/2026'), doc('TB test', '12/20/2026'), doc('Insurance card', '10/01/2026'), doc('Advance directive', '11/20/2026'), doc('Other', null, '06/01/2026')], TODAY)
  assert.deepEqual(d.docs.map((x) => x.kind), ['Insurance card', 'Advance directive', 'TB test', 'Other', 'Photo ID'])
  assert.deepEqual(d.missing, ['Medicare/Medicaid card'])
})

test('banner alerts name the expired and expiring-soon documents; files without an expiry date are ignored', () => {
  const a = documentAlerts(
    [
      { kind: 'TB test', title: 'TB test', date: null, url: '/a', expires: '11/01/2026' },
      { kind: 'Photo ID', title: 'Driver license', date: null, url: '/b', expires: '12/15/2026' },
      { kind: 'Other', title: 'x', date: null, url: '/c', expires: null },
      { kind: 'Insurance card', title: 'y', date: null, url: '', expires: '01/01/2020' },
    ],
    TODAY,
  )
  assert.deepEqual(a.expired, ['TB test'])
  assert.deepEqual(a.soon, ['Photo ID (Driver license)'])
})

test('a document listed on Resident Documents shows and is checked for expiry before its file is attached', () => {
  const items = [
    { kind: 'TB test', title: 'TB test', date: null, url: '', expires: '11/01/2026', filed: true },
    { kind: 'Insurance card', title: 'Primary insurance card', date: null, url: '' },
  ]
  const d = documentsFrom(items, TODAY)
  assert.deepEqual(d.docs.map((x) => x.kind), ['TB test'])
  assert.equal(d.docs[0].status!.state, 'expired')
  assert.deepEqual(documentAlerts(items, TODAY).expired, ['TB test'])
})

test('time of day is read for ordering within a day', () => {
  assert.ok(whenMs('01/29/2019 6:59PM') > whenMs('01/29/2019 6:59AM'))
  assert.ok(whenMs('01/29/2019 12:30AM') < whenMs('01/29/2019 1:00AM'))
  assert.ok(whenMs('01/29/2019') < whenMs('01/29/2019 1:00AM'))
  assert.equal(whenMs(null), -Infinity)
})

const src = (o: Partial<TimelineSources> = {}): TimelineSources => ({ nursing: [], shift: [], incidents: [], vitals: [], moves: [], immunizations: [], ...o })

test('timeline merges every source, newest first, undated last, with who wrote it', () => {
  const t = timelineFrom(
    src({
      nursing: [{ when: '01/28/2019', type: 'Alert charting', text: 'Resting', by: 'Cara Crane' }],
      shift: [{ when: '12/01/2026 6:59AM', type: '', title: 'Notes for the 1st', text: 'Quiet night', by: 'Kristine Squire' }],
      incidents: [{ when: '12/01/2026 9:00AM', types: ['Fall'], description: 'Slipped', by: '' }],
      vitals: [{ when: '11/20/2026 8:00AM', bp: '165/80', heartRate: '72', temp: '98.0', o2: '', resp: '', weight: '', note: '', by: 'Karen' }],
      moves: [{ when: null, type: 'Hospital', by: '' }],
    }),
  )
  assert.deepEqual(t.map((e) => e.kind), ['Incident', 'Shift note', 'Vitals', 'Nursing note', 'Move'])
  assert.equal(t[0].whenText, 'Dec 1, 2026 · 9:00AM')
  assert.equal(t[1].by, 'Kristine Squire')
  assert.equal(t[2].detail, 'BP 165/80 · Pulse 72 · Temp 98.0')
  assert.equal(t[4].whenText, 'No date recorded')
})

test('timeline filters', () => {
  const t = timelineFrom(src({ nursing: [{ when: '01/28/2019', type: '', text: 'a', by: '' }], incidents: [{ when: '01/29/2019', types: ['Fall'], description: '', by: '' }], immunizations: [{ when: '01/30/2019', name: 'Flu', notes: '', by: '' }] }))
  assert.equal(filterTimeline(t, 'all').length, 3)
  assert.deepEqual(filterTimeline(t, 'notes').map((e) => e.kind), ['Nursing note'])
  assert.deepEqual(filterTimeline(t, 'incidents').map((e) => e.kind), ['Incident'])
  assert.deepEqual(filterTimeline(t, 'other').map((e) => e.kind), ['Immunization'])
})

test('recent changes: adding an entry is said, edits list what changed, unchanged fields are left out', () => {
  const lines = changesFrom('Insurance', [
    { at: '2026-12-04T19:33:21Z', kind: 'CREATE', by: 'Jennifer', changes: [{ label: 'x', before: '', after: 'y' }] },
    { at: '2026-12-05T10:00:00Z', kind: 'UPDATE', by: 'Sam', changes: [{ label: 'Insurance Company', before: 'ABC', after: 'XYZ' }, { label: 'Notes', before: 'same', after: 'same' }, { label: 'Group', before: '', after: 'G1' }] },
  ])
  assert.equal(lines[0].summary, 'Added this entry')
  assert.deepEqual(lines[0].details, [])
  assert.equal(lines[1].summary, 'Changed 2 fields')
  assert.deepEqual(lines[1].details, ['Insurance Company: “ABC” → “XYZ”', 'Group: set to “G1”'])
  assert.equal(sortChanges(lines)[0].by, 'Sam')
})

test('recent changes: long lists are cut with a count', () => {
  const many = Array.from({ length: 7 }, (_, i) => ({ label: `F${i}`, before: 'a', after: 'b' }))
  const [l] = changesFrom('Bio', [{ at: '2026-12-05T10:00:00Z', kind: 'UPDATE', by: 'Sam', changes: many }])
  assert.equal(l.details.length, 5)
  assert.equal(l.details[4], '…and 3 more')
})

console.log(`\n${passed} passed`)
