// Tests for the "Needs attention today" cards and the overnight summary (src/lib/attention.ts), and the overdue-dose rule
// (src/lib/medPassByShift.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/attention.test.ts --format cjs --platform node --file "$TEMP/attention.test.cjs" && node "$TEMP/attention.test.cjs"

import assert from 'node:assert/strict'
import { buildAttentionCards, buildOvernight, openSlots } from '../src/lib/attention.ts'
import type { AttentionInput } from '../src/lib/attention.ts'
import type { Incident } from '../src/lib/incidents.ts'
import type { Transfer } from '../src/lib/transfers.ts'
import { reviewStatus } from '../src/lib/survey.ts'
import { minutesOverdue } from '../src/lib/medPassByShift.ts'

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

const NOW = new Date(2026, 11, 11, 9, 30)
const inc = (p: Partial<Incident>): Incident => ({ id: 'i', recordId: 'r', at: null, types: [], where: [], description: '', critical: false, reportedAt: null, nurseSigned: false, adminSigned: false, resident: { name: 'Pat Example', room: '102', href: '/residents/x' }, ...p })
const shift = (shiftName: string, required: number, scheduled: number) => ({ shift: shiftName, time: '6a – 2p', required, scheduled, status: '', tone: 'ok' as const })
const base: AttentionInput = { today: '2026-12-11', yesterday: '2026-12-10', now: NOW, overdueMeds: null, incidents: null, stateDue: [], openTooLong: [], watch: null, residents: null, shifts: null }

test('a dose is overdue when not given, no exception, and more than 60 minutes past its time', () => {
  assert.equal(minutesOverdue('AM', null, null, 9 * 60 + 30), 90)
  assert.equal(minutesOverdue('AM', null, null, 9 * 60), null)
  assert.equal(minutesOverdue('8:00am', null, '12/11/2026 8:05AM', 10 * 60), null)
  assert.equal(minutesOverdue('AM', 'Refused', null, 12 * 60), null)
  assert.equal(minutesOverdue('Bedtime', null, null, 10 * 60), null)
  assert.equal(minutesOverdue('Whenever', null, null, 10 * 60), null)
})

test('while loading every card says so', () => {
  const cards = buildAttentionCards(base)
  assert.equal(cards.length, 6)
  assert.ok(cards.every((c) => c.count === '…' && c.sub === 'Loading…'))
})

test('urgent cards come first; each card has its count, a plain line and where it goes', () => {
  const cards = buildAttentionCards({
    ...base,
    overdueMeds: { count: 3, oldestMinutes: 47 },
    incidents: [inc({ id: 'f', types: ['Fall'], at: new Date(2026, 11, 11, 2, 40) }), inc({ id: 'old', types: ['Fall'], at: new Date(2026, 11, 1) })],
    stateDue: [inc({ id: 's', critical: true })],
    openTooLong: [],
    watch: [{ name: 'Ray Example', signals: ['Weight down 6%'] }],
    residents: [
      { recordId: 'a', name: 'A', room: null, href: '', plan: reviewStatus({ done: 'x', next: '2026-01-01' }, '2026-12-11'), assessment: reviewStatus(null, '2026-12-11') },
      { recordId: 'b', name: 'B', room: null, href: '', plan: reviewStatus({ done: 'x', next: '2027-06-01' }, '2026-12-11'), assessment: reviewStatus({ done: 'x', next: '2026-12-15' }, '2026-12-11') },
    ],
    shifts: [shift('Day', 2, 2), shift('Evening', 2, 1)],
  })
  assert.deepEqual(cards.map((c) => c.area), ['Medications', 'Falls', 'Incidents', 'Clinical', 'Care plans', 'Staffing'])
  assert.equal(cards[0].sub, 'Oldest is 47 min past its time')
  assert.equal(cards[1].count, '1')
  assert.equal(cards[1].sub, 'Pat Example, 102')
  assert.equal(cards[1].href, '/incidents?view=falls&from=2026-12-10&to=2026-12-11')
  assert.equal(cards[2].label, 'State report not filed')
  assert.equal(cards[2].href, '/incidents?view=state')
  assert.equal(cards[3].sub, 'Ray Example: Weight down 6%')
  assert.equal(cards[4].count, '1')
  assert.equal(cards[4].sub, '1 resident with none on file')
  assert.equal(cards[5].count, '1')
  assert.equal(cards[5].sub, 'Evening 6a – 2p (1)')
})

test('nothing to do: cards say so and go last', () => {
  const cards = buildAttentionCards({ ...base, overdueMeds: { count: 0, oldestMinutes: 0 }, incidents: [], openTooLong: [inc({})], watch: [], residents: [], shifts: [shift('Day', 1, 1)] })
  assert.equal(cards[0].area, 'Incidents')
  assert.equal(cards[0].label, 'Reports open over 72 hours')
  assert.equal(cards[0].tone, 'med')
  assert.ok(cards.slice(1).every((c) => c.tone === 'ok'))
  assert.equal(cards.find((c) => c.area === 'Staffing')!.sub, 'Every shift is covered')
  assert.deepEqual(openSlots([shift('Day', 1, 3)]), [])
})

test('overnight: since 6 PM yesterday, in order, with a plain headline', () => {
  const transfer = { move: { id: 't', recordId: 'r', at: new Date(2026, 11, 11, 1, 15), type: 'Medical Transfer', reason: 'Short of breath', destination: '' }, outcome: 'out', outcomeAt: null, resident: { name: 'Lee Example', room: '104', href: '' } } as Transfer
  const o = buildOvernight({
    today: '2026-12-11',
    yesterday: '2026-12-10',
    incidents: [inc({ id: 'early', types: ['Fall'], at: new Date(2026, 11, 10, 17, 0) }), inc({ id: 'f', types: ['Fall'], at: new Date(2026, 11, 11, 2, 40) }), inc({ id: 'w', types: ['Wandering'], at: new Date(2026, 11, 10, 22, 5) })],
    transfers: [transfer],
    nightPass: { doses: 30, onTimePercent: 94 },
    shifts: [shift('Evening', 2, 1)],
    callOffsToday: 2,
  })
  assert.equal(o.headline, '1 fall and 1 other incident. 1 resident sent to the hospital. Night med pass 94% on time. 1 shift slot still open today.')
  assert.deepEqual(o.bullets, [
    'Pat Example (102): wandering at 10:05 PM.',
    'Pat Example (102): fall at 2:40 AM.',
    'Lee Example was sent to the hospital at 1:15 AM (Short of breath).',
    'Night pass: 30 doses, 94% given on time.',
    '2 call-offs for today.',
  ])
  assert.equal(o.sourceCount, 3)
  assert.equal(o.href, '/incidents?from=2026-12-10&to=2026-12-11')
  const quiet = buildOvernight({ today: '2026-12-11', yesterday: '2026-12-10', incidents: [], transfers: [], nightPass: null, shifts: null, callOffsToday: null })
  assert.equal(quiet.headline, 'No falls or incidents.')
  assert.deepEqual(quiet.bullets, ['Nothing was recorded since 6 PM yesterday.'])
})

console.log(`\n${passed} passed`)
