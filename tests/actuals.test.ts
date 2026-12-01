// Tests for schedule actuals and the dashboard's labor numbers (src/lib/timekeeping/actuals.ts). Plain Node.
//
// Run from `villas-manager-dashboard`:
//   node_modules/.bin/rolldown tests/actuals.test.ts --format cjs --platform node --file "$TEMP/actuals.test.cjs" && node "$TEMP/actuals.test.cjs"

import assert from 'node:assert/strict'
import { weekTotals } from '../src/lib/scheduling/calc.ts'
import type { Differential, Employee, Shift } from '../src/lib/scheduling/types.ts'
import { blendWeek, laborSnapshot } from '../src/lib/timekeeping/actuals.ts'
import { calculateTimecard, minuteOfDate } from '../src/lib/timekeeping/engine.ts'
import type { Punch, PunchType } from '../src/lib/timekeeping/types.ts'
import { DEFAULT_TIMEKEEPING } from '../src/lib/timekeeping/types.ts'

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

const DIFFS: Differential[] = []
const hm = (s: string): number => {
  const [h, m] = s.split(':').map(Number)
  return h * 60 + m
}

function emp(id: string, over: Partial<Employee> = {}): Employee {
  return { id, name: `Person ${id}`, positionIds: ['CNA'], flsa: 'non_exempt', employmentType: 'FT', status: 'Active', payHistory: [{ effective: '2020-01-01', rate: 20 }] as never, baseRate: 20, agencyRate: null, smsOptIn: true, maxHoursPerWeek: null, ...over }
}

let sn = 0
function shift(id: string, date: string, from: string, to: string): Shift {
  return { id: `s${++sn}`, date, startMin: hm(from), endMin: hm(to), breakMinutes: 0, positionId: 'CNA', unit: null, employeeId: id, status: 'scheduled', source: 'schedule', isSameDay: false, pickupBonus: 0, differentialTypes: [], templateId: null, version: 1 }
}

let pn = 0
const punch = (id: string, type: PunchType, date: string, time: string): Punch => ({ id: `p${++pn}`, employeeId: id, type, at: minuteOfDate(date, hm(time)) })

const WEEK = '2026-11-15' // Sunday

/** Ana works 6 x 8 h Sun-Fri (so 48 h in the week, 8 of them overtime); only the first four days have passed. */
function build(today: string) {
  const ana = emp('ana')
  const shifts: Shift[] = []
  const punches: Punch[] = []
  for (let d = 0; d < 6; d++) {
    const date = `2026-11-${15 + d}`
    shifts.push(shift('ana', date, '08:00', '16:00'))
    if (date < today) punches.push(punch('ana', 'in', date, '08:00'), punch('ana', 'out', date, '16:00'))
  }
  const card = calculateTimecard({ employee: ana, punches, shifts, periodStart: WEEK, periodEnd: '2026-11-21', settings: DEFAULT_TIMEKEEPING, differentials: DIFFS, asOf: minuteOfDate(today, 0) })
  return { ana, shifts, punches, card }
}

