// Tests for moving a shift by drag and drop (src/lib/scheduling/move.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/shiftMove.test.ts --format cjs --platform node --file "$TEMP/shiftMove.test.cjs" && node "$TEMP/shiftMove.test.cjs"

import assert from 'node:assert/strict'
import { differentialsForDate, needsConfirm, planMove } from '../src/lib/scheduling/move.ts'
import type { MoveContext } from '../src/lib/scheduling/move.ts'
import type { Differential, Employee, Shift } from '../src/lib/scheduling/types.ts'

let passed = 0
const pending: Promise<void>[] = []
function test(name: string, fn: () => void | Promise<void>) {
  pending.push(run(name, fn))
}
async function run(name: string, fn: () => void | Promise<void>) {
  try {
    await fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (err) {
    console.error(`FAIL  ${name}\n      ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}

const DIFFS: Differential[] = [
  { type: 'Evening', amountPerHour: 1.5, multiplier: null, positionOverride: null },
  { type: 'Weekend', amountPerHour: 1.0, multiplier: null, positionOverride: null },
]

function emp(id: string, over: Partial<Employee> = {}): Employee {
  return { id, name: id, positionIds: ['CNA'], flsa: 'non_exempt', employmentType: 'FT', status: 'Active', payHistory: [], baseRate: 20, agencyRate: null, smsOptIn: true, maxHoursPerWeek: null, ...over }
}

let n = 0
function shift(over: Partial<Shift> = {}): Shift {
  n++
  return { id: `s${n}`, date: '2026-11-24', startMin: 6 * 60, endMin: 14 * 60, breakMinutes: 0, positionId: 'CNA', unit: 'Hall B', employeeId: 'ana', status: 'scheduled', source: 'schedule', isSameDay: false, pickupBonus: 3, differentialTypes: [], templateId: 'day', version: 1, ...over }
}

// Sun Nov 22 .. Sat Nov 28, 2026. "Today" is Sunday the 22nd, 8 AM.
const MON = '2026-11-23'
const TUE = '2026-11-24'
const WED = '2026-11-25'
const SAT = '2026-11-28'
const NEXT_MON = '2026-11-30'

function context(over: Partial<MoveContext> & { shifts: Shift[] }): MoveContext {
  const employees = over.employees ?? [emp('ana'), emp('ben')]
  return {
    differentials: DIFFS,
    availability: {},
    timeOff: {},
    hrEligibility: Object.fromEntries(employees.map((e) => [e.id, { eligible: true, reason: null }])),
    pickupsThisMonth: {},
    employees,
    today: '2026-11-22',
    nowMin: 8 * 60,
    ...over,
  }
}

const move = (s: Shift, to: string, date: string, ctx: MoveContext) => planMove({ shift: s, toEmployeeId: to, toDate: date }, ctx)

test('dropping a shift back where it came from does nothing', () => {
  const s = shift()
  const p = move(s, 'ana', TUE, context({ shifts: [s] }))
  assert.equal(p.noop, true)
  assert.deepEqual(p.blockers, [])
})

test('moving to another day for the same person is allowed with nothing to confirm', () => {
  const s = shift()
  const p = move(s, 'ana', WED, context({ shifts: [s] }))
  assert.equal(p.kind, 'change_day')
  assert.deepEqual(p.blockers, [])
  assert.equal(needsConfirm(p), false)
  assert.equal(p.moved.date, WED)
  assert.equal(p.moved.employeeId, 'ana')
  assert.match(p.summary, /Move ana's 6a–2p CNA shift from .* to /)
})

test('giving it to another person on the same day is a change of person', () => {
  const s = shift()
  const p = move(s, 'ben', TUE, context({ shifts: [s] }))
  assert.equal(p.kind, 'change_person')
  assert.equal(p.moved.employeeId, 'ben')
  assert.equal(p.moved.date, TUE)
  assert.deepEqual(p.blockers, [])
  assert.equal(p.moved.status, 'scheduled')
})

test('a shift that already started or passed cannot be moved', () => {
  const past = shift({ date: '2026-11-21' })
  const p = move(past, 'ana', MON, context({ shifts: [past] }))
  assert.match(p.blockers.join(' '), /already started or passed/)
  const startedToday = shift({ date: '2026-11-22', startMin: 6 * 60 })
  const q = move(startedToday, 'ana', MON, context({ shifts: [startedToday] }))
  assert.match(q.blockers.join(' '), /already started or passed/)
})

test('a shift cannot be dropped on a time that has passed', () => {
  const s = shift()
  const p = move(s, 'ana', '2026-11-21', context({ shifts: [s] }))
  assert.match(p.blockers.join(' '), /cannot be moved to a time that has already started/)
  const todayEarly = move(s, 'ana', '2026-11-22', context({ shifts: [s] })) // 6 AM today, it is 8 AM
  assert.match(todayEarly.blockers.join(' '), /cannot be moved to a time that has already started/)
  const todayLate = move(shift({ startMin: 14 * 60, endMin: 22 * 60 }), 'ana', '2026-11-22', context({ shifts: [] }))
  assert.deepEqual(todayLate.blockers, [])
})

test('double-booking is refused', () => {
  const s = shift()
  const other = shift({ employeeId: 'ben', date: TUE, startMin: 10 * 60, endMin: 18 * 60 })
  const p = move(s, 'ben', TUE, context({ shifts: [s, other] }))
  assert.match(p.blockers.join(' '), /ben: already has an overlapping shift/)
})

test('approved time off and a missing qualification are refused', () => {
  const s = shift()
  const off = move(s, 'ben', TUE, context({ shifts: [s], timeOff: { ben: [{ from: MON, to: WED, status: 'approved' }] } }))
  assert.match(off.blockers.join(' '), /on approved time off/)
  const rn = move(s, 'ben', TUE, context({ shifts: [s], employees: [emp('ana'), emp('ben', { positionIds: ['RN'] })] }))
  assert.match(rn.blockers.join(' '), /not qualified for this position/)
})

test('a person with a PTO shift that day cannot be given another shift', () => {
  const s = shift()
  const pto = shift({ employeeId: 'ben', date: TUE, status: 'pto', startMin: 0, endMin: 8 * 60 })
  const p = move(s, 'ben', TUE, context({ shifts: [s, pto] }))
  assert.match(p.blockers.join(' '), /ben: is on time off that day/)
  const open = shift({ employeeId: null, status: 'open', date: TUE })
  assert.match(move(open, 'ben', TUE, context({ shifts: [open, pto] })).blockers.join(' '), /on time off that day/)
  // another day is fine
  assert.deepEqual(move(s, 'ben', WED, context({ shifts: [s, pto] })).blockers, [])
})

test('an HR problem (expired credential, exclusion check) is refused, not just warned', () => {
  const s = shift()
  const ctx = context({ shifts: [s] })
  ctx.hrEligibility.ben = { eligible: false, reason: 'CPR expired' }
  const p = move(s, 'ben', TUE, ctx)
  assert.match(p.blockers.join(' '), /ben: CPR expired./)
})

test('too little rest, outside availability and the weekly limit are warnings the scheduler can confirm', () => {
  const s = shift({ startMin: 4 * 60, endMin: 12 * 60 })
  const late = shift({ employeeId: 'ben', date: MON, startMin: 14 * 60, endMin: 22 * 60 })
  const rest = move(s, 'ben', TUE, context({ shifts: [s, late] }))
  assert.deepEqual(rest.blockers, [])
  assert.match(rest.warnings.join(' '), /less than 8 hours of rest/)
  assert.equal(needsConfirm(rest), true)

  const avail = move(shift(), 'ben', TUE, context({ shifts: [], availability: { ben: [{ dayOfWeek: 1, shiftTypes: ['Day'] }] } }))
  assert.deepEqual(avail.blockers, [])
  assert.match(avail.warnings.join(' '), /not available for day shifts on this day/)

  const limited = move(shift(), 'ben', TUE, context({ shifts: [shift({ employeeId: 'ben', date: MON }), shift({ employeeId: 'ben', date: WED })], employees: [emp('ana'), emp('ben', { maxHoursPerWeek: 16 })] }))
  assert.match(limited.warnings.join(' '), /over their 16-hour weekly limit/)
})

test('new overtime is warned about with the hours and the extra cost', () => {
  const s = shift()
  const fullWeek = ['2026-11-22', MON, WED, '2026-11-26', '2026-11-27'].map((d) => shift({ employeeId: 'ben', date: d }))
  const p = move(s, 'ben', TUE, context({ shifts: [s, ...fullWeek] }))
  assert.deepEqual(p.blockers, [])
  assert.equal(p.overtimeDelta, 8)
  assert.ok(p.costDelta > 0)
  assert.match(p.warnings.join(' '), /adds 8 hours of overtime/)
})

test('the same hours worked by someone cheaper show a saving, not a warning', () => {
  const s = shift()
  const p = move(s, 'ben', TUE, context({ shifts: [s], employees: [emp('ana', { baseRate: 30 }), emp('ben', { baseRate: 20 })] }))
  assert.ok(p.costDelta < 0)
  assert.deepEqual(p.warnings, [])
})

test('agency staff cost is called out', () => {
  const s = shift()
  const p = move(s, 'ag', TUE, context({ shifts: [s], employees: [emp('ana'), emp('ag', { employmentType: 'agency', baseRate: null, agencyRate: 45 })] }))
  assert.ok(p.costDelta > 0)
  assert.match(p.warnings.join(' '), /ag is agency staff/)
})

test('an open shift dropped on a person becomes filled by them', () => {
  const open = shift({ employeeId: null, status: 'open', source: 'call_off', date: WED })
  const p = move(open, 'ben', WED, context({ shifts: [open] }))
  assert.equal(p.kind, 'assign_open')
  assert.deepEqual(p.blockers, [])
  assert.equal(p.moved.status, 'filled')
  assert.equal(p.moved.employeeId, 'ben')
  assert.match(p.summary, /Give the open 6a–2p CNA shift/)
  const offered = shift({ employeeId: null, status: 'offered', date: WED })
  assert.equal(move(offered, 'ben', WED, context({ shifts: [offered] })).moved.status, 'filled')
})

test('an open shift cannot go to someone who does not qualify or is already working then', () => {
  const open = shift({ employeeId: null, status: 'open', date: WED })
  const busy = shift({ employeeId: 'ben', date: WED, startMin: 8 * 60, endMin: 16 * 60 })
  const p = move(open, 'ben', WED, context({ shifts: [open, busy] }))
  assert.match(p.blockers.join(' '), /overlapping/)
})

test('a called-off, time-off or cancelled shift is not draggable', () => {
  for (const status of ['called_off', 'pto', 'cancelled'] as const) {
    const s = shift({ status })
    const p = move(s, 'ben', WED, context({ shifts: [s] }))
    assert.match(p.blockers.join(' '), /Only scheduled or open shifts/)
  }
})

test('the Weekend pay tag follows the day: added on Saturday, removed when moved back to a weekday', () => {
  assert.deepEqual(differentialsForDate(['Evening'], SAT), ['Evening', 'Weekend'])
  assert.deepEqual(differentialsForDate(['Evening', 'Weekend'], TUE), ['Evening'])
  assert.deepEqual(differentialsForDate(['Evening'], TUE), ['Evening'])
  const s = shift({ differentialTypes: ['Evening'], startMin: 14 * 60, endMin: 22 * 60 })
  const toSat = move(s, 'ana', SAT, context({ shifts: [s] }))
  assert.deepEqual(toSat.moved.differentialTypes, ['Evening', 'Weekend'])
  assert.match(toSat.summary, /Weekend pay tag is added/)
  assert.ok(toSat.costDelta > 0)
  const back = move(toSat.moved, 'ana', TUE, context({ shifts: [toSat.moved] }))
  assert.deepEqual(back.moved.differentialTypes, ['Evening'])
})

test('moving into the next pay week counts both weeks (overtime moves with it)', () => {
  const s = shift({ date: WED })
  const nextWeek = ['2026-11-29', NEXT_MON, '2026-12-01', '2026-12-02', '2026-12-03'].map((d) => shift({ employeeId: 'ana', date: d }))
  const p = move(s, 'ana', '2026-12-04', context({ shifts: [s, ...nextWeek] }))
  assert.equal(p.kind, 'change_day')
  assert.equal(p.overtimeDelta, 8)
  assert.match(p.warnings.join(' '), /adds 8 hours of overtime/)
})

test('dropping a scheduled shift on the Open shifts row releases it: no person, status open, always asks first', () => {
  const s = shift()
  const p = planMove({ shift: s, toEmployeeId: null, toDate: TUE }, context({ shifts: [s] }))
  assert.equal(p.kind, 'release')
  assert.deepEqual(p.blockers, [])
  assert.equal(p.moved.employeeId, null)
  assert.equal(p.moved.status, 'open')
  assert.equal(needsConfirm(p), true)
  assert.match(p.warnings.join(' '), /ana will no longer be scheduled/i)
  assert.match(p.summary, /Release ana's 6a–2p CNA shift/)
  assert.ok(p.costDelta < 0, 'the hours stop costing money while the shift is open')
})

test('releasing to a different day moves it and marks a same-day open shift', () => {
  const s = shift({ date: WED })
  const p = planMove({ shift: s, toEmployeeId: null, toDate: '2026-11-22' }, context({ shifts: [s], nowMin: 5 * 60 }))
  assert.equal(p.kind, 'release')
  assert.equal(p.moved.date, '2026-11-22')
  assert.equal(p.moved.isSameDay, true)
})

test('a started shift cannot be released, and an open shift dropped on another day stays open', () => {
  const started = shift({ date: '2026-11-22', startMin: 6 * 60 })
  assert.match(planMove({ shift: started, toEmployeeId: null, toDate: MON }, context({ shifts: [started] })).blockers.join(' '), /already started or passed/)
  const open = shift({ employeeId: null, status: 'open', date: TUE })
  const same = planMove({ shift: open, toEmployeeId: null, toDate: TUE }, context({ shifts: [open] }))
  assert.equal(same.noop, true)
  const other = planMove({ shift: open, toEmployeeId: null, toDate: WED }, context({ shifts: [open] }))
  assert.equal(other.kind, 'change_day')
  assert.equal(other.moved.status, 'open')
  assert.equal(other.moved.employeeId, null)
  assert.deepEqual(other.blockers, [])
  assert.match(other.summary, /Move the open 6a–2p CNA shift from/)
})

test('an unknown person is refused', () => {
  const s = shift()
  const p = move(s, 'nobody', TUE, context({ shifts: [s] }))
  assert.match(p.blockers.join(' '), /person was not found/)
})

void Promise.all(pending).then(() => console.log(`\n${passed} passed`))
