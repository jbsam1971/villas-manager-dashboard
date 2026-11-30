// Tests for the Staffing Calendar calculations (src/lib/scheduling). Plain Node, no platform.
//
// Run from `villas-manager-dashboard`:
//   node_modules/.bin/rolldown tests/scheduling.test.ts --format cjs --platform node --file "$TEMP/scheduling.test.cjs" && node "$TEMP/scheduling.test.cjs"

import assert from 'node:assert/strict'
import {
  addDays,
  budgetColor,
  careHoursPerResidentDay,
  compareToBudget,
  coverageForDay,
  dayOfWeek,
  differentialPerHour,
  projectedHours,
  rateOn,
  restHoursBetween,
  shiftCosts,
  shiftCost,
  shiftHours,
  shiftsOverlap,
  weekStartOf,
  weekTotals,
  wouldCauseOvertime,
} from '../src/lib/scheduling/calc.ts'
import { candidatesForTier, isEligibleForShift, isUrgent, rankCandidates, shiftTypeOf } from '../src/lib/scheduling/candidates.ts'
import type { CandidateContext } from '../src/lib/scheduling/candidates.ts'
import { buildAlerts } from '../src/lib/scheduling/alerts.ts'
import type { AlertInput } from '../src/lib/scheduling/alerts.ts'
import { claimShift } from '../src/lib/scheduling/claim.ts'
import type { ShiftStore } from '../src/lib/scheduling/claim.ts'
import { buildStaffingToday } from '../src/lib/scheduling/today.ts'
import { planWeekCopy } from '../src/lib/scheduling/weekcopy.ts'
import type { CoverageRule, Differential, Employee, Shift } from '../src/lib/scheduling/types.ts'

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

const CNA = 'CNA'
const DIFFS: Differential[] = [
  { type: 'Evening', amountPerHour: 1.5, multiplier: null, positionOverride: null },
  { type: 'Night', amountPerHour: 2.0, multiplier: null, positionOverride: null },
  { type: 'Weekend', amountPerHour: 1.0, multiplier: null, positionOverride: null },
  { type: 'Holiday', amountPerHour: null, multiplier: 1.5, positionOverride: null },
]

function emp(id: string, over: Partial<Employee> = {}): Employee {
  return {
    id,
    name: id,
    positionIds: [CNA],
    flsa: 'non_exempt',
    employmentType: 'FT',
    status: 'Active',
    payHistory: [],
    baseRate: 18.75,
    agencyRate: null,
    smsOptIn: true,
    maxHoursPerWeek: null,
    ...over,
  }
}

let n = 0
function shift(over: Partial<Shift> = {}): Shift {
  n++
  return {
    id: `s${n}`,
    date: '2026-11-25',
    startMin: 14 * 60,
    endMin: 22 * 60,
    breakMinutes: 0,
    positionId: CNA,
    unit: 'Hall B',
    employeeId: null,
    status: 'open',
    source: 'call_off',
    isSameDay: false,
    pickupBonus: 3,
    differentialTypes: [],
    templateId: 'evening',
    version: 1,
    ...over,
  }
}

/** A person's 8-hour day shifts, one per date, to build up weekly hours. */
function week(employeeId: string, dates: string[], over: Partial<Shift> = {}): Shift[] {
  return dates.map((date) => shift({ date, startMin: 6 * 60, endMin: 14 * 60, employeeId, status: 'scheduled', source: 'schedule', templateId: 'day', ...over }))
}

// Sun Nov 22 .. Sat Nov 28, 2026
const MON = '2026-11-23'
const TUE = '2026-11-24'
const WED = '2026-11-25'
const THU = '2026-11-26'
const FRI = '2026-11-27'
const SAT = '2026-11-28'

