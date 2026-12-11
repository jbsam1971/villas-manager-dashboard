// Tests for the KPI tiles and occupancy trend (src/lib/kpis.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/kpis.test.ts --format cjs --platform node --file "$TEMP/kpis.test.cjs" && node "$TEMP/kpis.test.cjs"

import assert from 'node:assert/strict'
import { addDays, buildKpiTiles, censusFlips, countOn, lastWeeks, meetsGoal, occupancyWeeks, per1000, residentDays } from '../src/lib/kpis.ts'
import type { AdmissionEntry, MoveEntry } from '../src/lib/transfers.ts'
import { EMPTY_SETTINGS } from '../src/lib/communitySettings.ts'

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

const TODAY = '2026-12-11'
const at = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d, 10)
}
const adm = (recordId: string, day: string, type = 'Admission'): AdmissionEntry => ({ id: `${recordId}${day}`, recordId, at: at(day), type })
const mv = (recordId: string, day: string, type: string): MoveEntry => ({ id: `${recordId}${day}`, recordId, at: at(day), type, reason: '', destination: '' })

test('dates step across months', () => {
  assert.equal(addDays('2026-12-01', -1), '2026-11-30')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  const w = lastWeeks(TODAY)
  assert.equal(w.length, 12)
  assert.deepEqual(w[11], { start: '2026-12-05', end: '2026-12-11', label: 'Dec 5' })
  assert.equal(w[0].end, addDays(TODAY, -77))
})

test('census only changes on a move-in or a move-out for good; a hospital stay and its re-admission do not', () => {
  const flips = censusFlips(
    [mv('A', '2026-11-10', 'Medical Transfer'), mv('B', '2026-11-20', 'Move Out/Discharge'), mv('C', '2026-11-25', 'Deceased')],
    [adm('A', '2026-01-01'), adm('A', '2026-11-14', 'Re-Admission'), adm('B', '2026-11-01'), adm('D', '2026-12-03'), adm('E', '2026-12-04', 'Pending Resident')],
  )
  // C was never admitted in the data: their death does not take anyone away.
  assert.deepEqual(flips, [
    { day: '2026-01-01', delta: 1 },
    { day: '2026-11-01', delta: 1 },
    { day: '2026-11-20', delta: -1 },
    { day: '2026-12-03', delta: 1 },
  ])
  // A re-admission after a move-out is a move-in again.
  assert.deepEqual(censusFlips([mv('B', '2026-11-20', 'Move Out/Discharge')], [adm('B', '2026-11-01'), adm('B', '2026-12-01', 'Re-Admission')]).map((f) => f.delta), [1, -1, 1])
})

test('earlier counts step back from today’s real count, never below zero or above the units', () => {
  const flips = [
    { day: '2026-11-01', delta: 1 as const },
    { day: '2026-11-20', delta: -1 as const },
    { day: '2026-12-03', delta: 1 as const },
  ]
  assert.equal(countOn(10, flips, TODAY, TODAY), 10)
  assert.equal(countOn(10, flips, '2026-12-02', TODAY), 9)
  assert.equal(countOn(10, flips, '2026-11-19', TODAY), 10)
  assert.equal(countOn(10, flips, '2026-10-31', TODAY), 9)
  assert.equal(countOn(0, flips, '2026-12-02', TODAY), 0)
  assert.equal(countOn(10, [{ day: '2026-12-03', delta: -1 }], '2026-12-02', TODAY, 10), 10)
  assert.equal(residentDays(10, flips, '2026-12-01', '2026-12-04', TODAY), 9 + 9 + 10 + 10)
  assert.equal(per1000(1, 300), 3.3)
  assert.equal(per1000(1, 0), null)
})

