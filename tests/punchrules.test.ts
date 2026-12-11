// Tests for the punch rules (src/lib/timekeeping/punchrules.ts): what the time clock accepts and refuses. Plain Node.
//
// Run from `villas-manager-dashboard`:
//   node_modules/.bin/rolldown tests/punchrules.test.ts --format cjs --platform node --file "$TEMP/punchrules.test.cjs" && node "$TEMP/punchrules.test.cjs"

import assert from 'node:assert/strict'
import type { Shift } from '../src/lib/scheduling/types.ts'
import { minuteOfDate } from '../src/lib/timekeeping/engine.ts'
import {
  availableActions, checkPunch, clockStatus, DEFAULT_PUNCH_POLICY, distanceFeet, FakeFaceMatch, matchShift, onTheClock,
  serverTimeForQueued, statusLine, syncQueue, validateFixRequest,
} from '../src/lib/timekeeping/punchrules.ts'
import type { PunchAttempt, PunchPolicy, QueuedPunch } from '../src/lib/timekeeping/punchrules.ts'
import type { Punch, PunchType } from '../src/lib/timekeeping/types.ts'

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

const hm = (s: string): number => {
  const [h, m] = s.split(':').map(Number)
  return h * 60 + m
}
const at = (date: string, time: string): number => minuteOfDate(date, hm(time))

let pn = 0
function punch(type: PunchType, date: string, time: string, employeeId = 'e1'): Punch {
  return { id: `p${++pn}`, employeeId, type, at: at(date, time) }
}
function shift(date: string, from: string, to: string, employeeId: string | null = 'e1'): Shift {
  return { id: `s-${date}-${from}`, date, startMin: hm(from), endMin: hm(to), breakMinutes: 0, positionId: 'CNA', unit: null, employeeId, status: 'scheduled', source: 'schedule', isSameDay: false, pickupBonus: 0, differentialTypes: [], templateId: null, version: 1 }
}

const HOME = { lat: 45.7833, lng: -108.5007 }
const INSIDE = { lat: 45.7834, lng: -108.5006 } // about 50 feet away
const FAR = { lat: 45.7733, lng: -108.5007 } // about 3.6 miles away
const POLICY: PunchPolicy = { ...DEFAULT_PUNCH_POLICY, location: HOME, radiusFeet: 300 }

const DAY = shift('2026-11-18', '06:00', '14:00')

function attempt(over: Partial<PunchAttempt> = {}): PunchAttempt {
  return {
    type: 'in',
    at: at('2026-11-18', '05:58'),
    employeeId: 'e1',
    status: { state: 'out', since: null, lastPunch: null },
    shifts: [DAY],
    policy: POLICY,
    device: { kind: 'phone', registered: true },
    location: { kind: 'point', point: INSIDE },
    photo: { kind: 'score', score: 0.95 },
    ...over,
  }
}

