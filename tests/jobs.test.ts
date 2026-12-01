// Tests for the attendance checks (no-show, missed clock-out) and the integration chains from the acceptance list:
//   punch -> timecard line -> schedule actuals -> dashboard overtime
//   no-show -> open shift -> offers sent
//   missed clock-out -> text through the simulated provider
// Plain Node, no platform.
//
// Run from `villas-manager-dashboard`:
//   node_modules/.bin/rolldown tests/jobs.test.ts --format cjs --platform node --file "$TEMP/jobs.test.cjs" && node "$TEMP/jobs.test.cjs"

import assert from 'node:assert/strict'
import { rankCandidates } from '../src/lib/scheduling/candidates.ts'
import type { CandidateContext } from '../src/lib/scheduling/candidates.ts'
import type { ShiftStore } from '../src/lib/scheduling/claim.ts'
import { planOffers, sendOffers } from '../src/lib/scheduling/offers.ts'
import type { MessageEntry, Offer, OfferDeps } from '../src/lib/scheduling/offers.ts'
import { FakeProvider } from '../src/lib/scheduling/sms.ts'
import { weekTotals } from '../src/lib/scheduling/calc.ts'
import type { Differential, Employee, Shift } from '../src/lib/scheduling/types.ts'
import { blendWeek, laborSnapshot } from '../src/lib/timekeeping/actuals.ts'
import { calculateTimecard, minuteOfDate } from '../src/lib/timekeeping/engine.ts'
import { missedClockOutText, missedOutKey, noShowAlertText, noShowKey, planMissedClockOuts, planNoShows } from '../src/lib/timekeeping/jobs.ts'
import type { JobInput } from '../src/lib/timekeeping/jobs.ts'
import { runAttendanceJobs } from '../src/lib/timekeeping/jobsRun.ts'
import type { AlertRecord, JobDeps } from '../src/lib/timekeeping/jobsRun.ts'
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

// ---------------------------------------------------------------- fixtures

const DIFFS: Differential[] = []
const DAY = '2026-12-01' // Tuesday
const hm = (s: string): number => {
  const [h, m] = s.split(':').map(Number)
  return h * 60 + m
}
const at = (date: string, time: string): number => minuteOfDate(date, hm(time))

function emp(id: string, over: Partial<Employee> = {}): Employee {
  return { id, name: `Person ${id}`, positionIds: ['CNA'], flsa: 'non_exempt', employmentType: 'FT', status: 'Active', payHistory: [], baseRate: 20, agencyRate: null, smsOptIn: true, maxHoursPerWeek: null, ...over }
}

let sn = 0
function shift(employeeId: string | null, date: string, from: string, to: string, over: Partial<Shift> = {}): Shift {
  return { id: `s${++sn}`, date, startMin: hm(from), endMin: hm(to), breakMinutes: 0, positionId: 'CNA', unit: 'Hall A', employeeId, status: 'scheduled', source: 'schedule', isSameDay: false, pickupBonus: 0, differentialTypes: [], templateId: 'Day', version: 1, ...over }
}

let pn = 0
const punch = (employeeId: string, type: PunchType, date: string, time: string): Punch => ({ id: `p${++pn}`, employeeId, type, at: at(date, time) })

function input(over: Partial<JobInput> & Pick<JobInput, 'now'>): JobInput {
  return { shifts: [], punches: [], settings: DEFAULT_TIMEKEEPING, already: new Set(), ...over }
}

