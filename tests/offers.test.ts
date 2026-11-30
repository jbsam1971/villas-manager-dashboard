// Tests for the open-shift offer flow and texting rules (src/lib/scheduling/offers.ts, sms.ts). Plain Node.
//
// Run from `villas-manager-dashboard`:
//   node_modules/.bin/rolldown tests/offers.test.ts --format cjs --platform node --file "$TEMP/offers.test.cjs" && node "$TEMP/offers.test.cjs"

import assert from 'node:assert/strict'
import { rankCandidates } from '../src/lib/scheduling/candidates.ts'
import type { CandidateContext } from '../src/lib/scheduling/candidates.ts'
import type { ShiftStore } from '../src/lib/scheduling/claim.ts'
import { digitsOf, handleReply, offersExhausted, planOffers, sendOffers } from '../src/lib/scheduling/offers.ts'
import type { MessageEntry, Offer, OfferDeps, ShiftChange } from '../src/lib/scheduling/offers.ts'
import { FakeProvider, alreadyFilledText, isQuietHours, offerText, parseReply, shiftLabel } from '../src/lib/scheduling/sms.ts'
import type { Differential, Employee, Shift } from '../src/lib/scheduling/types.ts'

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

// ---------------------------------------------------------------- fixtures

const DIFFS: Differential[] = [{ type: 'Evening', amountPerHour: 1.5, multiplier: null, positionOverride: null }]
const MON = '2026-11-30'
const WEEK = '2026-11-29'

function emp(id: string, over: Partial<Employee> = {}): Employee {
  return { id, name: id, positionIds: ['CNA'], flsa: 'non_exempt', employmentType: 'FT', status: 'Active', payHistory: [], baseRate: 18, agencyRate: null, smsOptIn: true, maxHoursPerWeek: null, ...over }
}

function openShift(over: Partial<Shift> = {}): Shift {
  return {
    id: 'open1',
    date: MON,
    startMin: 14 * 60,
    endMin: 22 * 60,
    breakMinutes: 0,
    positionId: 'CNA',
    unit: 'Hall A',
    employeeId: null,
    status: 'open',
    source: 'call_off',
    isSameDay: false,
    pickupBonus: 3,
    differentialTypes: ['Evening'],
    templateId: 'Evening',
    version: 1,
    ...over,
  }
}

function ctxFor(staff: Employee[], shifts: Shift[]): CandidateContext {
  return {
    shifts,
    differentials: DIFFS,
    availability: {},
    timeOff: {},
    hrEligibility: Object.fromEntries(staff.map((e) => [e.id, { eligible: true, reason: null }])),
    pickupsThisMonth: {},
  }
}

function memoryStore(initial: Shift): ShiftStore & { current(): Shift } {
  let stored = { ...initial }
  return {
    async get() {
      await Promise.resolve()
      return { ...stored }
    },
    async compareAndSet(_id, expectedVersion, patch) {
      if (stored.version !== expectedVersion) return { ok: false }
      stored = { ...stored, ...patch, version: stored.version + 1 }
      return { ok: true, shift: { ...stored } }
    },
    current: () => ({ ...stored }),
  }
}

function makeDeps(shift: Shift, staff: Employee[]) {
  const provider = new FakeProvider()
  const shifts = memoryStore(shift)
  const offers = new Map<string, Offer>()
  const messages: MessageEntry[] = []
  const changes: ShiftChange[] = []
  let n = 0
  const phones: Record<string, string> = Object.fromEntries(staff.map((e, i) => [e.id, `(406) 555-01${String(i).padStart(2, '0')}`]))
  const deps: OfferDeps = {
    provider,
    shifts,
    community: 'Demo Community',
    phoneOf: (id) => phones[id] ?? null,
    nameOf: (id) => staff.find((e) => e.id === id)?.name ?? id,
    optedOut: new Set(),
    async saveOffer(o) {
      const saved = { ...o, id: `offer${++n}` }
      offers.set(saved.id, saved)
      return saved
    },
    async patchOffer(id, patch) {
      offers.set(id, { ...offers.get(id)!, ...patch })
    },
    async logMessage(m) {
      messages.push(m)
    },
    async logChange(c) {
      changes.push(c)
    },
    now: () => new Date('2026-11-30T09:00:00Z'),
  }
  return { deps, provider, shifts, offers, messages, changes, phones }
}