async function main() {
  console.log('Punch rules')

  // ---- clock state
  await test('state: no punches means out; in; break; out again', () => {
    const now = at('2026-11-18', '12:00')
    assert.equal(clockStatus([], 'e1', now).state, 'out')
    assert.equal(clockStatus([punch('in', '2026-11-18', '06:00')], 'e1', now).state, 'in')
    assert.equal(clockStatus([punch('in', '2026-11-18', '06:00'), punch('break_start', '2026-11-18', '10:00')], 'e1', now).state, 'break')
    assert.equal(clockStatus([punch('in', '2026-11-18', '06:00'), punch('break_start', '2026-11-18', '10:00'), punch('break_end', '2026-11-18', '10:30')], 'e1', now).state, 'in')
    assert.equal(clockStatus([punch('in', '2026-11-18', '06:00'), punch('out', '2026-11-18', '11:00')], 'e1', now).state, 'out')
  })
  await test('state ignores other people and punches in the future', () => {
    const now = at('2026-11-18', '07:00')
    const ps = [punch('in', '2026-11-18', '06:00', 'someone-else'), punch('in', '2026-11-18', '08:00')]
    assert.equal(clockStatus(ps, 'e1', now).state, 'out')
  })
  await test('state: a punch-in from a day ago that never closed counts as forgotten (out)', () => {
    const s = clockStatus([punch('in', '2026-11-17', '06:00')], 'e1', at('2026-11-18', '06:00'))
    assert.equal(s.state, 'out')
  })
  await test('on the clock lists people in or on a break, with their start', () => {
    const ps = [punch('in', '2026-11-18', '06:00', 'a'), punch('in', '2026-11-18', '06:05', 'b'), punch('break_start', '2026-11-18', '10:00', 'b'), punch('in', '2026-11-18', '06:10', 'c'), punch('out', '2026-11-18', '09:00', 'c')]
    const list = onTheClock(ps, at('2026-11-18', '10:10'))
    assert.deepEqual(list.map((x) => x.employeeId).sort(), ['a', 'b'])
    assert.equal(list.find((x) => x.employeeId === 'b')?.onBreak, true)
  })
  await test('buttons offered per state', () => {
    assert.deepEqual(availableActions('out'), ['in'])
    assert.deepEqual(availableActions('in'), ['out', 'break_start'])
    assert.deepEqual(availableActions('break'), ['break_end'])
  })
  await test('status line reads in plain words', () => {
    assert.equal(statusLine({ state: 'out', since: null, lastPunch: null }, 0), 'Not clocked in')
    const inn = punch('in', '2026-11-18', '06:00')
    assert.equal(statusLine({ state: 'in', since: inn.at, lastPunch: inn }, at('2026-11-18', '09:12')), 'On the clock since 6:00 AM (3 h 12 min)')
  })

  await test('status line shows the day when the last clock-out was not today', () => {
    const out = punch('out', '2026-11-30', '14:08')
    assert.equal(statusLine({ state: 'out', since: out.at, lastPunch: out }, at('2026-12-01', '10:16')), 'Last clocked out 11/30 at 2:08 PM')
    assert.equal(statusLine({ state: 'out', since: out.at, lastPunch: out }, at('2026-11-30', '15:00')), 'Clocked out at 2:08 PM')
  })
  await test('a very late clock-in says hours, not 256 minutes, and has no check mark for it', () => {
    const d = checkPunch(attempt({ at: at('2026-11-18', '10:16') }))
    assert.equal(d.allowed, true)
    assert.match(d.warnings[0], /4 hours 16 minutes late/)
    assert.ok(d.checks.every((c) => c.ok))
  })

  // ---- distance
  await test('distance: same point is zero; about 50 feet is near; miles away is far', () => {
    assert.equal(Math.round(distanceFeet(HOME, HOME)), 0)
    const near = distanceFeet(HOME, INSIDE)
    assert.ok(near > 20 && near < 120, `near ${near}`)
    assert.ok(distanceFeet(HOME, FAR) > 3000)
  })

  // ---- clock in
  await test('clock in: on time, inside, photo ok is allowed with three ticks', () => {
    const d = checkPunch(attempt())
    assert.equal(d.allowed, true)
    assert.deepEqual(d.reasons, [])
    assert.equal(d.inside, true)
    assert.equal(d.shiftId, DAY.id)
    assert.ok(d.checks.every((c) => c.ok))
    assert.ok(d.checks.some((c) => /Inside the building/.test(c.label)))
  })
  await test('clock in: outside the building is refused with the distance and the way out', () => {
    const d = checkPunch(attempt({ location: { kind: 'point', point: FAR } }))
    assert.equal(d.allowed, false)
    assert.equal(d.inside, false)
    assert.match(d.reasons[0], /ft from the building/)
    assert.match(d.reasons[0], /Fix a punch/)
  })
  await test('clock in: location blocked is refused', () => {
    const d = checkPunch(attempt({ location: { kind: 'unavailable' } }))
    assert.equal(d.allowed, false)
    assert.match(d.reasons[0], /location is turned off/i)
    assert.equal(d.inside, null)
  })
  await test('clock in: photo that does not match is refused; blocked camera is refused; photo not required is fine', () => {
    assert.match(checkPunch(attempt({ photo: { kind: 'score', score: 0.4 } })).reasons[0], /didn't match/)
    assert.match(checkPunch(attempt({ photo: { kind: 'unavailable' } })).reasons[0], /camera is blocked/i)
    assert.equal(checkPunch(attempt({ photo: { kind: 'none' }, policy: { ...POLICY, photoRequired: false } })).allowed, true)
  })
  await test('clock in: too early is refused and says when to come back', () => {
    const d = checkPunch(attempt({ at: at('2026-11-18', '05:40') }))
    assert.equal(d.allowed, false)
    assert.match(d.reasons[0], /too early/i)
    assert.match(d.reasons[0], /5:53 AM/)
  })
  await test('clock in: right at the early limit is allowed', () => {
    assert.equal(checkPunch(attempt({ at: at('2026-11-18', '05:53') })).allowed, true)
    assert.equal(checkPunch(attempt({ at: at('2026-11-18', '05:52') })).allowed, false)
  })
  await test('clock in: late is allowed with a warning; within tolerance has none', () => {
    const late = checkPunch(attempt({ at: at('2026-11-18', '06:20') }))
    assert.equal(late.allowed, true)
    assert.match(late.warnings[0], /20 minutes late/)
    assert.deepEqual(checkPunch(attempt({ at: at('2026-11-18', '06:05') })).warnings, [])
  })
  await test('clock in: no shift scheduled is allowed with an approval warning and no shift id', () => {
    const d = checkPunch(attempt({ shifts: [] }))
    assert.equal(d.allowed, true)
    assert.equal(d.shiftId, null)
    assert.match(d.warnings[0], /No shift is scheduled/)
  })
  await test('clock in: an unregistered device, or a kind the policy does not allow, is refused', () => {
    assert.match(checkPunch(attempt({ device: { kind: 'phone', registered: false } })).reasons[0], /isn't set up/)
    assert.match(checkPunch(attempt({ policy: { ...POLICY, allowedDevices: ['kiosk'] } })).reasons[0], /isn't allowed/)
  })
  await test('clock in: the kiosk skips the location check', () => {
    const d = checkPunch(attempt({ device: { kind: 'kiosk', registered: true }, location: { kind: 'unavailable' } }))
    assert.equal(d.allowed, true)
    assert.equal(d.inside, null)
  })
  await test('clock in twice is refused; clock in while on a break points to End break', () => {
    const inn = punch('in', '2026-11-18', '06:00')
    assert.match(checkPunch(attempt({ status: { state: 'in', since: inn.at, lastPunch: inn } })).reasons[0], /already clocked in since 6:00 AM/)
    const brk = punch('break_start', '2026-11-18', '10:00')
    assert.match(checkPunch(attempt({ status: { state: 'break', since: brk.at, lastPunch: brk } })).reasons[0], /End break/)
  })
  await test('every refusal is listed, not just the first', () => {
    const d = checkPunch(attempt({ location: { kind: 'point', point: FAR }, photo: { kind: 'score', score: 0.1 } }))
    assert.equal(d.reasons.length, 2)
  })

  // ---- clock out and breaks
  const IN = punch('in', '2026-11-18', '06:00')
  const onClock = { state: 'in' as const, since: IN.at, lastPunch: IN }
  await test('clock out: needs to be clocked in; not allowed on a break', () => {
    assert.match(checkPunch(attempt({ type: 'out', at: at('2026-11-18', '14:00') })).reasons[0], /not clocked in/)
    const brk = punch('break_start', '2026-11-18', '10:00')
    assert.match(checkPunch(attempt({ type: 'out', at: at('2026-11-18', '14:00'), status: { state: 'break', since: brk.at, lastPunch: brk } })).reasons[0], /End your break/)
  })
  await test('clock out: on time is allowed and matched to the shift; staying past tolerance warns', () => {
    const ok = checkPunch(attempt({ type: 'out', at: at('2026-11-18', '14:03'), status: onClock }))
    assert.equal(ok.allowed, true)
    assert.equal(ok.shiftId, DAY.id)
    assert.deepEqual(ok.warnings, [])
    const stay = checkPunch(attempt({ type: 'out', at: at('2026-11-18', '14:40'), status: onClock }))
    assert.equal(stay.allowed, true)
    assert.match(stay.warnings[0], /40 minutes past the end/)
  })
  await test('clock out also needs to be inside and photo checked', () => {
    const d = checkPunch(attempt({ type: 'out', at: at('2026-11-18', '14:00'), status: onClock, location: { kind: 'point', point: FAR } }))
    assert.equal(d.allowed, false)
    assert.match(d.reasons[0], /clock out/)
  })
  await test('breaks: start only when in; end only on a break; no photo or place needed', () => {
    const start = checkPunch(attempt({ type: 'break_start', at: at('2026-11-18', '10:00'), status: onClock, location: { kind: 'unavailable' }, photo: { kind: 'none' } }))
    assert.equal(start.allowed, true)
    assert.match(checkPunch(attempt({ type: 'break_start', at: at('2026-11-18', '10:00') })).reasons[0], /not clocked in/)
    assert.match(checkPunch(attempt({ type: 'break_end', at: at('2026-11-18', '10:30'), status: onClock })).reasons[0], /not on a break/)
    const brk = punch('break_start', '2026-11-18', '10:00')
    assert.equal(checkPunch(attempt({ type: 'break_end', at: at('2026-11-18', '10:30'), status: { state: 'break', since: brk.at, lastPunch: brk } })).allowed, true)
  })

  // ---- shift matching
  await test('shift match: an overnight shift is found after midnight; cancelled shifts and other people are ignored', () => {
    const night = shift('2026-11-18', '22:00', '06:00')
    assert.equal(matchShift([night], 'e1', at('2026-11-19', '05:30'), false)?.id, night.id)
    assert.equal(matchShift([{ ...night, status: 'cancelled' }], 'e1', at('2026-11-18', '21:55'), true), null)
    assert.equal(matchShift([night], 'someone-else', at('2026-11-18', '21:55'), true), null)
  })
  await test('shift match: clock-in picks the next shift, not yesterday\'s finished one', () => {
    const yesterday = shift('2026-11-17', '06:00', '14:00')
    const today = shift('2026-11-18', '06:00', '14:00')
    assert.equal(matchShift([yesterday, today], 'e1', at('2026-11-18', '05:55'), true)?.id, today.id)
  })

  // ---- the fake face match
  await test('fake face match: a mismatch is a low score; a match is above the threshold; same person gives the same score', async () => {
    const f = new FakeFaceMatch()
    assert.ok((await f.score('e1', { simulate: 'mismatch' })) < DEFAULT_PUNCH_POLICY.photoThreshold)
    const a = await f.score('e1', {})
    assert.ok(a >= DEFAULT_PUNCH_POLICY.photoThreshold)
    assert.equal(a, await f.score('e1', {}))
  })

  // ---- offline queue
  const q = (id: string, deviceTime: number): QueuedPunch => ({ localId: id, employeeId: 'e1', employeeName: 'Test', type: 'in', deviceTime, shiftId: null, lat: null, lng: null, inside: null, photoScore: null })
  await test('offline: server time is the device time moved by the clock difference; a correct clock changes nothing', () => {
    assert.equal(serverTimeForQueued(1000, 5000, 5000), 1000)
    assert.equal(serverTimeForQueued(1000, 5000, 5020), 1020)
    assert.equal(serverTimeForQueued(1000, 5000, 4990), 990)
  })
  await test('sync: sends oldest first and empties the queue', async () => {
    const order: string[] = []
    const r = await syncQueue([q('b', 20), q('a', 10), q('c', 30)], async (p) => void order.push(p.localId))
    assert.deepEqual(order, ['a', 'b', 'c'])
    assert.deepEqual(r.sent, ['a', 'b', 'c'])
    assert.equal(r.remaining.length, 0)
  })
  await test('sync: the first failure stops the run and keeps everything not yet sent, in order', async () => {
    const r = await syncQueue([q('a', 10), q('b', 20), q('c', 30)], async (p) => {
      if (p.localId === 'b') throw new Error('offline')
    })
    assert.deepEqual(r.sent, ['a'])
    assert.deepEqual(r.failed, [{ localId: 'b', message: 'offline' }])
    assert.deepEqual(r.remaining.map((x) => x.localId), ['b', 'c'])
  })

  // ---- fix a punch
  const now = at('2026-11-20', '10:00')
  const fix = { kind: 'add' as const, punchType: 'out' as const, punchId: null, oldTime: null, newTime: at('2026-11-19', '14:05'), reason: 'Forgot to clock out', now, maxShiftHours: 16 }
  await test('fix a punch: a good request passes', () => {
    assert.deepEqual(validateFixRequest(fix), { ok: true })
  })
  await test('fix a punch: needs a reason, cannot be in the future or over three weeks back', () => {
    assert.equal(validateFixRequest({ ...fix, reason: ' ' }).ok, false)
    const future = validateFixRequest({ ...fix, newTime: now + 120 })
    assert.equal(future.ok, false)
    assert.equal(validateFixRequest({ ...fix, newTime: now - 30 * 1440 }).ok, false)
  })
  await test('fix a punch: a change needs the punch; cannot move it by more than a shift', () => {
    assert.equal(validateFixRequest({ ...fix, kind: 'change' }).ok, false)
    assert.equal(validateFixRequest({ ...fix, kind: 'change', punchId: 'p9', oldTime: fix.newTime - 20 * 60 }).ok, false)
    assert.deepEqual(validateFixRequest({ ...fix, kind: 'change', punchId: 'p9', oldTime: fix.newTime - 10 }), { ok: true })
  })

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
}

void main()
