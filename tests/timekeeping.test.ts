// Tests for the Time & Attendance calculation engine (src/lib/timekeeping). Plain Node, no platform.
//
// Run from `villas-manager-dashboard`:
//   node_modules/.bin/rolldown tests/timekeeping.test.ts --format cjs --platform node --file "$TEMP/timekeeping.test.cjs" && node "$TEMP/timekeeping.test.cjs"

import assert from 'node:assert/strict'
import { shiftCosts } from '../src/lib/scheduling/calc.ts'
import type { Differential, Employee, Shift } from '../src/lib/scheduling/types.ts'
import { applyAdjustments, calculateTimecard, dateOfMinute, minuteOfDate } from '../src/lib/timekeeping/engine.ts'
import type { CalcInput, Punch, PunchType, Resolution, TimekeepingSettings } from '../src/lib/timekeeping/types.ts'
import { DEFAULT_TIMEKEEPING } from '../src/lib/timekeeping/types.ts'
import { readyForPayroll, summarizePeriod } from '../src/lib/timekeeping/period.ts'
import { clockText, parseClockInput, resolveTargetMinute } from '../src/lib/timekeeping/display.ts'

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

const DIFFS: Differential[] = [
  { type: 'Evening', amountPerHour: 1.5, multiplier: null, positionOverride: null },
  { type: 'Night', amountPerHour: 2.0, multiplier: null, positionOverride: null },
  { type: 'Weekend', amountPerHour: 1.0, multiplier: null, positionOverride: null },
  { type: 'Holiday', amountPerHour: null, multiplier: 1.5, positionOverride: null },
]

function emp(over: Partial<Employee> = {}): Employee {
  return { id: 'e1', name: 'Test Person', positionIds: ['CNA'], flsa: 'non_exempt', employmentType: 'FT', status: 'Active', payHistory: [], baseRate: 20, agencyRate: null, smsOptIn: true, maxHoursPerWeek: null, ...over }
}

const hm = (s: string): number => {
  const [h, m] = s.split(':').map(Number)
  return h * 60 + m
}
const at = (date: string, time: string): number => minuteOfDate(date, hm(time))

let pn = 0
function punch(type: PunchType, date: string, time: string, over: Partial<Punch> = {}): Punch {
  return { id: `p${++pn}`, employeeId: 'e1', type, at: at(date, time), ...over }
}
/** In and out punches. `outDate` defaults to the same day. */
function worked(date: string, from: string, to: string, outDate = date): Punch[] {
  return [punch('in', date, from), punch('out', outDate, to)]
}

let sn = 0
function shift(date: string, from: string, to: string, over: Partial<Shift> = {}): Shift {
  return {
    id: `s${++sn}`,
    date,
    startMin: hm(from),
    endMin: hm(to),
    breakMinutes: 0,
    positionId: 'CNA',
    unit: 'Hall A',
    employeeId: 'e1',
    status: 'scheduled',
    source: 'schedule',
    isSameDay: false,
    pickupBonus: 0,
    differentialTypes: [],
    templateId: null,
    version: 1,
    ...over,
  }
}

const PERIOD = { periodStart: '2026-11-15', periodEnd: '2026-11-28' }
/** No break rule and no premiums, for tests that are only about hours. */
const PLAIN: TimekeepingSettings = { ...DEFAULT_TIMEKEEPING, breakAfterHours: 99 }

function run(punches: Punch[], shifts: Shift[], over: Partial<CalcInput> = {}) {
  return calculateTimecard({ employee: emp(), punches, shifts, differentials: DIFFS, settings: PLAIN, ...PERIOD, ...over })
}

const hours = (r: ReturnType<typeof run>, code: keyof ReturnType<typeof run>['totals']) => r.totals[code]?.hours ?? 0
const amount = (r: ReturnType<typeof run>, code: keyof ReturnType<typeof run>['totals']) => r.totals[code]?.amount ?? 0
const resolve = (key: string, resolution: Resolution['resolution']): Resolution => ({ key, resolution, resolvedBy: 'sup' })