async function main() {
  console.log('Dates and shift time')
  await test('week starts on Sunday by default, Monday if set', () => {
    assert.equal(weekStartOf(WED), '2026-11-22')
    assert.equal(weekStartOf(WED, 1), '2026-11-23')
    assert.equal(weekStartOf('2026-11-22'), '2026-11-22')
    assert.equal(weekStartOf('2026-11-21'), '2026-11-15')
  })
  await test('adding days crosses months and years', () => {
    assert.equal(addDays('2026-11-30', 1), '2026-12-01')
    assert.equal(addDays('2026-12-31', 1), '2027-01-01')
    assert.equal(addDays('2026-03-01', -1), '2026-02-28')
    assert.equal(dayOfWeek('2026-11-25'), 3)
  })
  await test('paid hours, including shifts that cross midnight and unpaid breaks', () => {
    assert.equal(shiftHours({ startMin: 360, endMin: 840, breakMinutes: 30 }), 7.5)
    assert.equal(shiftHours({ startMin: 840, endMin: 1320, breakMinutes: 0 }), 8)
    assert.equal(shiftHours({ startMin: 1320, endMin: 360, breakMinutes: 0 }), 8)
    assert.equal(shiftHours({ startMin: 1380, endMin: 420, breakMinutes: 30 }), 7.5)
  })
  await test('an overnight shift overlaps the next morning but not back-to-back shifts', () => {
    const night = shift({ date: MON, startMin: 22 * 60, endMin: 6 * 60 })
    const tueEarly = shift({ date: TUE, startMin: 2 * 60, endMin: 10 * 60 })
    const tueMorning = shift({ date: TUE, startMin: 14 * 60, endMin: 22 * 60 })
    assert.equal(shiftsOverlap(night, tueEarly), true)
    assert.equal(shiftsOverlap(night, tueMorning), false)
    assert.equal(restHoursBetween(night, tueMorning), 8)
    assert.equal(restHoursBetween(night, tueEarly), -1)
  })
  await test('shift types from start time', () => {
    assert.equal(shiftTypeOf({ startMin: 6 * 60 }), 'Day')
    assert.equal(shiftTypeOf({ startMin: 14 * 60 }), 'Evening')
    assert.equal(shiftTypeOf({ startMin: 22 * 60 }), 'Night')
    assert.equal(shiftTypeOf({ startMin: 3 * 60 }), 'Night')
  })

  console.log('Pay rates and differentials')
  await test('the HR rate in effect on the shift date is used', () => {
    const e = emp('a', { payHistory: [{ effective: '2025-04-03', rate: 18 }, { effective: '2026-11-24', rate: 20 }], baseRate: 15 })
    assert.equal(rateOn(e, '2026-11-23'), 18)
    assert.equal(rateOn(e, '2026-11-24'), 20)
    assert.equal(rateOn(e, '2024-01-01'), 15)
  })
  await test('differentials: dollar amounts, multipliers, position overrides', () => {
    assert.equal(differentialPerHour(20, DIFFS, ['Evening', 'Weekend'], CNA), 2.5)
    assert.equal(differentialPerHour(20, DIFFS, ['Holiday'], CNA), 10)
    const withOverride: Differential[] = [...DIFFS, { type: 'Night', amountPerHour: 3.5, multiplier: null, positionOverride: 'RN' }]
    assert.equal(differentialPerHour(20, withOverride, ['Night'], 'RN'), 3.5)
    assert.equal(differentialPerHour(20, withOverride, ['Night'], CNA), 2)
    assert.equal(differentialPerHour(20, DIFFS, ['Pickup bonus', 'Unknown type'], CNA), 0)
  })

  console.log('Overtime')
  await test('projected hours count only people expected to work, in that week', () => {
    const all = [
      ...week('a', [MON, TUE]),
      shift({ date: WED, employeeId: 'a', status: 'called_off' }),
      shift({ date: THU, employeeId: 'a', status: 'pto' }),
      shift({ date: FRI, employeeId: 'a', status: 'cancelled' }),
      shift({ date: SAT, employeeId: null, status: 'open' }),
      shift({ date: '2026-11-30', employeeId: 'a', status: 'scheduled' }),
    ]
    assert.equal(projectedHours(all, 'a', '2026-11-22'), 16)
  })
  await test('exactly 40 hours is not overtime; one hour more is', () => {
    const e = emp('a')
    const sched = week('a', [MON, TUE, WED, THU]) // 32 h
    const eight = shift({ date: FRI, startMin: 6 * 60, endMin: 14 * 60 }) // 32 + 8 = 40
    assert.equal(wouldCauseOvertime(e, eight, sched), false)
    const nine = shift({ date: FRI, startMin: 6 * 60, endMin: 15 * 60 }) // 32 + 9 = 41
    assert.equal(wouldCauseOvertime(e, nine, sched), true)
  })
  await test('33 scheduled hours plus an 8-hour shift is overtime', () => {
    const e = emp('a')
    const sched = [...week('a', [MON, TUE, WED, THU]), shift({ date: SAT, startMin: 6 * 60, endMin: 7 * 60, employeeId: 'a', status: 'scheduled' })] // 33 h
    const eight = shift({ date: FRI, startMin: 6 * 60, endMin: 14 * 60 })
    assert.equal(wouldCauseOvertime(e, eight, sched), true)
  })
  await test('exempt staff and agency workers never cause overtime', () => {
    const sched = week('x', [MON, TUE, WED, THU, FRI])
    const extra = shift({ date: SAT })
    assert.equal(wouldCauseOvertime(emp('x', { flsa: 'exempt' }), extra, sched), false)
    assert.equal(wouldCauseOvertime(emp('x', { employmentType: 'agency' }), extra, sched), false)
    assert.equal(wouldCauseOvertime(emp('x'), extra, sched), true)
  })
  await test('re-checking a shift already assigned to the person does not double count it', () => {
    const e = emp('a')
    const sched = week('a', [MON, TUE, WED, THU, FRI]) // exactly 40
    assert.equal(wouldCauseOvertime(e, sched[4], sched), false)
  })

  console.log('Shift cost')
  await test("the phone board's example: $18.75 + $1.50 evening + $3.00 same-day = $23.25/h, $186.00 for 8 h, no overtime", () => {
    const sara = emp('sara', { baseRate: 18.75 })
    const s = shift({ differentialTypes: ['Evening'], isSameDay: true, pickupBonus: 3 })
    const cost = shiftCost(sara, s, 32, DIFFS)
    assert.equal(cost.regularRate, 23.25)
    assert.equal(cost.total, 186)
    assert.equal(cost.overtimeHours, 0)
  })
  await test('hours past 40 are paid at time-and-a-half of the full rate', () => {
    const sara = emp('sara', { baseRate: 18.75 })
    const s = shift({ differentialTypes: ['Evening'], isSameDay: true, pickupBonus: 3 })
    const cost = shiftCost(sara, s, 36, DIFFS) // 4 regular + 4 overtime
    assert.equal(cost.overtimeHours, 4)
    assert.equal(cost.total, 4 * 23.25 + 4 * 23.25 * 1.5)
    assert.equal(shiftCost(sara, s, 44, DIFFS).overtimeHours, 8)
  })
  await test('the same-day bonus is paid only on same-day shifts', () => {
    const e = emp('a', { baseRate: 20 })
    assert.equal(shiftCost(e, shift({ isSameDay: false, pickupBonus: 3 }), 0, DIFFS).total, 160)
    assert.equal(shiftCost(e, shift({ isSameDay: true, pickupBonus: 3 }), 0, DIFFS).total, 184)
  })
  await test('agency workers cost the contract rate, with no differentials, bonus or overtime', () => {
    const rita = emp('rita', { employmentType: 'agency', agencyRate: 28, baseRate: null })
    const cost = shiftCost(rita, shift({ differentialTypes: ['Evening'], isSameDay: true }), 50, DIFFS)
    assert.equal(cost.total, 224)
    assert.equal(cost.isAgency, true)
    assert.equal(cost.overtimeHours, 0)
  })
  await test('exempt staff are never charged overtime', () => {
    const e = emp('p', { flsa: 'exempt', baseRate: 41 })
    assert.equal(shiftCost(e, shift(), 60, DIFFS).overtimeHours, 0)
  })
  await test('the rate is the one in effect on the shift date', () => {
    const e = emp('a', { payHistory: [{ effective: '2026-01-01', rate: 18 }, { effective: '2026-11-24', rate: 20 }] })
    assert.equal(shiftCost(e, shift({ date: '2026-11-23' }), 0, DIFFS).total, 144)
    assert.equal(shiftCost(e, shift({ date: '2026-11-24' }), 0, DIFFS).total, 160)
  })

  console.log('Week totals, budget and coverage')
  const staff = [emp('sara'), emp('maria', { baseRate: 19.5 }), emp('rita', { employmentType: 'agency', agencyRate: 28, baseRate: null })]
  await test('overtime lands on the shift where 40 hours is crossed, and totals add up', () => {
    const sara = [...week('sara', [MON, TUE, WED, THU, FRI]), ...week('sara', [SAT])] // 48 h
    const rita = week('rita', [MON, TUE])
    const open = shift({ date: WED, status: 'open' })
    const totals = weekTotals([...sara, ...rita, open], staff, DIFFS, '2026-11-22')
    assert.equal(totals.scheduledHours, 48 + 16)
    assert.equal(totals.byEmployee.sara.hours, 48)
    assert.equal(totals.byEmployee.sara.overtimeHours, 8)
    assert.equal(totals.overtimeHours, 8)
    assert.equal(totals.agencyHours, 16)
    assert.equal(totals.agencyDollars, 448)
    assert.equal(totals.openShifts, 1)
    assert.equal(totals.laborDollars, 40 * 18.75 + 8 * 18.75 * 1.5 + 448)
    assert.equal(totals.overtimeDollars, 8 * 18.75 * 1.5)
  })
  await test('budget colors: green 95 to 105 percent, amber under, red over', () => {
    assert.equal(budgetColor(95, 100), 'green')
    assert.equal(budgetColor(94.9, 100), 'amber')
    assert.equal(budgetColor(105, 100), 'green')
    assert.equal(budgetColor(105.1, 100), 'red')
    assert.equal(budgetColor(0, 0), 'green')
    assert.equal(budgetColor(5, 0), 'red')
  })
  await test('agency spend flags at 90 percent of the monthly cap', () => {
    const base = { scheduledHours: 100, laborDollars: 2000 }
    assert.equal(compareToBudget({ ...base, agencyDollars: 1790 }, { hours: 100, dollars: 2000, agencyCap: 2000 }).agencyNearCap, false)
    assert.equal(compareToBudget({ ...base, agencyDollars: 1800 }, { hours: 100, dollars: 2000, agencyCap: 2000 }).agencyNearCap, true)
    assert.equal(compareToBudget({ ...base, agencyDollars: 1800 }, { hours: 100, dollars: 2000, agencyCap: null }).agencyPctOfCap, null)
  })
  await test('coverage uses the larger of the fixed count and the census formula; open and called-off shifts do not count', () => {
    const rules: CoverageRule[] = [{ dayOfWeek: 3, templateId: 'evening', positionId: CNA, requiredCount: 4, residentsPer: 8 }]
    const day = [
      shift({ date: WED, employeeId: 'a', status: 'scheduled' }),
      shift({ date: WED, employeeId: 'b', status: 'filled' }),
      shift({ date: WED, employeeId: 'c', status: 'called_off' }),
      shift({ date: WED, employeeId: null, status: 'open' }),
      shift({ date: THU, employeeId: 'd', status: 'scheduled' }),
    ]
    const [row] = coverageForDay(day, rules, WED, 41)
    assert.equal(row.required, 6) // ceil(41 / 8) = 6 beats the fixed 4
    assert.equal(row.scheduled, 2)
    assert.equal(row.short, 4)
    assert.equal(coverageForDay(day, rules, WED, null)[0].required, 4)
    assert.equal(coverageForDay(day, rules, THU, 41).length, 0)
  })
  await test('care hours per resident day', () => {
    assert.equal(careHoursPerResidentDay(164, 41, 7), 0.57)
    assert.equal(careHoursPerResidentDay(10, 0, 7), 0)
  })

  console.log('Who can be offered a shift, and in what order')
  const eve = shift({ date: WED, startMin: 14 * 60, endMin: 22 * 60, status: 'open' })
  const okHr = { eligible: true, reason: null }
  function ctx(over: Partial<CandidateContext> = {}): CandidateContext {
    return { shifts: [eve], differentials: DIFFS, availability: {}, timeOff: {}, hrEligibility: {}, pickupsThisMonth: {}, ...over }
  }
  const hrAll = (ids: string[]) => Object.fromEntries(ids.map((i) => [i, okHr]))

  await test('every failing rule is reported, not just the first', () => {
    const e = emp('a', { positionIds: ['RN'] })
    const c = ctx({
      hrEligibility: { a: { eligible: false, reason: 'CMA certification expired' } },
      timeOff: { a: [{ from: TUE, to: THU, status: 'approved' }] },
      availability: { a: [{ dayOfWeek: 1, shiftTypes: ['Day'] }] },
    })
    const out = isEligibleForShift(e, eve, c)
    assert.equal(out.eligible, false)
    assert.ok(out.reasons.length >= 4, out.reasons.join('; '))
    assert.ok(out.reasons.some((r) => /CMA certification expired/.test(r)))
  })
  await test('pending time off does not block, approved time off does', () => {
    const e = emp('a')
    const base = { hrEligibility: hrAll(['a']) }
    assert.equal(isEligibleForShift(e, eve, ctx({ ...base, timeOff: { a: [{ from: WED, to: WED, status: 'pending' }] } })).eligible, true)
    assert.equal(isEligibleForShift(e, eve, ctx({ ...base, timeOff: { a: [{ from: WED, to: WED, status: 'approved' }] } })).eligible, false)
  })
  await test('whoever called off a shift is not offered it back', () => {
    const e = emp('a')
    const base = { hrEligibility: hrAll(['a']) }
    const calledOff = shift({ date: eve.date, startMin: eve.startMin, endMin: eve.endMin, employeeId: 'a', status: 'called_off' })
    const out = isEligibleForShift(e, eve, ctx({ ...base, shifts: [eve, calledOff] }))
    assert.equal(out.eligible, false)
    assert.match(out.reasons.join(), /Called off this shift/)
    const otherDay = shift({ date: addDays(eve.date, 1), startMin: eve.startMin, endMin: eve.endMin, employeeId: 'a', status: 'called_off' })
    assert.equal(isEligibleForShift(e, eve, ctx({ ...base, shifts: [eve, otherDay] })).eligible, true)
  })
  await test('no overlapping shift and enough rest (night then day turnaround is blocked)', () => {
    const e = emp('a')
    const base = { hrEligibility: hrAll(['a']) }
    const overlap = shift({ date: WED, startMin: 10 * 60, endMin: 18 * 60, employeeId: 'a', status: 'scheduled' })
    assert.match(isEligibleForShift(e, eve, ctx({ ...base, shifts: [eve, overlap] })).reasons.join(), /overlapping/)
    const nightEndsTenAm = shift({ date: TUE, startMin: 22 * 60, endMin: 10 * 60, employeeId: 'a', status: 'scheduled' })
    const out = isEligibleForShift(e, eve, ctx({ ...base, shifts: [eve, nightEndsTenAm] }))
    assert.match(out.reasons.join(), /rest/) // 10:00 to 14:00 is only 4 hours
    const nightEndsSixAm = shift({ date: TUE, startMin: 22 * 60, endMin: 6 * 60, employeeId: 'a', status: 'scheduled' })
    assert.equal(isEligibleForShift(e, eve, ctx({ ...base, shifts: [eve, nightEndsSixAm] })).eligible, true) // 8 hours of rest
  })
  await test('availability by day and shift type; a weekly hours limit', () => {
    const e = emp('a', { maxHoursPerWeek: 20 })
    const base = { hrEligibility: hrAll(['a']) }
    assert.equal(isEligibleForShift(e, eve, ctx({ ...base, availability: { a: [{ dayOfWeek: 3, shiftTypes: ['Evening'] }] } })).eligible, true)
    assert.equal(isEligibleForShift(e, eve, ctx({ ...base, availability: { a: [{ dayOfWeek: 3, shiftTypes: ['Day'] }] } })).eligible, false)
    const busy = week('a', [MON, TUE]) // 16 h + 8 h = 24 > 20
    assert.match(isEligibleForShift(e, eve, ctx({ ...base, shifts: [eve, ...busy] })).reasons.join(), /weekly limit/)
  })
  await test('ranking: no overtime first, then cheapest, then fewest pickups; agency last', () => {
    const cheap = emp('cheap', { baseRate: 17 })
    const mid1 = emp('mid1', { baseRate: 18.75 })
    const mid2 = emp('mid2', { baseRate: 18.75 })
    const ot = emp('ot', { baseRate: 15 }) // cheapest rate but already at 40 h
    const agency = emp('agency', { employmentType: 'agency', agencyRate: 12, baseRate: null })
    const optedOut = emp('optout', { baseRate: 30, smsOptIn: false })
    const all = [ot, agency, mid2, optedOut, mid1, cheap]
    const sched = week('ot', ['2026-11-22', MON, TUE, THU, FRI]) // 40 h, none on Wednesday (a same-day double shift would fail the rest rule)
    const out = rankCandidates(all, eve, ctx({ shifts: [eve, ...sched], hrEligibility: hrAll(all.map((e) => e.id)), pickupsThisMonth: { mid1: 3, mid2: 1 } }))
    assert.deepEqual(out.map((c) => c.employee.id), ['cheap', 'mid2', 'mid1', 'optout', 'ot', 'agency'])
    assert.deepEqual(out.map((c) => c.tier), ['no_ot', 'no_ot', 'no_ot', 'no_ot', 'ot', 'agency'])
    assert.equal(out.find((c) => c.employee.id === 'optout')?.channel, 'push')
    assert.equal(out.find((c) => c.employee.id === 'cheap')?.channel, 'sms')
    assert.equal(out.find((c) => c.employee.id === 'ot')?.causesOvertime, true)
    assert.equal(out[0].hoursBefore, 0)
    assert.equal(out[0].hoursAfter, 8)
  })
  await test('ineligible people never appear; tiers can be pulled out for escalation', () => {
    const good = emp('good')
    const noHr = emp('nohr')
    const wrongRole = emp('wrong', { positionIds: ['RN'] })
    const out = rankCandidates([good, noHr, wrongRole], eve, ctx({ hrEligibility: { good: okHr, wrong: okHr } }))
    assert.deepEqual(out.map((c) => c.employee.id), ['good'])
    assert.equal(candidatesForTier(out, 'ot').length, 0)
    assert.equal(candidatesForTier(out, 'no_ot').length, 1)
  })
  await test('a shift starting in under 4 hours is urgent', () => {
    const start = Math.round(Date.UTC(2026, 10, 25) / 60_000) + 14 * 60
    assert.equal(isUrgent({ date: WED, startMin: 14 * 60 }, start - 3 * 60), true)
    assert.equal(isUrgent({ date: WED, startMin: 14 * 60 }, start - 5 * 60), false)
  })

  console.log('First YES wins')
  function memoryStore(initial: Shift): ShiftStore & { current(): Shift; saves: number } {
    let stored = { ...initial }
    let saves = 0
    return {
      async get() {
        await Promise.resolve() // a real read takes time, so two readers can both see the old version
        return { ...stored }
      },
      async compareAndSet(_id, expectedVersion, patch) {
        if (stored.version !== expectedVersion) return { ok: false }
        stored = { ...stored, ...patch, version: stored.version + 1 }
        saves++
        return { ok: true, shift: { ...stored } }
      },
      current: () => ({ ...stored }),
      get saves() {
        return saves
      },
    }
  }
  await test('two YES replies at the same moment: exactly one winner, the other is told it is filled', async () => {
    const store = memoryStore(shift({ id: 'race', status: 'offered' }))
    const [a, b] = await Promise.all([claimShift(store, 'race', 'sara'), claimShift(store, 'race', 'maria')])
    assert.equal([a, b].filter((r) => r.ok).length, 1)
    const loser = [a, b].find((r) => !r.ok)
    assert.equal(loser && !loser.ok && loser.reason, 'ALREADY_FILLED')
    const winnerId = a.ok ? 'sara' : 'maria'
    assert.equal(store.current().employeeId, winnerId)
    assert.equal(store.current().status, 'filled')
    assert.equal(store.current().version, 2)
    assert.equal(store.saves, 1)
  })
  await test('ten simultaneous claims still produce one winner', async () => {
    const store = memoryStore(shift({ id: 'ten', status: 'open' }))
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => claimShift(store, 'ten', `p${i}`)))
    assert.equal(results.filter((r) => r.ok).length, 1)
    assert.equal(results.filter((r) => !r.ok && r.reason === 'ALREADY_FILLED').length, 9)
    assert.equal(store.saves, 1)
  })
  await test('a late YES on a filled shift is refused', async () => {
    const store = memoryStore(shift({ id: 'late', status: 'open' }))
    assert.equal((await claimShift(store, 'late', 'sara')).ok, true)
    const late = await claimShift(store, 'late', 'maria')
    assert.equal(late.ok, false)
    assert.equal(!late.ok && late.reason, 'ALREADY_FILLED')
  })
  await test('an unrelated edit that changed the version is retried, not lost', async () => {
    let bumped = false
    const inner = memoryStore(shift({ id: 'edit', status: 'open' }))
    const store: ShiftStore = {
      get: (id) => inner.get(id),
      async compareAndSet(id, expected, patch) {
        if (!bumped) {
          bumped = true
          await inner.compareAndSet(id, expected, { unit: 'Hall C' }) // someone else edited the unit first
        }
        return inner.compareAndSet(id, expected, patch)
      },
    }
    const result = await claimShift(store, 'edit', 'sara')
    assert.equal(result.ok, true)
    assert.equal(inner.current().unit, 'Hall C')
    assert.equal(inner.current().employeeId, 'sara')
  })
  await test('last-moment validation can refuse a claim (e.g. it would now overlap)', async () => {
    const store = memoryStore(shift({ id: 'val', status: 'open' }))
    const result = await claimShift(store, 'val', 'sara', { validate: () => 'You already have a shift at that time.' })
    assert.equal(result.ok, false)
    assert.equal(!result.ok && result.reason, 'NOT_ELIGIBLE')
    assert.equal(store.current().employeeId, null)
  })
  await test('called-off, cancelled and missing shifts cannot be claimed', async () => {
    const store = memoryStore(shift({ id: 'co', status: 'called_off' }))
    const r = await claimShift(store, 'co', 'sara')
    assert.equal(!r.ok && r.reason, 'NOT_OPEN')
    const missing: ShiftStore = { get: async () => null, compareAndSet: async () => ({ ok: false }) }
    assert.equal((await claimShift(missing, 'nope', 'sara')).ok, false)
  })

  console.log('Alerts')
  const nowWed11am = Math.round(Date.UTC(2026, 10, 25) / 60_000) + 11 * 60
  function alertInput(over: Partial<AlertInput> = {}): AlertInput {
    return { weekStart: '2026-11-22', today: WED, nowMinutes: nowWed11am, shifts: [], employees: staff, differentials: DIFFS, rules: [], weekBudget: null, monthBudget: null, census: null, credentials: [], ...over }
  }
  await test('overtime is reported per person with the hours', () => {
    const shifts = [...week('sara', [MON, TUE, WED, THU, FRI, SAT])] // 48 h
    const alerts = buildAlerts(alertInput({ shifts }))
    const ot = alerts.find((a) => a.kind === 'overtime')
    assert.ok(ot)
    assert.match(ot?.title ?? '', /8 h of overtime/)
    assert.equal(ot?.employeeId, 'sara')
  })
  await test('over-budget hours are high, under-budget is only a heads-up', () => {
    const shifts = week('sara', [MON, TUE, WED, THU, FRI]) // 40 h
    assert.equal(buildAlerts(alertInput({ shifts, weekBudget: { hours: 30, dollars: 99999, agencyCap: null } })).find((a) => a.kind === 'budget')?.tone, 'high')
    assert.equal(buildAlerts(alertInput({ shifts, weekBudget: { hours: 80, dollars: 99999, agencyCap: null } })).find((a) => a.kind === 'budget')?.tone, 'info')
    assert.equal(buildAlerts(alertInput({ shifts, weekBudget: { hours: 40, dollars: 99999, agencyCap: null } })).some((a) => a.kind === 'budget'), false)
  })
  await test('agency spend warns at 90 percent of the cap and turns high at 100 percent', () => {
    const shifts = week('rita', [MON, TUE]) // $448
    const at = (cap: number) => buildAlerts(alertInput({ shifts, monthBudget: { hours: 0, dollars: 0, agencyCap: cap } })).find((a) => a.kind === 'agency')
    assert.equal(at(1000), undefined)
    assert.equal(at(490)?.tone, 'warn')
    assert.equal(at(440)?.tone, 'high')
  })
  await test('a credential expiring within 30 days is high only if shifts are scheduled after it expires', () => {
    const shifts = week('sara', [THU, FRI])
    const expiresWed = [{ employeeId: 'sara', name: 'CMA certification', expires: WED }]
    const withShifts = buildAlerts(alertInput({ shifts, credentials: expiresWed })).find((a) => a.kind === 'credential')
    assert.equal(withShifts?.tone, 'high')
    assert.match(withShifts?.text ?? '', /2 scheduled shifts/)
    const none = buildAlerts(alertInput({ shifts: week('sara', [MON]), credentials: expiresWed })).find((a) => a.kind === 'credential')
    assert.equal(none?.tone, 'warn')
    const far = buildAlerts(alertInput({ shifts, credentials: [{ employeeId: 'sara', name: 'CPR', expires: '2027-06-30' }] }))
    assert.equal(far.some((a) => a.kind === 'credential'), false)
    const expired = buildAlerts(alertInput({ shifts, credentials: [{ employeeId: 'sara', name: 'CPR', expires: '2026-11-20' }] })).find((a) => a.kind === 'credential')
    assert.match(expired?.title ?? '', /has expired/)
  })
  await test('an open shift starting within 4 hours is urgent; later ones and past ones are not', () => {
    const soon = shift({ date: WED, startMin: 14 * 60, endMin: 22 * 60, status: 'open' }) // starts 3 h after 11:00
    const later = shift({ date: THU, startMin: 14 * 60, endMin: 22 * 60, status: 'open' })
    const past = shift({ date: WED, startMin: 6 * 60, endMin: 14 * 60, status: 'open' })
    const alerts = buildAlerts(alertInput({ shifts: [soon, later, past] })).filter((a) => a.kind === 'open_shift')
    assert.equal(alerts.length, 1)
    assert.equal(alerts[0].shiftId, soon.id)
    assert.equal(alerts[0].tone, 'high')
    assert.match(alerts[0].title, /3 h/)
  })
  await test('short coverage is one alert per day, high for today and earlier, a warning for later days', () => {
    const rules: CoverageRule[] = [
      { dayOfWeek: 3, templateId: 'evening', positionId: CNA, requiredCount: 2, residentsPer: null },
      { dayOfWeek: 4, templateId: 'evening', positionId: CNA, requiredCount: 2, residentsPer: null },
    ]
    const shifts = [shift({ date: WED, employeeId: 'a', status: 'scheduled', templateId: 'evening' })]
    const alerts = buildAlerts(alertInput({ shifts, rules })).filter((a) => a.kind === 'coverage')
    assert.equal(alerts.length, 2)
    assert.equal(alerts.find((a) => /Wed/.test(a.title))?.tone, 'high')
    assert.equal(alerts.find((a) => /Thu/.test(a.title))?.tone, 'warn')
    assert.match(alerts.find((a) => /Wed/.test(a.title))?.text ?? '', /1 of 2/)
  })
  await test('alerts come back worst first', () => {
    const shifts = [...week('sara', [MON, TUE, WED, THU, FRI, SAT]), shift({ date: WED, startMin: 14 * 60, endMin: 22 * 60, status: 'open' })]
    const alerts = buildAlerts(alertInput({ shifts }))
    const order = alerts.map((a) => ({ high: 0, warn: 1, info: 2 })[a.tone])
    assert.deepEqual(order, [...order].sort((a, b) => a - b))
  })
  await test('the grid and the totals use the same per-shift costs (overtime sits on the last shift)', () => {
    const shifts = week('sara', [MON, TUE, WED, THU, FRI, SAT])
    const costs = shiftCosts(shifts, staff, DIFFS, '2026-11-22')
    const sat = shifts[5]
    assert.equal(costs[sat.id].overtimeHours, 8)
    assert.equal(costs[shifts[4].id].overtimeHours, 0)
    const total = Object.values(costs).reduce((s, c) => s + c.total, 0)
    assert.equal(Math.round(total * 100) / 100, weekTotals(shifts, staff, DIFFS, '2026-11-22').laborDollars)
  })

  console.log('Copy week')
  await test('copying a week moves regular shifts forward seven days and leaves one-week extras behind', () => {
    const W1 = '2026-11-29'
    const W2 = '2026-12-06'
    const all = [
      shift({ id: 'a', date: '2026-11-30', employeeId: 'sara', status: 'scheduled', source: 'schedule' }),
      shift({ id: 'b', date: '2026-12-02', employeeId: 'maria', status: 'filled', source: 'call_off' }),
      shift({ id: 'c', date: '2026-12-03', employeeId: null, status: 'open', source: 'schedule' }),
      shift({ id: 'd', date: '2026-12-03', employeeId: null, status: 'open', source: 'call_off' }),
      shift({ id: 'e', date: '2026-12-04', employeeId: 'sam', status: 'called_off', source: 'schedule' }),
      shift({ id: 'f', date: '2026-12-04', employeeId: 'dana', status: 'pto', source: 'schedule' }),
    ]
    const plan = planWeekCopy(all, W1, W2)
    assert.equal(plan.blocked, null)
    assert.deepEqual(plan.copies.map((c) => [c.sourceId, c.date, c.employeeId, c.status]), [['a', '2026-12-07', 'sara', 'scheduled'], ['b', '2026-12-09', 'maria', 'scheduled'], ['c', '2026-12-10', null, 'open']])
  })
  await test('copying onto a week that already has shifts, or onto itself, or from an empty week, is refused', () => {
    const W1 = '2026-11-29'
    const W2 = '2026-12-06'
    const base = shift({ date: '2026-11-30', employeeId: 'sara', status: 'scheduled', source: 'schedule' })
    assert.match(planWeekCopy([base, shift({ date: '2026-12-08', employeeId: 'x', status: 'scheduled' })], W1, W2).blocked ?? '', /already has 1 shift/)
    assert.match(planWeekCopy([base], W1, W1).blocked ?? '', /different week/)
    assert.match(planWeekCopy([], W1, W2).blocked ?? '', /nothing to copy/)
  })

  console.log('Staffing today (dashboard)')
  await test('the dashboard panel counts what the schedule counts: open shifts, call-offs, agency hours, expiring credentials', () => {
    const D = '2026-11-30'
    const rules: CoverageRule[] = [
      { dayOfWeek: 1, templateId: 'Evening', positionId: CNA, requiredCount: 2, residentsPer: null },
      { dayOfWeek: 1, templateId: 'Day 6a–2p', positionId: CNA, requiredCount: 1, residentsPer: null },
    ]
    const agency = emp('rita', { employmentType: 'agency' })
    const shifts = [
      shift({ date: D, startMin: 360, endMin: 840, employeeId: 'a', status: 'scheduled', templateId: 'Day 6a–2p' }),
      shift({ date: D, startMin: 840, endMin: 1320, employeeId: 'b', status: 'scheduled', templateId: 'Evening' }),
      shift({ date: D, startMin: 840, endMin: 1320, employeeId: null, status: 'open', templateId: 'Evening' }),
      shift({ date: D, startMin: 840, endMin: 1320, employeeId: 'c', status: 'called_off', templateId: 'Evening' }),
      shift({ date: '2026-11-29', startMin: 360, endMin: 840, employeeId: 'rita', status: 'scheduled', templateId: 'Day 6a–2p' }),
    ]
    const out = buildStaffingToday({
      today: D,
      shifts,
      employees: [emp('a'), emp('b'), emp('c'), agency],
      rules,
      census: 7,
      credentials: [
        { employeeId: 'a', name: 'CPR', expires: '2026-12-10' },
        { employeeId: 'a', name: 'CPR', expires: '2026-12-10' },
        { employeeId: 'b', name: 'First aid', expires: '2026-11-01' },
        { employeeId: 'b', name: 'TB', expires: '2027-03-01' },
        { employeeId: 'c', name: 'CPR', expires: null },
      ],
    })
    assert.deepEqual(
      out.shifts.map((r) => [r.shift, r.scheduled, r.required, r.status, r.tone]),
      [
        ['Day', 1, 1, 'Covered', 'ok'],
        ['Evening', 1, 2, '1 open', 'high'],
      ],
    )
    assert.equal(out.shifts[0].time, '6a – 2p')
    assert.equal(out.callOffsToday, 1)
    assert.equal(out.agencyHoursMtd, '8 h')
    assert.equal(out.certsExpiringIn30Days, 1)
  })

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
}

void main()
