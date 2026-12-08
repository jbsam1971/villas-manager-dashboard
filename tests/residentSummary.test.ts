// Tests for the resident safety banner rules (src/lib/residentSummary.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/residentSummary.test.ts --format cjs --platform node --file "$TEMP/residentSummary.v1.test.cjs" && node "$TEMP/residentSummary.v1.test.cjs"

import assert from 'node:assert/strict'
import { bannerFacts, buildFlags, codeStatusFrom, fallsFrom, latestBy, pickProfilePhoto } from '../src/lib/residentSummary.ts'
import type { SafetyInput } from '../src/lib/residentSummary.ts'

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
const base = (o: Partial<SafetyInput> = {}): SafetyInput => ({ allergies: [], fall: null, diet: null, hospiceAgency: '', resistantInfection: false, watch: [], codeStatus: null, today: TODAY, ...o })
const flag = (f: ReturnType<typeof buildFlags>, key: string) => f.find((x) => x.key === key)!

test('nothing recorded is said plainly, never shown as all clear', () => {
  const f = buildFlags(base())
  assert.equal(flag(f, 'allergies').value, 'None recorded')
  assert.equal(flag(f, 'allergies').tone, 'warn')
  assert.equal(flag(f, 'code').value, 'Not recorded')
  assert.equal(flag(f, 'falls').value, 'Not assessed')
  assert.equal(flag(f, 'diet').value, 'No diet order recorded')
  assert.ok(f.every((x) => x.tone !== 'ok'))
})

test('a recorded code status other than full code stands out in red and sorts first', () => {
  const f = buildFlags(base({ codeStatus: { text: 'DNR', standsOut: true } }))
  assert.equal(f[0].key, 'code')
  assert.equal(f[0].tone, 'high')
  assert.equal(buildFlags(base({ codeStatus: { text: 'Full code', standsOut: false } })).find((x) => x.key === 'code')!.tone, 'info')
})

test('a severe allergy is red, a mild one amber, and long lists are shortened', () => {
  assert.equal(flag(buildFlags(base({ allergies: [{ name: 'Penicillin', severity: 'Severe' }] })), 'allergies').tone, 'high')
  const many = buildFlags(base({ allergies: ['A', 'B', 'C', 'D', 'E'].map((n) => ({ name: n, severity: 'Mild' })) }))
  assert.equal(flag(many, 'allergies').value, 'A, B, C +2 more')
  assert.equal(flag(many, 'allergies').tone, 'warn')
})

test('fall risk: higher risk or a recent fall is red; an old assessment says reassessment is due', () => {
  const fall = (o: Partial<NonNullable<SafetyInput['fall']>>) => ({ assessedOn: '12/01/2026', score: 2, level: '1-3 Lower Risk', recentFalls: 0, lastFallOn: null, ...o })
  assert.equal(flag(buildFlags(base({ fall: fall({}) })), 'falls').tone, 'ok')
  assert.equal(flag(buildFlags(base({ fall: fall({ level: '7+ Higher Risk', score: 8 }) })), 'falls').tone, 'high')
  assert.equal(flag(buildFlags(base({ fall: fall({ recentFalls: 1 }) })), 'falls').tone, 'high')
  const old = flag(buildFlags(base({ fall: fall({ assessedOn: '06/01/2026' }) })), 'falls')
  assert.equal(old.tone, 'warn')
  assert.match(old.detail ?? '', /Reassessment due/)
})

test('falls in incident reports: only the type Fall, only the last 120 days', () => {
  const r = fallsFrom(
    [
      { when: '12/01/2026 9:00AM', types: ['Fall'] },
      { when: '10/15/2026', types: ['Fall', 'Resident Injury'] },
      { when: '05/01/2026', types: ['Fall'] },
      { when: '12/02/2026', types: ['Wandering'] },
    ],
    TODAY,
  )
  assert.equal(r.recentFalls, 2)
  assert.equal(r.lastFallOn, '12/01/2026 9:00AM')
  assert.equal(fallsFrom([], TODAY).lastFallOn, null)
})

test('diet shows the first line of the order and a swallowing problem in red', () => {
  const d = flag(buildFlags(base({ diet: { order: 'Pureed\nNo nuts', assessedOn: '11/20/2026', swallowing: false } })), 'diet')
  assert.equal(d.value, 'Pureed')
  assert.equal(d.tone, 'high')
  assert.match(d.detail ?? '', /Swallowing problem/)
})