const NOW_MIN = Math.round(Date.UTC(2026, 10, 30) / 60_000) + 8 * 60 // Mon 8 AM

async function main() {
  console.log('Replies')
  await test('YES, NO, STOP, START and HELP are read whatever the case or punctuation', () => {
    assert.equal(parseReply('YES'), 'yes')
    assert.equal(parseReply(' yes! '), 'yes')
    assert.equal(parseReply('Yes please'), 'yes')
    assert.equal(parseReply('y'), 'yes')
    assert.equal(parseReply('No.'), 'no')
    assert.equal(parseReply('Stop'), 'stop')
    assert.equal(parseReply('STOP ALL'), 'stop')
    assert.equal(parseReply('stopall'), 'stop')
    assert.equal(parseReply('start'), 'start')
    assert.equal(parseReply('HELP'), 'help')
  })
  await test('only a lone STOP word opts someone out, so a sentence never does', () => {
    assert.equal(parseReply("please don't stop by"), 'unknown')
    assert.equal(parseReply('yes but stop texting me'), 'unknown')
    assert.equal(parseReply(''), 'unknown')
    assert.equal(parseReply('maybe'), 'unknown')
  })

  console.log('Wording and quiet hours')
  await test('the offer text names the shift, the pay and how to answer', () => {
    const t = offerText({ community: 'Demo Community', shift: openShift(), hourly: 23.25, bonus: 3 })
    assert.match(t, /Mon 11\/30 2p-10p CNA, Hall A/)
    assert.match(t, /\$23\.25\/hr incl\. \$3\.00 bonus/)
    assert.match(t, /YES/)
    assert.match(t, /STOP/)
    assert.equal(shiftLabel(openShift({ startMin: 390, unit: null })), 'Mon 11/30 6:30a-10p CNA')
  })
  await test('quiet hours can cross midnight', () => {
    assert.equal(isQuietHours(23 * 60, 22 * 60, 6 * 60), true)
    assert.equal(isQuietHours(2 * 60, 22 * 60, 6 * 60), true)
    assert.equal(isQuietHours(6 * 60, 22 * 60, 6 * 60), false)
    assert.equal(isQuietHours(12 * 60, 22 * 60, 6 * 60), false)
    assert.equal(isQuietHours(12 * 60, 9 * 60, 17 * 60), true)
    assert.equal(isQuietHours(12 * 60, 0, 0), false)
  })

  console.log('Who gets asked')
  const staff = [emp('ana', { payHistory: [{ effective: '2020-01-01', rate: 22 }] }), emp('ben'), emp('cy', { baseRate: 20 }), emp('dee', { employmentType: 'agency', agencyRate: 30, baseRate: null })]
  await test('a normal shift asks the no-overtime group first, then moves down a tier each time', () => {
    // ana already has 40 hours, so she is overtime; dee is agency.
    const base = Array.from({ length: 5 }, (_, i) => openShift({ id: `ana${i}`, employeeId: 'ana', status: 'scheduled', date: `2026-12-0${1 + i}`, startMin: 6 * 60, endMin: 14 * 60 }))
    const ranked = rankCandidates(staff, openShift(), ctxFor(staff, base))
    const first = planOffers(ranked, openShift(), NOW_MIN - 24 * 60 * 3)
    assert.equal(first.tier, 'no_ot')
    assert.deepEqual(first.recipients.map((c) => c.employee.id).sort(), ['ben', 'cy'])
    const second = planOffers(ranked, openShift(), NOW_MIN - 24 * 60 * 3, { afterTier: 'no_ot' })
    assert.equal(second.tier, 'ot')
    assert.deepEqual(second.recipients.map((c) => c.employee.id), ['ana'])
    const third = planOffers(ranked, openShift(), NOW_MIN - 24 * 60 * 3, { afterTier: 'ot' })
    assert.equal(third.tier, 'agency')
    assert.equal(planOffers(ranked, openShift(), NOW_MIN - 24 * 60 * 3, { afterTier: 'agency' }).recipients.length, 0)
  })
  await test('an urgent shift (starting in under 4 hours) asks everyone eligible at once', () => {
    const ranked = rankCandidates(staff, openShift(), ctxFor(staff, []))
    const plan = planOffers(ranked, openShift(), NOW_MIN) // 8 AM now, 2 PM start: 6 hours away
    assert.equal(plan.urgent, false)
    const urgent = planOffers(ranked, openShift(), Math.round(Date.UTC(2026, 10, 30) / 60_000) + 12 * 60)
    assert.equal(urgent.urgent, true)
    assert.equal(urgent.tier, 'all')
    assert.equal(urgent.recipients.length, ranked.length)
  })

  console.log('Sending')
  await test('offers go out as texts to people who allow texts and as app offers to the rest', async () => {
    const people = [emp('ben'), emp('cy', { smsOptIn: false })]
    const t = makeDeps(openShift(), people)
    const ranked = rankCandidates(people, openShift(), ctxFor(people, []))
    const made = await sendOffers(t.deps, openShift(), ranked, 'no_ot', { quiet: false, urgent: false })
    assert.equal(made.length, 2)
    assert.equal(t.provider.sent.length, 1)
    assert.equal(t.provider.sent[0].to, t.phones.ben)
    assert.equal(made.find((o) => o.employeeId === 'ben')!.channel, 'sms')
    assert.equal(made.find((o) => o.employeeId === 'cy')!.channel, 'push')
    assert.equal(made.find((o) => o.employeeId === 'cy')!.delivery, 'app')
    assert.equal(t.shifts.current().status, 'offered')
    assert.equal(t.messages.filter((m) => m.direction === 'out').length, 1)
  })
  await test('during quiet hours nobody is texted unless the shift is urgent', async () => {
    const people = [emp('ben')]
    const t = makeDeps(openShift(), people)
    const ranked = rankCandidates(people, openShift(), ctxFor(people, []))
    const held = await sendOffers(t.deps, openShift(), ranked, 'no_ot', { quiet: true, urgent: false })
    assert.equal(held[0].delivery, 'held')
    assert.equal(t.provider.sent.length, 0)
    const t2 = makeDeps(openShift(), people)
    const urgent = await sendOffers(t2.deps, openShift(), ranked, 'all', { quiet: true, urgent: true })
    assert.equal(urgent[0].delivery, 'sent')
    assert.equal(t2.provider.sent.length, 1)
  })
  await test('nobody is asked twice, and an opted-out number is never texted', async () => {
    const people = [emp('ben'), emp('cy')]
    const t = makeDeps(openShift(), people)
    t.deps.optedOut.add(digitsOf(t.phones.cy))
    const ranked = rankCandidates(people, openShift(), ctxFor(people, []))
    const first = await sendOffers(t.deps, openShift(), ranked, 'no_ot', { quiet: false, urgent: false })
    assert.equal(t.provider.sent.length, 1)
    assert.equal(first.find((o) => o.employeeId === 'cy')!.channel, 'push')
    const again = await sendOffers(t.deps, openShift(), ranked, 'no_ot', { quiet: false, urgent: false, existing: first })
    assert.equal(again.length, 0)
    assert.equal(t.provider.sent.length, 1)
  })
  await test('a failed send is recorded as failed, not lost', async () => {
    const people = [emp('ben')]
    const t = makeDeps(openShift(), people)
    t.provider.failFor.add(t.phones.ben)
    const ranked = rankCandidates(people, openShift(), ctxFor(people, []))
    const made = await sendOffers(t.deps, openShift(), ranked, 'no_ot', { quiet: false, urgent: false })
    assert.equal(made[0].delivery, 'failed')
    assert.equal(t.messages[0].status, 'failed')
  })

  console.log('Replies to an offer')
  async function setup(people: Employee[]) {
    const t = makeDeps(openShift(), people)
    const ranked = rankCandidates(people, openShift(), ctxFor(people, []))
    const made = await sendOffers(t.deps, openShift(), ranked, 'no_ot', { quiet: false, urgent: false })
    return { ...t, made }
  }
  await test('call-off to filled: first YES takes the shift, the rest are told it is filled, and it is logged', async () => {
    const people = [emp('ben'), emp('cy'), emp('dee2')]
    const t = await setup(people)
    const out = await handleReply(t.deps, 'open1', t.made, 'ben', 'YES')
    assert.equal(out.kind, 'filled')
    assert.equal(t.shifts.current().employeeId, 'ben')
    assert.equal(t.shifts.current().status, 'filled')
    const filledTexts = t.provider.sent.filter((m) => m.template === 'filled')
    assert.deepEqual(filledTexts.map((m) => m.employeeId).sort(), ['cy', 'dee2'])
    assert.equal(t.changes.length, 1)
    assert.equal(t.changes[0].newEmployee, 'ben')
    assert.deepEqual(t.provider.sent.filter((m) => m.template === 'confirmed').map((m) => m.employeeId), ['ben'])
    assert.equal([...t.offers.values()].find((o) => o.employeeId === 'ben')!.response, 'yes')
    assert.equal([...t.offers.values()].find((o) => o.employeeId === 'cy')!.response, 'no_reply')
  })
  await test('two YES replies at the same moment: one wins, the other is told it was already filled', async () => {
    const people = [emp('ben'), emp('cy')]
    const t = await setup(people)
    const [a, b] = await Promise.all([handleReply(t.deps, 'open1', t.made, 'ben', 'yes'), handleReply(t.deps, 'open1', t.made, 'cy', 'YES')])
    const kinds = [a.kind, b.kind].sort()
    assert.deepEqual(kinds, ['filled', 'lost'])
    assert.equal(t.changes.length, 1)
    const winner = t.shifts.current().employeeId!
    const loser = winner === 'ben' ? 'cy' : 'ben'
    assert.ok(t.provider.sent.some((m) => m.template === 'already_filled' && m.employeeId === loser))
    assert.equal(t.provider.sent.filter((m) => m.text === alreadyFilledText('Demo Community')).length, 1)
    // The loser hears about it once, not once as "already filled" and again as "filled".
    assert.equal(t.provider.sent.filter((m) => m.employeeId === loser && m.template !== 'offer').length, 1)
    assert.equal([...t.offers.values()].find((o) => o.employeeId === loser)!.response, 'yes')
  })
  await test('a YES that arrives after the shift was filled gets the already-filled text', async () => {
    const people = [emp('ben'), emp('cy')]
    const t = await setup(people)
    await handleReply(t.deps, 'open1', t.made, 'ben', 'YES')
    const late = await handleReply(t.deps, 'open1', t.made, 'cy', 'YES')
    assert.equal(late.kind, 'lost')
    assert.equal(t.shifts.current().employeeId, 'ben')
    assert.ok(t.provider.sent.some((m) => m.template === 'already_filled' && m.employeeId === 'cy'))
  })
  await test('someone asked in the app only (no texting) is never sent a text, even when they lose the race', async () => {
    const people = [emp('ben'), emp('cy', { smsOptIn: false })]
    const t = await setup(people)
    const [a, b] = await Promise.all([handleReply(t.deps, 'open1', t.made, 'ben', 'YES'), handleReply(t.deps, 'open1', t.made, 'cy', 'YES')])
    assert.deepEqual([a.kind, b.kind].sort(), ['filled', 'lost'])
    assert.equal(t.provider.sent.filter((m) => m.employeeId === 'cy').length, 0)
  })
  await test('a number that said STOP gets no filled or already-filled text afterwards', async () => {
    const people = [emp('ben'), emp('cy')]
    const t = await setup(people)
    await handleReply(t.deps, 'open1', t.made, 'cy', 'STOP')
    const sentToCy = t.provider.sent.filter((m) => m.employeeId === 'cy').length
    await handleReply(t.deps, 'open1', t.made, 'ben', 'YES')
    await handleReply(t.deps, 'open1', t.made, 'cy', 'YES')
    assert.equal(t.provider.sent.filter((m) => m.employeeId === 'cy').length, sentToCy)
  })
  await test('a last-moment check can refuse the YES, and the shift stays open for someone else', async () => {
    const people = [emp('ben'), emp('cy')]
    const t = await setup(people)
    const refused = await handleReply(t.deps, 'open1', t.made, 'ben', 'YES', { validate: (id) => (id === 'ben' ? 'You already have a shift at that time.' : null) })
    assert.equal(refused.kind, 'not_eligible')
    assert.equal(t.shifts.current().employeeId, null)
    const ok = await handleReply(t.deps, 'open1', t.made, 'cy', 'YES', { validate: (id) => (id === 'ben' ? 'no' : null) })
    assert.equal(ok.kind, 'filled')
  })
  await test('everyone saying NO reopens the shift and says it is time for the next tier', async () => {
    const people = [emp('ben'), emp('cy')]
    const t = await setup(people)
    const a = await handleReply(t.deps, 'open1', t.made, 'ben', 'no')
    assert.deepEqual(a, { kind: 'declined', exhausted: false })
    assert.equal(t.shifts.current().status, 'offered')
    const b = await handleReply(t.deps, 'open1', t.made, 'cy', 'No')
    assert.deepEqual(b, { kind: 'declined', exhausted: true })
    assert.equal(t.shifts.current().status, 'open')
    assert.equal(offersExhausted(t.made), true)
  })
  await test('STOP opts the number out, confirms once, and no later offer is texted to it', async () => {
    const people = [emp('ben'), emp('cy')]
    const t = await setup(people)
    const sentBefore = t.provider.sent.length
    const out = await handleReply(t.deps, 'open1', t.made, 'ben', 'STOP')
    assert.equal(out.kind, 'opt_out')
    assert.equal(t.provider.sent.length, sentBefore + 1)
    assert.equal(t.provider.sent[sentBefore].template, 'stop_ack')
    assert.equal(t.deps.optedOut.has(digitsOf(t.phones.ben)), true)
    // A new offer round skips texting ben.
    const t2shift = openShift({ id: 'open2' })
    const ranked = rankCandidates(people, t2shift, ctxFor(people, []))
    const before = t.provider.sent.length
    const made = await sendOffers(t.deps, t2shift, ranked, 'no_ot', { quiet: false, urgent: false })
    assert.equal(made.find((o) => o.employeeId === 'ben')!.channel, 'push')
    assert.equal(t.provider.sent.length, before + 1) // only cy was texted
    // START turns it back on.
    const back = await handleReply(t.deps, 'open1', t.made, 'ben', 'start')
    assert.equal(back.kind, 'opt_in')
    assert.equal(t.deps.optedOut.has(digitsOf(t.phones.ben)), false)
  })
  await test('HELP gets the help text; unknown replies and strangers are ignored safely', async () => {
    const people = [emp('ben')]
    const t = await setup(people)
    assert.equal((await handleReply(t.deps, 'open1', t.made, 'ben', 'help')).kind, 'help')
    assert.ok(t.provider.sent.some((m) => m.template === 'help'))
    assert.equal((await handleReply(t.deps, 'open1', t.made, 'ben', 'what?')).kind, 'unknown')
    assert.equal((await handleReply(t.deps, 'open1', t.made, 'someone-else', 'yes')).kind, 'no_offer')
    assert.equal(t.shifts.current().employeeId, null)
  })
  await test('every message in and out is written to the log', async () => {
    const people = [emp('ben'), emp('cy')]
    const t = await setup(people)
    await handleReply(t.deps, 'open1', t.made, 'ben', 'YES')
    const dirs = t.messages.map((m) => m.direction + ':' + m.template)
    assert.deepEqual(dirs.sort(), ['in:reply', 'out:confirmed', 'out:filled', 'out:offer', 'out:offer'])
  })

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
}

void main()