async function main() {
  console.log('No-show check')

  await test('a shift 14 minutes in with nobody clocked in is not yet a no-show; at 15 minutes it is', () => {
    const s = shift('a', DAY, '06:00', '14:00')
    assert.deepEqual(planNoShows(input({ now: at(DAY, '06:14'), shifts: [s] })), [])
    const found = planNoShows(input({ now: at(DAY, '06:15'), shifts: [s] }))
    assert.equal(found.length, 1)
    assert.equal(found[0].minutesLate, 15)
    assert.equal(found[0].key, noShowKey(s))
  })
  await test('someone who clocked in, even a bit early, is not a no-show', () => {
    const s = shift('a', DAY, '06:00', '14:00')
    assert.deepEqual(planNoShows(input({ now: at(DAY, '07:00'), shifts: [s], punches: [punch('a', 'in', DAY, '06:40')] })), [])
    assert.deepEqual(planNoShows(input({ now: at(DAY, '07:00'), shifts: [s], punches: [punch('a', 'in', DAY, '05:55')] })), [])
  })
  await test('another person clocking in does not cover for the missing one', () => {
    const s = shift('a', DAY, '06:00', '14:00')
    assert.equal(planNoShows(input({ now: at(DAY, '06:30'), shifts: [s], punches: [punch('b', 'in', DAY, '06:00')] })).length, 1)
  })
  await test('called-off, cancelled, open and unassigned shifts are never no-shows', () => {
    const shifts = [shift('a', DAY, '06:00', '14:00', { status: 'called_off' }), shift('b', DAY, '06:00', '14:00', { status: 'cancelled' }), shift(null, DAY, '06:00', '14:00', { status: 'open' }), shift('c', DAY, '06:00', '14:00', { status: 'pto' })]
    assert.deepEqual(planNoShows(input({ now: at(DAY, '07:00'), shifts })), [])
  })
  await test('a shift that is already over is left to the timecard, not alerted now', () => {
    const s = shift('a', DAY, '06:00', '14:00')
    assert.deepEqual(planNoShows(input({ now: at(DAY, '14:30'), shifts: [s] })), [])
  })
  await test('an overnight shift is a no-show 15 minutes after its evening start, and not before it starts', () => {
    const s = shift('a', DAY, '22:00', '06:00')
    assert.deepEqual(planNoShows(input({ now: at(DAY, '21:00'), shifts: [s] })), [])
    assert.equal(planNoShows(input({ now: at(DAY, '22:20'), shifts: [s] })).length, 1)
  })
  await test('the same shift is never alerted twice (already-alerted keys are skipped)', () => {
    const s = shift('a', DAY, '06:00', '14:00')
    assert.deepEqual(planNoShows(input({ now: at(DAY, '07:00'), shifts: [s], already: new Set([noShowKey(s)]) })), [])
  })
  await test('the latest no-shows come after the earliest ones are listed first', () => {
    const a = shift('a', DAY, '06:00', '14:00')
    const b = shift('b', DAY, '06:30', '14:30')
    assert.deepEqual(planNoShows(input({ now: at(DAY, '07:00'), shifts: [b, a] })).map((x) => x.employeeId), ['a', 'b'])
  })
  await test('the no-show wording names the person, the shift start and how late', () => {
    const s = shift('a', DAY, '06:00', '14:00')
    const [a] = planNoShows(input({ now: at(DAY, '06:20'), shifts: [s] }))
    assert.equal(noShowAlertText('Ana Ruiz', a), "No-show: Ana Ruiz hasn't clocked in for the 6:00 AM shift (20 minutes late). Offers for the open shift have started.")
  })

  console.log('Missed clock-out check')

  await test('still clocked in 59 minutes after the shift ended is fine; at 60 minutes a reminder is due', () => {
    const s = shift('a', DAY, '06:00', '14:00')
    const punches = [punch('a', 'in', DAY, '06:00')]
    assert.deepEqual(planMissedClockOuts(input({ now: at(DAY, '14:59'), shifts: [s], punches })), [])
    const found = planMissedClockOuts(input({ now: at(DAY, '15:00'), shifts: [s], punches }))
    assert.equal(found.length, 1)
    assert.equal(found[0].minutesOver, 60)
    assert.equal(found[0].shift?.id, s.id)
  })
  await test('someone who clocked out, or is on a break, is handled correctly (out: nothing; break: still due)', () => {
    const s = shift('a', DAY, '06:00', '14:00')
    const out = [punch('a', 'in', DAY, '06:00'), punch('a', 'out', DAY, '14:05')]
    assert.deepEqual(planMissedClockOuts(input({ now: at(DAY, '16:00'), shifts: [s], punches: out })), [])
    const brk = [punch('a', 'in', DAY, '06:00'), punch('a', 'break_start', DAY, '10:00')]
    assert.equal(planMissedClockOuts(input({ now: at(DAY, '16:00'), shifts: [s], punches: brk })).length, 1)
  })
  await test('one reminder per clock-in: an already-reminded punch is skipped', () => {
    const s = shift('a', DAY, '06:00', '14:00')
    const p = punch('a', 'in', DAY, '06:00')
    const key = missedOutKey('a', p.id, DAY)
    assert.deepEqual(planMissedClockOuts(input({ now: at(DAY, '16:00'), shifts: [s], punches: [p], already: new Set([key]) })), [])
  })
  await test('overnight: still clocked in an hour after a night shift ends gets a reminder', () => {
    const s = shift('a', DAY, '22:00', '06:00')
    const p = [punch('a', 'in', DAY, '22:00')]
    assert.deepEqual(planMissedClockOuts(input({ now: at('2026-12-02', '06:30'), shifts: [s], punches: p })), [])
    assert.equal(planMissedClockOuts(input({ now: at('2026-12-02', '07:05'), shifts: [s], punches: p })).length, 1)
  })
  await test('clocked in with no matching shift: reminded after the longest allowed shift, not before', () => {
    const p = [punch('a', 'in', DAY, '06:00')]
    assert.deepEqual(planMissedClockOuts(input({ now: at(DAY, '20:00'), punches: p })), [])
    // Forgotten for more than the maximum, so the person counts as clocked out again and is left to the timecard.
    assert.deepEqual(planMissedClockOuts(input({ now: at('2026-12-03', '06:00'), punches: p })), [])
  })
  await test('the reminder wording names the shift end, how to fix it, and STOP', () => {
    const s = shift('a', DAY, '06:00', '14:00')
    const [m] = planMissedClockOuts(input({ now: at(DAY, '15:30'), shifts: [s], punches: [punch('a', 'in', DAY, '06:00')] }))
    const t = missedClockOutText('The Villas', m)
    assert.match(t, /The Villas: you're still clocked in from your shift that ended at 2:00 PM/)
    assert.match(t, /Fix a punch/)
    assert.match(t, /Reply STOP/)
  })

  console.log('Running the checks')

  function deps(over: Partial<JobDeps> & Pick<JobDeps, 'input'>) {
    const provider = new FakeProvider()
    const saved: AlertRecord[] = []
    const messages: MessageEntry[] = []
    const phones: Record<string, string> = { a: '(406) 555-0101', b: '(406) 555-0102', sup: '(406) 555-0199' }
    const d: JobDeps = {
      community: 'The Villas',
      employeeName: (id) => (id === 'a' ? 'Ana Ruiz' : id === 'b' ? 'Ben Okoro' : id),
      phoneOf: (id) => phones[id] ?? null,
      optedOut: () => false,
      supervisor: { id: 'sup', name: 'Cara Crane' },
      provider,
      quiet: false,
      saveAlert: async (a) => void saved.push(a),
      startCoverage: async (s) => `open-for-${s.id}`,
      offerCoverage: async () => 3,
      logMessage: async (m) => void messages.push(m),
      nowIso: '2026-12-01T06:20:00Z',
      ...over,
    }
    return { d, provider, saved, messages }
  }

  await test('a no-show is saved as an alert, an open shift is started, offers go out, and the supervisor is texted', async () => {
    const s = shift('a', DAY, '06:00', '14:00')
    const { d, provider, saved, messages } = deps({ input: input({ now: at(DAY, '06:20'), shifts: [s] }) })
    const report = await runAttendanceJobs(d)
    assert.equal(report.noShows.length, 1)
    assert.deepEqual(report.noShows[0], { name: 'Ana Ruiz', shiftStart: hm('06:00'), minutesLate: 20, openShiftId: `open-for-${s.id}`, offersSent: 3, supervisorTexted: true })
    assert.equal(saved.length, 1)
    assert.equal(saved[0].type, 'no_show')
    assert.equal(saved[0].key, noShowKey(s))
    assert.equal(provider.sent.length, 1)
    assert.equal(provider.sent[0].to, '(406) 555-0199')
    assert.equal(provider.sent[0].template, 'no_show_alert')
    assert.equal(messages[0].template, 'no_show_alert')
  })
  await test('running the checks twice does the work once (the saved alert key stops the second run)', async () => {
    const s = shift('a', DAY, '06:00', '14:00')
    const first = deps({ input: input({ now: at(DAY, '06:20'), shifts: [s] }) })
    await runAttendanceJobs(first.d)
    const second = deps({ input: input({ now: at(DAY, '06:25'), shifts: [s], already: new Set(first.saved.map((a) => a.key)) }) })
    const report = await runAttendanceJobs(second.d)
    assert.deepEqual(report.noShows, [])
    assert.equal(second.provider.sent.length, 0)
    assert.equal(second.saved.length, 0)
  })
  await test('a missed clock-out is texted to the person through the provider and logged, once', async () => {
    const s = shift('a', DAY, '06:00', '14:00')
    const { d, provider, saved, messages } = deps({ input: input({ now: at(DAY, '15:10'), shifts: [s], punches: [punch('a', 'in', DAY, '06:00')] }) })
    const report = await runAttendanceJobs(d)
    assert.equal(report.reminders.length, 1)
    assert.equal(report.reminders[0].texted, true)
    assert.equal(provider.sent.length, 1)
    assert.equal(provider.sent[0].to, '(406) 555-0101')
    assert.equal(provider.sent[0].template, 'missed_clock_out')
    assert.match(provider.sent[0].text, /still clocked in/)
    assert.equal(saved[0].type, 'missed_out')
    assert.equal(messages[0].employeeName, 'Ana Ruiz')
  })
  await test('quiet hours hold the reminder: nothing is texted and nothing is saved, so the next run sends it', async () => {
    const s = shift('a', DAY, '14:00', '22:00')
    const { d, provider, saved } = deps({ quiet: true, input: input({ now: at(DAY, '23:10'), shifts: [s], punches: [punch('a', 'in', DAY, '14:00')] }) })
    const report = await runAttendanceJobs(d)
    assert.equal(report.held, 1)
    assert.equal(report.reminders.length, 0)
    assert.equal(provider.sent.length, 0)
    assert.equal(saved.length, 0)
  })
  await test('no number, or STOP, means no text but the reminder is still recorded for the app', async () => {
    const s = shift('a', DAY, '06:00', '14:00')
    const p = [punch('a', 'in', DAY, '06:00')]
    const none = deps({ phoneOf: () => null, input: input({ now: at(DAY, '15:10'), shifts: [s], punches: p }) })
    const r1 = await runAttendanceJobs(none.d)
    assert.equal(r1.reminders[0].texted, false)
    assert.match(r1.reminders[0].why, /No mobile number/)
    assert.equal(none.saved.length, 1)
    const stopped = deps({ optedOut: () => true, input: input({ now: at(DAY, '15:10'), shifts: [s], punches: p }) })
    const r2 = await runAttendanceJobs(stopped.d)
    assert.match(r2.reminders[0].why, /Replied STOP/)
    assert.equal(stopped.provider.sent.length, 0)
  })
  await test('a failed text is reported and still recorded; the supervisor with no phone just is not told', async () => {
    const s = shift('a', DAY, '06:00', '14:00')
    const failing = deps({ input: input({ now: at(DAY, '15:10'), shifts: [s], punches: [punch('a', 'in', DAY, '06:00')] }) })
    ;(failing.provider as FakeProvider).failFor.add('(406) 555-0101')
    const r = await runAttendanceJobs(failing.d)
    assert.equal(r.reminders[0].texted, false)
    assert.equal(failing.messages[0].status, 'failed')
    const noSup = deps({ supervisor: null, input: input({ now: at(DAY, '06:20'), shifts: [shift('a', DAY, '06:00', '14:00')] }) })
    const r2 = await runAttendanceJobs(noSup.d)
    assert.equal(r2.noShows[0].supervisorTexted, false)
    assert.equal(r2.noShows[0].offersSent, 3)
  })

  console.log('Integration chains')

  await test('punch -> timecard line -> schedule actuals -> dashboard overtime', () => {
    const ana = emp('ana')
    const shifts: Shift[] = []
    const punches: Punch[] = []
    for (const d of ['2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20']) {
      shifts.push(shift('ana', d, '08:00', '16:00'))
      punches.push(punch('ana', 'in', d, '08:00'), punch('ana', 'out', d, '16:00'))
    }
    const card = calculateTimecard({ employee: ana, punches, shifts, periodStart: '2026-11-15', periodEnd: '2026-11-28', settings: DEFAULT_TIMEKEEPING, differentials: DIFFS, asOf: at('2026-11-21', '00:00') })
    // the timecard line
    assert.equal(card.lines.length, 6)
    assert.equal(card.totals.OT?.hours, 8)
    // the schedule
    const week = blendWeek({ weekStart: '2026-11-15', today: '2026-11-21', shifts, employees: [ana], differentials: DIFFS, cards: [card] })
    assert.equal(week.totals.overtimeHours, 8)
    assert.equal(week.totals.scheduledHours, 48)
    assert.equal(week.totals.laborDollars, card.grossPay)
    assert.notEqual(weekTotals(shifts, [ana], DIFFS, '2026-11-15').overtimeHours, 0)
    // the dashboard
    const snap = laborSnapshot({ cards: [card], periodStart: '2026-11-15', through: '2026-11-20', census: 6 })
    assert.equal(snap.overtimeHours, 8)
    assert.equal(snap.overtimePct, 16.7)
    assert.equal(snap.careHoursPerResidentDay, 1.33) // 48 h over 6 residents and 6 days
  })

  await test('no-show -> open shift -> offers actually sent to eligible people through the offer flow', async () => {
    const staff = [emp('a'), emp('b'), emp('c')]
    const s = shift('a', DAY, '06:00', '14:00', { templateId: 'Day' })
    const alerts = deps({ input: input({ now: at(DAY, '06:20'), shifts: [s] }) })
    let opened: Shift | null = null
    const provider = new FakeProvider()
    const offers: Offer[] = []
    let stored: Shift | null = null
    alerts.d.startCoverage = async (late) => {
      opened = { ...late, id: 'open-new', employeeId: null, status: 'open', source: 'no_show', isSameDay: true, version: 1 }
      stored = { ...opened }
      return opened.id
    }
    alerts.d.offerCoverage = async () => {
      const store: ShiftStore = {
        async get() {
          return stored ? { ...stored } : null
        },
        async compareAndSet(_id, v, patch) {
          if (!stored || stored.version !== v) return { ok: false }
          stored = { ...stored, ...patch, version: stored.version + 1 }
          return { ok: true, shift: { ...stored } }
        },
      }
      const od: OfferDeps = {
        provider,
        shifts: store,
        community: 'The Villas',
        phoneOf: (id) => ({ b: '(406) 555-0102', c: '(406) 555-0103' })[id] ?? null,
        nameOf: (id) => staff.find((e) => e.id === id)?.name ?? id,
        optedOut: new Set(),
        saveOffer: async (o) => {
          const saved = { ...o, id: `offer${offers.length + 1}` }
          offers.push(saved)
          return saved
        },
        patchOffer: async () => undefined,
        logMessage: async () => undefined,
        logChange: async () => undefined,
        now: () => new Date('2026-12-01T06:20:00Z'),
      }
      const ctx: CandidateContext = { shifts: [], differentials: DIFFS, availability: {}, timeOff: {}, hrEligibility: Object.fromEntries(staff.map((e) => [e.id, { eligible: true, reason: null }])), pickupsThisMonth: {} }
      const ranked = rankCandidates(staff.filter((e) => e.id !== 'a'), opened!, ctx)
      const plan = planOffers(ranked, opened!, at(DAY, '06:20'), { urgentHours: 4 })
      const made = await sendOffers(od, opened!, plan.recipients, plan.tier, { quiet: false, urgent: plan.urgent })
      return made.length
    }
    const report = await runAttendanceJobs(alerts.d)
    assert.equal(report.noShows.length, 1)
    assert.equal(report.noShows[0].openShiftId, 'open-new')
    assert.equal(report.noShows[0].offersSent, 2) // Ben and Cara; not the person who did not show up
    assert.equal(offers.length, 2)
    assert.ok(offers.every((o) => o.employeeId !== 'a'))
    assert.equal(provider.sent.filter((m) => m.template === 'offer').length, 2)
    assert.equal(stored!.status, 'offered')
  })

  await test('missed clock-out -> SMS reminder through the simulated provider, then the app prompt still shows it', async () => {
    const s = shift('a', DAY, '14:00', '22:00')
    const { d, provider } = deps({ input: input({ now: at(DAY, '23:15'), shifts: [s], punches: [punch('a', 'in', DAY, '14:00')] }) })
    const r = await runAttendanceJobs(d)
    assert.equal(r.reminders.length, 1)
    assert.equal(provider.name, 'simulation')
    assert.equal(provider.sent[0].template, 'missed_clock_out')
  })

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
}

void main()