async function main() {
  console.log('Schedule actuals and labor numbers')

  await test('a week with no days passed is just the schedule', () => {
    const { ana, shifts, card } = build('2026-11-15')
    const b = blendWeek({ weekStart: WEEK, today: '2026-11-15', shifts, employees: [ana], differentials: DIFFS, cards: [card] })
    assert.equal(b.actualThrough, null)
    assert.deepEqual(b.totals, weekTotals(shifts, [ana], DIFFS, WEEK))
  })

  await test('past days use timecard hours and dollars; later days use the schedule; overtime lands on the right days', () => {
    const { ana, shifts, card } = build('2026-11-19')
    const b = blendWeek({ weekStart: WEEK, today: '2026-11-19', shifts, employees: [ana], differentials: DIFFS, cards: [card] })
    assert.equal(b.actualThrough, '2026-11-18')
    assert.equal(b.actualHours, 32)
    assert.equal(b.projectedHours, 16)
    assert.equal(b.totals.scheduledHours, 48)
    // 40 h regular at $20 and 8 h overtime at $30.
    assert.equal(b.totals.laborDollars, 40 * 20 + 8 * 30)
    assert.equal(b.totals.overtimeHours, 8)
    assert.equal(b.totals.byEmployee.ana.hours, 48)
  })

  await test('actual + projected matches the schedule when people worked exactly what was scheduled', () => {
    const { ana, shifts, card } = build('2026-11-19')
    const b = blendWeek({ weekStart: WEEK, today: '2026-11-19', shifts, employees: [ana], differentials: DIFFS, cards: [card] })
    const planned = weekTotals(shifts, [ana], DIFFS, WEEK)
    assert.equal(b.totals.scheduledHours, planned.scheduledHours)
    assert.equal(b.totals.laborDollars, planned.laborDollars)
    assert.equal(b.totals.overtimeHours, planned.overtimeHours)
  })

  await test('overtime already happened in the past days shows up even when the schedule alone would not show it', () => {
    const ana = emp('ana')
    // Scheduled 4 x 8 h = 32 h, but on Monday she stayed until midnight and on Tuesday too: 8 + 16 + 16 ... = well over 40.
    const shifts = [shift('ana', '2026-11-16', '08:00', '16:00'), shift('ana', '2026-11-17', '08:00', '16:00'), shift('ana', '2026-11-18', '08:00', '16:00'), shift('ana', '2026-11-19', '08:00', '16:00')]
    const punches = [
      punch('ana', 'in', '2026-11-16', '08:00'), punch('ana', 'out', '2026-11-16', '23:00'),
      punch('ana', 'in', '2026-11-17', '08:00'), punch('ana', 'out', '2026-11-17', '23:00'),
      punch('ana', 'in', '2026-11-18', '08:00'), punch('ana', 'out', '2026-11-18', '23:00'),
    ]
    const card = calculateTimecard({
      employee: ana, punches, shifts, periodStart: WEEK, periodEnd: '2026-11-21', settings: { ...DEFAULT_TIMEKEEPING, stayLateToleranceMin: 600 }, differentials: DIFFS,
      resolutions: [], asOf: minuteOfDate('2026-11-19', 0),
    })
    const planned = weekTotals(shifts, [ana], DIFFS, WEEK)
    assert.equal(planned.overtimeHours, 0)
    const b = blendWeek({ weekStart: WEEK, today: '2026-11-19', shifts, employees: [ana], differentials: DIFFS, cards: [card] })
    assert.ok(b.actualHours > 24, `actual hours ${b.actualHours} should be more than the 24 scheduled for those days`)
    assert.ok(b.totals.scheduledHours > planned.scheduledHours, `total ${b.totals.scheduledHours} vs planned ${planned.scheduledHours}`)
  })

  await test('agency hours that were worked count as agency cost, not payroll overtime', () => {
    const rita = emp('rita', { employmentType: 'agency', agencyRate: 40, baseRate: null })
    const shifts = [shift('rita', '2026-11-16', '08:00', '16:00'), shift('rita', '2026-11-20', '08:00', '16:00')]
    const punches = [punch('rita', 'in', '2026-11-16', '08:00'), punch('rita', 'out', '2026-11-16', '16:00')]
    const card = calculateTimecard({ employee: rita, punches, shifts, periodStart: WEEK, periodEnd: '2026-11-21', settings: DEFAULT_TIMEKEEPING, differentials: DIFFS, asOf: minuteOfDate('2026-11-19', 0) })
    const b = blendWeek({ weekStart: WEEK, today: '2026-11-19', shifts, employees: [rita], differentials: DIFFS, cards: [card] })
    assert.equal(b.totals.agencyHours, 16)
    assert.equal(b.totals.agencyDollars, 640)
    assert.equal(b.totals.overtimeHours, 0)
  })

  await test('a week that is completely in the past is all actual', () => {
    const { ana, shifts, card } = build('2026-12-10')
    const b = blendWeek({ weekStart: WEEK, today: '2026-12-10', shifts, employees: [ana], differentials: DIFFS, cards: [card] })
    assert.equal(b.actualThrough, '2026-11-21')
    assert.equal(b.projectedHours, 0)
    assert.equal(b.totals.scheduledHours, 48)
  })

  // ---- dashboard numbers
  await test('labor numbers: overtime percent, care hours per resident day, call-offs and no-shows', () => {
    const { ana, shifts, card } = build('2026-11-19')
    const noShowCard = calculateTimecard({ employee: emp('bo'), punches: [], shifts: [shift('bo', '2026-11-16', '08:00', '16:00')], periodStart: WEEK, periodEnd: '2026-11-21', settings: DEFAULT_TIMEKEEPING, differentials: DIFFS, asOf: minuteOfDate('2026-11-19', 0) })
    void ana
    void shifts
    const snap = laborSnapshot({ cards: [card, noShowCard], periodStart: WEEK, through: '2026-11-18', census: 4 })
    assert.equal(snap.daysCounted, 4)
    assert.equal(snap.workedHours, 32)
    assert.equal(snap.overtimeHours, 0)
    assert.equal(snap.careHoursPerResidentDay, 2) // 32 h / (4 residents x 4 days)
    assert.equal(snap.noShows, 1)
    assert.equal(snap.callOffs, 0)
  })
  await test('labor numbers: overtime percent counts payroll staff only; missing census gives no care-hours number', () => {
    const { card } = build('2026-11-22')
    const snap = laborSnapshot({ cards: [card], periodStart: WEEK, through: '2026-11-21', census: null })
    assert.equal(snap.overtimePct, 16.7) // 8 of 48 payroll hours
    assert.equal(snap.careHoursPerResidentDay, null)
  })

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
}

void main()