test('hospice, resistant infection and watch items appear only when they apply', () => {
  const none = buildFlags(base()).map((x) => x.key)
  assert.ok(!none.includes('hospice') && !none.includes('infection') && !none.includes('watch'))
  const f = buildFlags(base({ hospiceAgency: 'Comfort Care', resistantInfection: true, watch: ['Low O2', 'High BP'] }))
  assert.equal(flag(f, 'hospice').value, 'Comfort Care')
  assert.equal(flag(f, 'infection').tone, 'high')
  assert.equal(flag(f, 'watch').value, 'Low O2; High BP')
})

test('banner: age, birth date and length of stay in plain words', () => {
  const b = bannerFacts('03/03/1942', '01/12/2026', TODAY)
  assert.equal(b.ageText, '84 years old · born Mar 3, 1942')
  assert.match(b.stayText, /^Moved in Jan 12, 2026 · 10 months$/)
  assert.deepEqual(bannerFacts(null, null, TODAY), { ageText: '', stayText: '' })
})

test('latestBy picks the newest dated entry', () => {
  const e = [{ d: '01/01/2026' }, { d: '11/05/2026' }, { d: '' }]
  assert.equal(latestBy(e, (x) => x.d)!.d, '11/05/2026')
  assert.equal(latestBy([], (x: { d: string }) => x.d), undefined)
})

test('the profile photo is a displayed portrait or untitled photo, never an event photo; newest wins', () => {
  const p = (title: string, date: string, display = true, url = `u-${title}-${date}`) => ({ title, date, display, url })
  assert.equal(pickProfilePhoto([p('Freda Birthday', '04/19/2017')]), null, 'an event photo is not a portrait')
  assert.equal(pickProfilePhoto([p('', '01/01/2020', false)]), null, 'not marked Display')
  assert.equal(pickProfilePhoto([p('', '01/01/2020', true, '')]), null, 'no picture address')
  assert.equal(pickProfilePhoto([p('', '01/01/2020'), p('', '05/05/2021')])!.date, '05/05/2021')
  assert.equal(pickProfilePhoto([p('', '05/05/2021'), p('Profile photo', '01/01/2020')])!.title, 'Profile photo', 'a titled portrait beats untitled ones')
  assert.equal(pickProfilePhoto([]), null)
})

test('code status: Yes means DNR (as Jennifer set it), No is full code, blank is not recorded', () => {
  assert.deepEqual(codeStatusFrom(true), { text: 'DNR', standsOut: true })
  assert.deepEqual(codeStatusFrom(false), { text: 'Full code', standsOut: false })
  assert.equal(codeStatusFrom(null), null)
})

test('care plan alert: overdue review is red, no plan is amber, a healthy or still-loading plan adds nothing', () => {
  assert.ok(!buildFlags(base()).some((x) => x.key === 'care'), 'unknown while loading: no flag')
  assert.ok(!buildFlags(base({ carePlan: { nextReview: '02/01/2027' } })).some((x) => x.key === 'care'))
  const o = flag(buildFlags(base({ carePlan: { nextReview: '11/20/2026' } })), 'care')
  assert.equal(o.tone, 'high')
  assert.equal(o.target, 'care')
  assert.match(o.detail ?? '', /Overdue by 14 days/)
  assert.equal(flag(buildFlags(base({ carePlan: null })), 'care').tone, 'warn')
})

test('document alert: expired is red, expiring soon is amber, none or still loading adds nothing', () => {
  assert.ok(!buildFlags(base()).some((x) => x.key === 'docs'), 'unknown while loading: no flag')
  assert.ok(!buildFlags(base({ documents: { expired: [], soon: [] } })).some((x) => x.key === 'docs'))
  const e = flag(buildFlags(base({ documents: { expired: ['TB test', 'Photo ID', 'Insurance card'], soon: ['x'] } })), 'docs')
  assert.equal(e.tone, 'high')
  assert.equal(e.value, '3 expired')
  assert.equal(e.detail, 'TB test, Photo ID +1 more')
  assert.equal(e.target, 'coverage')
  assert.equal(flag(buildFlags(base({ documents: { expired: [], soon: ['TB test'] } })), 'docs').tone, 'warn')
})

test('flags open the right section: fall risk opens Safety, code status opens People and legal', () => {
  const f = buildFlags(base({ codeStatus: { text: 'DNR', standsOut: true } }))
  assert.equal(flag(f, 'falls').target, 'safety')
  assert.equal(flag(f, 'code').target, 'people')
})

console.log(`\n${passed} passed`)