test('occupancy weeks: percent of units at each week’s end, with that week’s move-ins and move-outs', () => {
  const weeks = occupancyWeeks({ today: TODAY, totalUnits: 20, occupiedUnits: 10, flips: [{ day: '2026-12-03', delta: 1 }, { day: '2026-11-20', delta: -1 }] })
  assert.equal(weeks[11].percent, 50)
  assert.equal(weeks[10].percent, 50) // the week Nov 28 – Dec 4 ends after the Dec 3 move-in
  assert.equal(weeks[10].moveIns, 1)
  assert.equal(weeks[9].percent, 45)
  assert.equal(weeks[8].moveOuts, 1)
  assert.equal(weeks[8].percent, 45)
  assert.equal(weeks[7].percent, 50)
})

test('tiles: values, comparisons, goals and where each one links', () => {
  const medDaily = new Map<string, { doses: number; onTime: number }>()
  for (let i = 1; i <= 7; i++) medDaily.set(addDays(TODAY, -i), { doses: 10, onTime: 9 })
  for (let i = 8; i <= 14; i++) medDaily.set(addDays(TODAY, -i), { doses: 10, onTime: 10 })
  const tiles = buildKpiTiles({
    today: TODAY,
    totalUnits: 20,
    occupiedUnits: 10,
    census: 11,
    flips: [{ day: '2026-12-03', delta: 1 }],
    fallDays: ['2026-12-01', '2026-11-01'],
    medDaily,
    labor: [
      { label: '11/16 – 11/29', overtimePct: 3, careHoursPerResidentDay: 2.5 },
      { label: '11/30 – 12/13', overtimePct: 4.5, careHoursPerResidentDay: 3.1 },
    ],
    goals: { ...EMPTY_SETTINGS, occupancyBudget: 93, medPassGoal: 98, fallsGoal: 7, careHoursBudget: 2.9, overtimeGoal: 4 },
  })
  const [occ, census, med, falls, care, ot] = tiles
  assert.equal(occ.value, '50.0')
  assert.equal(occ.delta, '▲ 5.0 pts vs 4 weeks ago')
  assert.equal(occ.target, 'Budget 93.0%')
  assert.equal(occ.data.length, 12)
  assert.equal(census.value, '11')
  assert.equal(census.unit, 'residents · 10 of 20 units')
  assert.equal(census.delta, '+1 in / −0 out, 30 days')
  assert.equal(med.value, '90.0')
  assert.equal(med.delta, '▼ 10.0 pts vs the week before')
  assert.equal(med.deltaGood, false)
  assert.equal(med.data.length, 7)
  // 1 fall in the last 30 days over 10×(Nov 12–Dec 2) + 11×(Dec 3–11) = 210 + 99 = 309 resident days
  assert.equal(falls.value, '3.2')
  assert.equal(falls.target, 'Goal under 7')
  assert.equal(falls.href, '/incidents?view=falls&from=2026-11-12&to=2026-12-11')
  assert.equal(care.value, '3.10')
  assert.equal(care.delta, '0.20 over budget')
  assert.equal(ot.delta, '▲ 1.5 pts vs last pay period')
  assert.equal(ot.deltaGood, false)
  assert.equal(meetsGoal('Overtime', ot.value, { ...EMPTY_SETTINGS, overtimeGoal: 4 }), false)
  assert.equal(meetsGoal('Occupancy', '95', EMPTY_SETTINGS), null)
})

test('blank goals and data still loading read plainly', () => {
  const tiles = buildKpiTiles({ today: TODAY, totalUnits: 0, occupiedUnits: 0, census: 0, flips: [], fallDays: [], medDaily: null, labor: null, goals: EMPTY_SETTINGS })
  assert.equal(tiles[0].value, '—')
  assert.equal(tiles[0].target, 'No budget set')
  assert.equal(tiles[2].value, '…')
  assert.equal(tiles[2].delta, 'Loading…')
  assert.equal(tiles[3].target, 'No goal set')
  assert.equal(tiles[5].delta, 'Loading…')
})

console.log(`\n${passed} passed`)