async function main() {
  console.log('Basics')
  await test('a shift worked as scheduled pays regular hours at the base rate', () => {
    const r = run(worked('2026-11-16', '06:00', '14:00'), [shift('2026-11-16', '06:00', '14:00')])
    assert.equal(hours(r, 'REG'), 8)
    assert.equal(amount(r, 'REG'), 160)
    assert.equal(r.grossPay, 160)
    assert.equal(r.blocking, 0)
    assert.equal(r.lines.length, 1)
    assert.equal(r.lines[0].shiftId !== null, true)
  })
  await test('dates and minutes convert both ways', () => {
    assert.equal(dateOfMinute(minuteOfDate('2026-11-26', 600)), '2026-11-26')
    assert.equal(dateOfMinute(minuteOfDate('2026-12-31', 1439)), '2026-12-31')
    assert.equal(dateOfMinute(minuteOfDate('2026-12-31', 1440)), '2027-01-01')
  })
  await test('a break is taken out of paid time, and a break that is long enough raises nothing', () => {
    const p = [...worked('2026-11-16', '06:00', '14:00')]
    p.splice(1, 0, punch('break_start', '2026-11-16', '10:00'), punch('break_end', '2026-11-16', '10:30'))
    const r = run(p, [shift('2026-11-16', '06:00', '14:00')], { settings: DEFAULT_TIMEKEEPING })
    assert.equal(r.paidHours, 7.5)
    assert.equal(r.lines[0].breakMinutes, 30)
    assert.equal(r.exceptions.length, 0)
  })

  console.log('Overnight and the workweek boundary')
  await test('an overnight shift across midnight is one line on the day it started, paid at night rate', () => {
    const r = run(worked('2026-11-16', '22:00', '06:00', '2026-11-17'), [shift('2026-11-16', '22:00', '06:00')])
    assert.equal(r.lines.length, 1)
    assert.equal(r.lines[0].date, '2026-11-16')
    assert.equal(r.paidHours, 8)
    assert.equal(hours(r, 'NIGHT'), 8)
    assert.equal(amount(r, 'NIGHT'), 16)
    assert.equal(hours(r, 'WKND'), 0)
  })
  await test('Friday night into Saturday earns the weekend premium only for the Saturday hours', () => {
    const r = run(worked('2026-11-20', '22:00', '06:00', '2026-11-21'), [shift('2026-11-20', '22:00', '06:00')])
    assert.equal(hours(r, 'WKND'), 6)
    assert.equal(amount(r, 'WKND'), 6)
    assert.equal(hours(r, 'NIGHT'), 8)
  })
  await test('an overnight shift across the workweek boundary splits its hours between two weeks, so overtime only counts in the first', () => {
    // Week of Sun 11/15: Mon to Thu 8 h each (32) + Friday 7 h = 39 h, then Saturday 22:00 to Sunday 06:00.
    const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19']
    const p = days.flatMap((d) => worked(d, '07:00', '15:00'))
    p.push(...worked('2026-11-20', '07:00', '14:00'))
    p.push(...worked('2026-11-21', '22:00', '06:00', '2026-11-22'))
    const s = [...days.map((d) => shift(d, '07:00', '15:00')), shift('2026-11-20', '07:00', '14:00'), shift('2026-11-21', '22:00', '06:00')]
    const r = run(p, s)
    const sat = r.lines.find((l) => l.date === '2026-11-21')!
    // 2 h Saturday before midnight: 39 -> 41, so 1 h regular and 1 h overtime; the 6 h after midnight are a new week.
    assert.equal(sat.codes.OT?.hours, 1)
    assert.equal(sat.codes.REG?.hours, 7)
    assert.equal(r.weeklyHours['2026-11-15'], 41)
    assert.equal(r.weeklyHours['2026-11-22'], 6)
  })

  console.log('Overtime')
  await test('weekly overtime splits on the shift where 40 hours is crossed', () => {
    const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']
    const r = run(days.flatMap((d) => worked(d, '07:00', '16:00')), days.map((d) => shift(d, '07:00', '16:00')), { differentials: [] })
    assert.equal(hours(r, 'REG'), 40)
    assert.equal(hours(r, 'OT'), 5)
    assert.equal(amount(r, 'REG'), 800)
    assert.equal(amount(r, 'OT'), 150)
    assert.equal(r.lines[4].codes.OT?.hours, 5)
    assert.equal(r.lines[3].codes.OT, undefined)
  })
  await test('daily overtime and double time apply where configured (8 regular, 4 overtime, 2 double)', () => {
    const settings = { ...PLAIN, dailyOt: { enabled: true, thresholdHours: 8, dtEnabled: true, dtThresholdHours: 12, dtMultiplier: 2 } }
    const r = run(worked('2026-11-16', '06:00', '20:00'), [shift('2026-11-16', '06:00', '20:00')], { settings, differentials: [] })
    assert.equal(hours(r, 'REG'), 8)
    assert.equal(hours(r, 'OT'), 4)
    assert.equal(hours(r, 'DT'), 2)
    assert.equal(r.grossPay, 8 * 20 + 4 * 30 + 2 * 40)
  })
  await test('daily overtime without double time pays everything past 8 as overtime', () => {
    const settings = { ...PLAIN, dailyOt: { enabled: true, thresholdHours: 8, dtEnabled: false, dtThresholdHours: 12, dtMultiplier: 2 } }
    const r = run(worked('2026-11-16', '06:00', '20:00'), [shift('2026-11-16', '06:00', '20:00')], { settings, differentials: [] })
    assert.equal(hours(r, 'OT'), 6)
    assert.equal(hours(r, 'DT'), 0)
  })
  await test('daily and weekly overtime never count the same hour twice', () => {
    const settings = { ...PLAIN, dailyOt: { enabled: true, thresholdHours: 8, dtEnabled: false, dtThresholdHours: 12, dtMultiplier: 2 } }
    const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']
    const r = run(days.flatMap((d) => worked(d, '06:00', '16:00')), days.map((d) => shift(d, '06:00', '16:00')), { settings, differentials: [] })
    assert.equal(hours(r, 'REG'), 40)
    assert.equal(hours(r, 'OT'), 10)
  })
  await test('exempt staff never get overtime', () => {
    const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']
    const r = run(days.flatMap((d) => worked(d, '06:00', '16:00')), days.map((d) => shift(d, '06:00', '16:00')), { employee: emp({ flsa: 'exempt' }), differentials: [] })
    assert.equal(hours(r, 'OT'), 0)
    assert.equal(hours(r, 'REG'), 60)
  })

  console.log('Holiday and differential stacking')
  await test('worked on Thanksgiving in the evening: base, evening and holiday premium all stack', () => {
    const r = run(worked('2026-11-26', '14:00', '22:00'), [shift('2026-11-26', '14:00', '22:00')])
    assert.equal(amount(r, 'REG'), 160)
    assert.equal(amount(r, 'EVE'), 12)
    assert.equal(hours(r, 'HOL_WORKED'), 8)
    assert.equal(amount(r, 'HOL_WORKED'), 80)
    assert.equal(r.grossPay, 252)
  })
  await test('the same holiday shift after 40 hours: every premium is paid at the overtime multiplier too', () => {
    const early = ['2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25']
    const p = early.flatMap((d) => worked(d, '07:00', '17:00'))
    p.push(...worked('2026-11-26', '14:00', '22:00'))
    const s = [...early.map((d) => shift(d, '07:00', '17:00')), shift('2026-11-26', '14:00', '22:00')]
    const r = run(p, s)
    const thu = r.lines.find((l) => l.date === '2026-11-26')!
    assert.equal(thu.codes.REG, undefined)
    assert.equal(thu.codes.OT?.amount, 240)
    assert.equal(thu.codes.EVE?.amount, 18)
    assert.equal(thu.codes.HOL_WORKED?.amount, 120)
  })
  await test('weekend and night premiums stack on a Saturday night shift', () => {
    const r = run(worked('2026-11-21', '22:00', '06:00', '2026-11-22'), [shift('2026-11-21', '22:00', '06:00')])
    assert.equal(hours(r, 'WKND'), 8)
    assert.equal(hours(r, 'NIGHT'), 8)
    assert.equal(r.grossPay, 160 + 8 + 16)
  })
  await test('a same-day pickup bonus is paid per hour as BONUS', () => {
    const r = run(worked('2026-11-17', '14:00', '22:00'), [shift('2026-11-17', '14:00', '22:00', { isSameDay: true, pickupBonus: 3 })])
    assert.equal(hours(r, 'BONUS'), 8)
    assert.equal(amount(r, 'BONUS'), 24)
  })
  await test('a shift worked exactly as scheduled costs the same here as on the schedule, overtime included', () => {
    const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']
    const types = (d: string) => (d === '2026-11-21' ? ['Evening', 'Weekend'] : ['Evening'])
    const s = days.map((d) => shift(d, '14:00', '22:00', { differentialTypes: types(d) }))
    const r = run(days.flatMap((d) => worked(d, '14:00', '22:00')), s)
    const calendar = shiftCosts(s, [emp()], DIFFS, '2026-11-15')
    const calendarTotal = Object.values(calendar).reduce((sum, c) => sum + c.total, 0)
    assert.equal(r.grossPay, Math.round(calendarTotal * 100) / 100)
  })

  console.log('Early, late and stay-late')
  await test('an early punch is not paid: pay starts at the scheduled start, and the exception blocks approval', () => {
    const r = run(worked('2026-11-16', '05:40', '14:00'), [shift('2026-11-16', '06:00', '14:00')])
    assert.equal(r.paidHours, 8)
    assert.deepEqual(r.exceptions.map((e) => e.type), ['early_in'])
    assert.equal(r.blocking, 1)
  })
  await test('approved early time is paid from the clock-in', () => {
    const p = worked('2026-11-16', '05:40', '14:00')
    const s = [shift('2026-11-16', '06:00', '14:00')]
    const first = run(p, s)
    const r = run(p, s, { resolutions: [resolve(first.exceptions[0].key, 'extra_time_approved')] })
    assert.equal(r.paidHours, 8.33)
    assert.equal(r.blocking, 0)
    assert.equal(hours(r, 'NIGHT'), 0.33)
  })
  await test('within the early tolerance (7 minutes) nothing is flagged and pay starts on time', () => {
    const r = run(worked('2026-11-16', '05:55', '14:00'), [shift('2026-11-16', '06:00', '14:00')])
    assert.equal(r.exceptions.length, 0)
    assert.equal(r.paidHours, 8)
  })
  await test('arriving late is flagged and paid from the clock-in; excusing it pays from the scheduled start', () => {
    const s = [shift('2026-11-16', '06:00', '14:00')]
    const late = run(worked('2026-11-16', '06:15', '14:00'), s)
    assert.equal(late.exceptions[0].type, 'late')
    assert.equal(late.paidHours, 7.75)
    const excused = run(worked('2026-11-16', '06:15', '14:00'), s, { resolutions: [resolve(late.exceptions[0].key, 'excused')] })
    assert.equal(excused.paidHours, 8)
    assert.equal(excused.blocking, 0)
  })
  await test('within the late tolerance nothing is flagged and the person is paid from the scheduled start', () => {
    const r = run(worked('2026-11-16', '06:05', '14:00'), [shift('2026-11-16', '06:00', '14:00')])
    assert.equal(r.exceptions.length, 0)
    assert.equal(r.paidHours, 8)
  })
  await test('staying more than 15 minutes late pays to the scheduled end until extra time is approved', () => {
    const s = [shift('2026-11-16', '06:00', '14:00')]
    const r = run(worked('2026-11-16', '06:00', '14:30'), s)
    assert.equal(r.paidHours, 8)
    assert.equal(r.exceptions[0].type, 'stayed_late')
    const ok = run(worked('2026-11-16', '06:00', '14:30'), s, { resolutions: [resolve(r.exceptions[0].key, 'extra_time_approved')] })
    assert.equal(ok.paidHours, 8.5)
  })
  await test('within the stay-late tolerance the clock-out is paid and nothing is flagged', () => {
    const r = run(worked('2026-11-16', '06:00', '14:10'), [shift('2026-11-16', '06:00', '14:10'.replace('14:10', '14:00'))])
    assert.equal(r.exceptions.length, 0)
    assert.equal(r.paidHours, 8.17)
  })

  console.log('Unscheduled, missed punches, no-shows')
  await test('unscheduled work pays nothing until approved', () => {
    const p = worked('2026-11-17', '08:00', '16:00')
    const r = run(p, [])
    assert.equal(r.paidHours, 0)
    assert.equal(r.exceptions[0].type, 'unscheduled')
    assert.equal(r.blocking, 1)
    const ok = run(p, [], { resolutions: [resolve(r.exceptions[0].key, 'unscheduled_approved')] })
    assert.equal(ok.paidHours, 8)
    assert.equal(ok.blocking, 0)
  })
  await test('a missed clock-out blocks approval and pays nothing until fixed', () => {
    const s = [shift('2026-11-16', '06:00', '14:00')]
    const r = run([punch('in', '2026-11-16', '06:00')], s)
    assert.equal(r.exceptions[0].type, 'missed_out')
    assert.equal(r.blocking, 1)
    assert.equal(r.paidHours, 0)
  })
  await test('a missed clock-out is paid to the scheduled end once the employee attests', () => {
    const s = [shift('2026-11-16', '06:00', '14:00')]
    const first = run([punch('in', '2026-11-16', '06:00')], s)
    const r = run([punch('in', '2026-11-16', '06:00')], s, { resolutions: [resolve(first.exceptions[0].key, 'attested')] })
    assert.equal(r.paidHours, 8)
    assert.equal(r.blocking, 0)
  })
  await test('someone still on the clock is not a missed punch yet', () => {
    const s = [shift('2026-11-16', '06:00', '14:00')]
    const r = run([punch('in', '2026-11-16', '06:00')], s, { asOf: at('2026-11-16', '10:00') })
    assert.equal(r.exceptions.length, 0)
    assert.equal(r.lines[0].onTheClock, true)
  })
  await test('a missed clock-in (a clock-out with no in) is flagged', () => {
    const r = run([punch('out', '2026-11-16', '14:00')], [shift('2026-11-16', '06:00', '14:00')])
    assert.equal(r.exceptions[0].type, 'missed_in')
    assert.equal(r.paidHours, 0)
  })
  await test('an approved fix that adds the missing clock-out clears the exception, and the original punches are untouched', () => {
    const original = [punch('in', '2026-11-16', '06:00')]
    const fix = { kind: 'add' as const, punch: punch('out', '2026-11-16', '14:00'), approved: true }
    const fixed = applyAdjustments(original, [fix])
    assert.equal(original.length, 1)
    assert.equal(fixed.length, 2)
    const r = run(fixed, [shift('2026-11-16', '06:00', '14:00')])
    assert.equal(r.exceptions.length, 0)
    assert.equal(r.paidHours, 8)
  })
  await test('adjustments that are not approved change nothing; edits and voids apply only when approved', () => {
    const a = punch('in', '2026-11-16', '06:00')
    const b = punch('out', '2026-11-16', '14:00')
    assert.deepEqual(applyAdjustments([a, b], [{ kind: 'edit', punchId: a.id, field: 'at', newValue: at('2026-11-16', '07:00'), approved: false }]), [a, b])
    const edited = applyAdjustments([a, b], [{ kind: 'edit', punchId: a.id, field: 'at', newValue: at('2026-11-16', '07:00'), approved: true }])
    assert.equal(edited[0].at, at('2026-11-16', '07:00'))
    assert.equal(a.at, at('2026-11-16', '06:00'))
    assert.equal(applyAdjustments([a, b], [{ kind: 'void', punchId: b.id, approved: true }]).length, 1)
  })
  await test('a scheduled shift nobody clocked in for is a no-show; sick pays it as SICK, other outcomes pay nothing', () => {
    const s = [shift('2026-11-18', '06:00', '14:00')]
    const r = run([], s)
    assert.equal(r.exceptions[0].type, 'no_show')
    assert.equal(r.blocking, 1)
    assert.equal(r.lines[0].kind, 'absent')
    const sick = run([], s, { resolutions: [resolve(r.exceptions[0].key, 'sick')] })
    assert.equal(hours(sick, 'SICK'), 8)
    assert.equal(amount(sick, 'SICK'), 160)
    assert.equal(sick.blocking, 0)
    const unpaid = run([], s, { resolutions: [resolve(r.exceptions[0].key, 'unpaid')] })
    assert.equal(unpaid.grossPay, 0)
    assert.equal(unpaid.blocking, 0)
  })
  await test('a no-show is only declared 15 minutes after the shift starts', () => {
    const s = [shift('2026-11-18', '06:00', '14:00')]
    assert.equal(run([], s, { asOf: at('2026-11-18', '06:10') }).exceptions.length, 0)
    assert.equal(run([], s, { asOf: at('2026-11-18', '06:20') }).exceptions.length, 1)
  })
  await test('a called-off shift is an exception until resolved, and is paid only if resolved as sick', () => {
    const s = [shift('2026-11-18', '06:00', '14:00', { status: 'called_off' })]
    const r = run([], s)
    assert.equal(r.exceptions[0].type, 'call_off')
    assert.equal(r.blocking, 1)
    assert.equal(run([], s, { resolutions: [resolve(r.exceptions[0].key, 'sick')] }).totals.SICK?.hours, 8)
    assert.equal(run([], s, { resolutions: [resolve(r.exceptions[0].key, 'absent')] }).grossPay, 0)
  })
  await test('approved time off is paid as PTO or SICK; time off that is not approved is not', () => {
    const r = run([], [shift('2026-11-19', '06:00', '14:00', { status: 'pto' })], { leave: [{ date: '2026-11-20', hours: 4, code: 'SICK', approved: true }, { date: '2026-11-21', hours: 8, code: 'PTO', approved: false }] })
    assert.equal(hours(r, 'PTO'), 8)
    assert.equal(hours(r, 'SICK'), 4)
    assert.equal(r.grossPay, 160 + 80)
  })

  console.log('Breaks, rounding, matching')
  await test('a shift of six hours or more with a break shorter than 30 minutes is flagged as a short break', () => {
    const p = [punch('in', '2026-11-16', '06:00'), punch('break_start', '2026-11-16', '10:00'), punch('break_end', '2026-11-16', '10:10'), punch('out', '2026-11-16', '14:00')]
    const r = run(p, [shift('2026-11-16', '06:00', '14:00')], { settings: DEFAULT_TIMEKEEPING })
    assert.equal(r.exceptions[0].type, 'short_break')
    assert.equal(r.paidHours, 7.83)
  })
  await test('a shift under six hours needs no break', () => {
    const r = run(worked('2026-11-16', '06:00', '11:00'), [shift('2026-11-16', '06:00', '11:00')], { settings: DEFAULT_TIMEKEEPING })
    assert.equal(r.exceptions.length, 0)
  })
  await test('with automatic break deduction on, no break punches means the required break is taken without an exception', () => {
    const r = run(worked('2026-11-16', '06:00', '14:00'), [shift('2026-11-16', '06:00', '14:00')], { settings: { ...DEFAULT_TIMEKEEPING, autoDeductBreak: true } })
    assert.equal(r.paidHours, 7.5)
    assert.equal(r.exceptions.length, 0)
  })
  await test('rounding changes pay only: 8:04 to 16:11 is paid as 8:00 to 16:15, while the punches stay exact', () => {
    const p = worked('2026-11-17', '08:04', '16:11')
    const first = run(p, [], { settings: { ...PLAIN, roundingMinutes: 15 } })
    const r = run(p, [], { settings: { ...PLAIN, roundingMinutes: 15 }, resolutions: [resolve(first.exceptions[0].key, 'unscheduled_approved')] })
    assert.equal(r.paidHours, 8.25)
    assert.equal(r.lines[0].clockIn, at('2026-11-17', '08:04'))
    assert.equal(r.lines[0].clockOut, at('2026-11-17', '16:11'))
    assert.equal(r.lines[0].paidStart, at('2026-11-17', '08:00'))
    assert.equal(r.lines[0].paidEnd, at('2026-11-17', '16:15'))
  })
  await test('each punch pair is matched to the nearest scheduled shift, so two shifts in a day are both matched', () => {
    const s = [shift('2026-11-16', '06:00', '14:00'), shift('2026-11-16', '14:00', '22:00')]
    const r = run([...worked('2026-11-16', '06:00', '14:00'), ...worked('2026-11-16', '14:00', '22:00')], s)
    assert.equal(r.lines.length, 2)
    assert.deepEqual(r.lines.map((l) => l.shiftId), [s[0].id, s[1].id])
    assert.equal(r.exceptions.length, 0)
  })
  await test('work far from any scheduled shift is unscheduled, not matched to a distant shift', () => {
    const r = run(worked('2026-11-16', '20:00', '23:00'), [shift('2026-11-16', '06:00', '14:00')])
    assert.ok(r.exceptions.some((e) => e.type === 'unscheduled'))
    assert.ok(r.exceptions.some((e) => e.type === 'no_show'))
  })
  await test('a punch outside the location and an offline punch with a far-off device clock are flagged', () => {
    const p = [punch('in', '2026-11-16', '06:00', { insideGeofence: false }), punch('out', '2026-11-16', '14:00', { isOfflineSync: true, deviceTime: at('2026-11-16', '12:00') })]
    const r = run(p, [shift('2026-11-16', '06:00', '14:00')])
    assert.deepEqual(r.exceptions.map((e) => e.type).sort(), ['invalid_time', 'off_geofence'])
    assert.equal(r.paidHours, 8)
  })
  await test('a clock-in and clock-out more than 20 hours apart is an invalid pair and is not paid', () => {
    const r = run([punch('in', '2026-11-16', '06:00'), punch('out', '2026-11-17', '08:00')], [shift('2026-11-16', '06:00', '14:00')])
    assert.ok(r.exceptions.some((e) => e.type === 'invalid_time'))
    assert.equal(r.paidHours, 0)
  })

  console.log('Agency, keys, totals')
  await test('agency workers are never put on payroll: they produce an invoice line at the contract rate, with no overtime', () => {
    const agency = emp({ id: 'e1', employmentType: 'agency', agencyRate: 30, baseRate: null })
    const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']
    const r = run(days.flatMap((d) => worked(d, '06:00', '16:00')), days.map((d) => shift(d, '06:00', '16:00')), { employee: agency })
    assert.equal(r.isAgency, true)
    assert.deepEqual(r.totals, {})
    assert.equal(r.grossPay, 0)
    assert.equal(r.agencyLines.length, 6)
    assert.equal(r.agencyLines[0].amount, 300)
    assert.equal(r.agencyLines.reduce((s, l) => s + l.hours, 0), 60)
  })
  await test('exception keys stay the same when the card is rebuilt, so a resolution survives a recalculation', () => {
    const p = worked('2026-11-16', '06:20', '14:00')
    const s = [shift('2026-11-16', '06:00', '14:00')]
    const a = run(p, s)
    const b = run(p, s)
    assert.deepEqual(a.exceptions.map((e) => e.key), b.exceptions.map((e) => e.key))
    const c = run(p, s, { resolutions: [resolve(a.exceptions[0].key, 'excused')] })
    assert.equal(c.exceptions[0].status, 'resolved')
    assert.equal(c.exceptions[0].resolvedBy, 'sup')
  })
  await test('totals are the sum of the lines, so what is exported always reconciles to what was approved', () => {
    const days = ['2026-11-16', '2026-11-17', '2026-11-18']
    const r = run(days.flatMap((d) => worked(d, '14:00', '22:00')), days.map((d) => shift(d, '14:00', '22:00')))
    for (const code of ['REG', 'EVE'] as const) {
      const sum = r.lines.reduce((s, l) => s + (l.codes[code]?.amount ?? 0), 0)
      assert.equal(Math.round(sum * 100) / 100, r.totals[code]?.amount)
    }
    const all = Object.values(r.totals).reduce((s, t) => s + t.amount, 0)
    assert.equal(Math.round(all * 100) / 100, r.grossPay)
  })
  await test('a shift that started before the period makes no line, but its hours after midnight still count toward that week', () => {
    // Sat 11/14 22:00 to Sun 11/15 06:00 belongs to the last period; its 6 hours on Sunday are in the new week.
    const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']
    const p = [...worked('2026-11-14', '22:00', '06:00', '2026-11-15'), ...days.flatMap((d) => worked(d, '07:00', '15:00'))]
    const s = [shift('2026-11-14', '22:00', '06:00'), ...days.map((d) => shift(d, '07:00', '15:00'))]
    const r = run(p, s, { differentials: [] })
    assert.equal(r.lines.length, 5)
    assert.equal(hours(r, 'REG'), 34)
    assert.equal(hours(r, 'OT'), 6)
    assert.equal(r.lines[4].codes.OT?.hours, 6)
  })
  await test('pay rate changes apply from their effective date', () => {
    const e = emp({ payHistory: [{ effective: '2026-01-01', rate: 20 }, { effective: '2026-11-18', rate: 25 }] })
    const r = run([...worked('2026-11-17', '06:00', '14:00'), ...worked('2026-11-18', '06:00', '14:00')], [shift('2026-11-17', '06:00', '14:00'), shift('2026-11-18', '06:00', '14:00')], { employee: e })
    assert.equal(r.lines[0].codes.REG?.amount, 160)
    assert.equal(r.lines[1].codes.REG?.amount, 200)
  })

  console.log('Typed times')
  await test('typed times are read in the usual ways, and rubbish is refused', () => {
    assert.equal(parseClockInput('2:05 PM'), 14 * 60 + 5)
    assert.equal(parseClockInput('2:05pm'), 14 * 60 + 5)
    assert.equal(parseClockInput('2:05p'), 14 * 60 + 5)
    assert.equal(parseClockInput('14:05'), 14 * 60 + 5)
    assert.equal(parseClockInput('12:00 AM'), 0)
    assert.equal(parseClockInput('12:30 PM'), 12 * 60 + 30)
    assert.equal(parseClockInput('2 pm'), 14 * 60)
    assert.equal(parseClockInput('6:00'), 6 * 60)
    assert.equal(parseClockInput('25:00'), null)
    assert.equal(parseClockInput('2:75 PM'), null)
    assert.equal(parseClockInput('13:00 PM'), null)
    assert.equal(parseClockInput('later'), null)
    assert.equal(clockText(14 * 60 + 5), '2:05 PM')
    assert.equal(clockText(0), '12:00 AM')
  })
  await test('a typed clock-out becomes the next day for an overnight shift, and absurd lengths are refused', () => {
    const line = { date: '2026-11-16', clockIn: at('2026-11-16', '22:00'), clockOut: at('2026-11-17', '06:00') }
    const out = resolveTargetMinute(line, 'out', 6 * 60 + 30, 20)
    assert.deepEqual(out, { ok: true, at: at('2026-11-17', '06:30') })
    const sameDay = resolveTargetMinute({ date: '2026-11-16', clockIn: at('2026-11-16', '06:00'), clockOut: at('2026-11-16', '14:00') }, 'out', 14 * 60 + 30, 20)
    assert.deepEqual(sameDay, { ok: true, at: at('2026-11-16', '14:30') })
    assert.equal(resolveTargetMinute(line, 'in', 23 * 60, 20).ok, true)
    assert.equal(resolveTargetMinute({ date: '2026-11-16', clockIn: at('2026-11-16', '06:00'), clockOut: at('2026-11-16', '14:00') }, 'in', 15 * 60, 20).ok, false)
    assert.equal(resolveTargetMinute({ date: '2026-11-16', clockIn: at('2026-11-16', '06:00'), clockOut: null }, 'out', 6 * 60 + 1, 20).ok, true)
    assert.equal(resolveTargetMinute({ date: '2026-11-16', clockIn: at('2026-11-16', '06:00'), clockOut: null }, 'out', 5 * 60, 20).ok, false)
  })

  console.log('Period summary')
  await test('each card is needs fixing, ready or approved, and the summary cards add up', () => {
    const ana = emp({ id: 'e1', name: 'Ana' })
    const bo = emp({ id: 'e2', name: 'Bo' })
    const cy = emp({ id: 'e3', name: 'Cy', employmentType: 'agency', agencyRate: 30, baseRate: null })
    const s1 = shift('2026-11-16', '06:00', '14:00', { employeeId: 'e1' })
    const s2 = shift('2026-11-16', '06:00', '14:00', { employeeId: 'e2' })
    const s3 = shift('2026-11-16', '06:00', '14:00', { employeeId: 'e3' })
    const mk = (e: typeof ana, p: Punch[], sh: Shift) => calculateTimecard({ employee: e, punches: p, shifts: [sh], differentials: [], settings: PLAIN, ...PERIOD })
    const pu = (id: string, a: string, b: string) => [punch('in', '2026-11-16', a, { employeeId: id }), punch('out', '2026-11-16', b, { employeeId: id })]
    const cards = [mk(ana, pu('e1', '06:00', '14:00'), s1), mk(bo, [punch('in', '2026-11-16', '06:00', { employeeId: 'e2' })], s2), mk(cy, pu('e3', '06:00', '14:00'), s3)]
    const sum = summarizePeriod({ cards, employees: [ana, bo, cy], savedStatuses: { e1: 'director_approved' }, shifts: [s1, s2, s3], periodStart: '2026-11-15', periodEnd: '2026-11-28', today: '2026-12-01', weekBudget: { hours: 100, dollars: 1000, agencyCap: null }, periodDays: 14 })
    assert.deepEqual(sum.rows.map((r) => [r.employeeId, r.state]), [['e1', 'approved'], ['e2', 'needs_fixing'], ['e3', 'ready']])
    assert.deepEqual(sum.counts, { all: 3, needs_fixing: 1, ready: 1, awaiting_director: 0, approved: 1 })
    assert.equal(sum.kpis.payrollCards, 2)
    assert.equal(sum.kpis.approved, 1)
    assert.equal(sum.kpis.openExceptions, 1)
    assert.equal(sum.kpis.workedHours, 16)
    assert.equal(sum.kpis.scheduledToDate, 24)
    assert.equal(sum.kpis.grossPayroll, 160)
    assert.equal(sum.kpis.budgetDollars, 2000)
    assert.equal(sum.kpis.agencyDollars, 240)
    assert.equal(readyForPayroll(sum), false)
  })
  await test('Send to payroll is allowed only when every payroll card is approved and nothing is open; agency workers do not count', () => {
    const ana = emp({ id: 'e1' })
    const s1 = shift('2026-11-16', '06:00', '14:00', { employeeId: 'e1' })
    const card = calculateTimecard({ employee: ana, punches: [punch('in', '2026-11-16', '06:00', { employeeId: 'e1' }), punch('out', '2026-11-16', '14:00', { employeeId: 'e1' })], shifts: [s1], differentials: [], settings: PLAIN, ...PERIOD })
    const base = { cards: [card], employees: [ana], shifts: [s1], periodStart: '2026-11-15', periodEnd: '2026-11-28', today: '2026-12-01', weekBudget: null, periodDays: 14 }
    assert.equal(readyForPayroll(summarizePeriod({ ...base, savedStatuses: {} })), false)
    assert.equal(readyForPayroll(summarizePeriod({ ...base, savedStatuses: { e1: 'director_approved' } })), true)
    assert.equal(readyForPayroll(summarizePeriod({ ...base, cards: [], employees: [], savedStatuses: {} })), false)
  })
  await test('a punch fix the employee asked for and nobody has decided holds the card back like an open exception', () => {
    const ana = emp({ id: 'e1' })
    const s1 = shift('2026-11-16', '06:00', '14:00', { employeeId: 'e1' })
    const card = calculateTimecard({ employee: ana, punches: [punch('in', '2026-11-16', '06:00', { employeeId: 'e1' }), punch('out', '2026-11-16', '14:00', { employeeId: 'e1' })], shifts: [s1], differentials: [], settings: PLAIN, ...PERIOD })
    const base = { cards: [card], employees: [ana], shifts: [s1], periodStart: '2026-11-15', periodEnd: '2026-11-28', today: '2026-12-01', weekBudget: null, periodDays: 14, savedStatuses: {} }
    assert.equal(summarizePeriod(base).rows[0].state, 'ready')
    const held = summarizePeriod({ ...base, pendingRequests: { e1: 2 } })
    assert.equal(held.rows[0].state, 'needs_fixing')
    assert.equal(held.rows[0].blocking, 2)
    assert.equal(held.kpis.openExceptions, 2)
    assert.equal(readyForPayroll(held), false)
    // Someone else's pending request does not affect this card.
    assert.equal(summarizePeriod({ ...base, pendingRequests: { other: 1 } }).rows[0].state, 'ready')
  })

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
}

void main()
