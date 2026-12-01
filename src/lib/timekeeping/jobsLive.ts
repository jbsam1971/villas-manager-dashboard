// Time & Attendance — the attendance checks wired to the sandbox: alerts are saved in the exception form, the open shift
// and offers use the Staffing Calendar's own flow, and texts go through the simulated provider (nothing real is sent).

import { rankCandidates } from '../scheduling/candidates.ts'
import type { CandidateContext } from '../scheduling/candidates.ts'
import { planOffers, sendOffers } from '../scheduling/offers.ts'
import { FakeProvider, isQuietHours } from '../scheduling/sms.ts'
import { fetchScheduleData } from '../scheduleData.ts'
import { startNoShowCoverage } from '../scheduleShiftOps.ts'
import { createRow, liveDeps, simulatedPhones } from '../scheduleWrite.ts'
import { text } from '../staff.ts'
import { fetchTimekeepingData, nowMinutes, readRows } from './data.ts'
import { FIELD, FORM, OPTION } from './forms.ts'
import { isoToUs } from './format.ts'
import { runAttendanceJobs } from './jobsRun.ts'
import type { JobReport } from './jobsRun.ts'
import { DEMO_SUPERVISOR } from './signatures.ts'


/** Keys of alerts already saved, so a second run never repeats one. */
async function savedKeys(): Promise<Set<string>> {
  const rows = await readRows(FORM.exception, FIELD.exception)
  return new Set(rows.map((r) => text(r.data, 'Exception Key')).filter((k): k is string => !!k))
}

/**
 * Runs both checks as of `asOf` (minutes; now by default). In production BlueStep runs this on a timer every few minutes;
 * here the Run now button calls it, with an optional "as of" time to try it out.
 */
export async function runLiveAttendanceJobs(asOf?: number): Promise<JobReport> {
  const [tk, already] = await Promise.all([fetchTimekeepingData(), savedKeys()])
  const data = tk.schedule
  const now = asOf ?? nowMinutes()
  const today = new Date(now * 60_000).toISOString().slice(0, 10)
  const provider = new FakeProvider()
  const phones = simulatedPhones(data.employees.map((e) => e.id))
  const nameOf = (id: string) => data.employees.find((e) => e.id === id)?.name ?? id
  const supervisor = data.employees.find((e) => e.name === DEMO_SUPERVISOR.name)
  const optedOut = new Set<string>()
  const base = liveDeps({ provider, community: data.communityName, phoneOf: (id) => phones[id] ?? null, nameOf, optedOut })
  const minuteOfDay = ((now % 1440) + 1440) % 1440

  return runAttendanceJobs({
    input: { now, shifts: data.shifts, punches: tk.effectivePunches, settings: tk.settings, already },
    community: data.communityName,
    employeeName: nameOf,
    phoneOf: (id) => phones[id] ?? null,
    optedOut: (phone) => optedOut.has(phone.replace(/\D/g, '')),
    supervisor: supervisor ? { id: supervisor.id, name: supervisor.name } : null,
    provider,
    quiet: isQuietHours(minuteOfDay, data.texting.quietStartMin, data.texting.quietEndMin),
    nowIso: new Date().toISOString(),
    logMessage: base.logMessage,
    saveAlert: async (a) => {
      const F = FIELD.exception
      await createRow(FORM.exception, {
        [F.employeeName]: a.employeeName,
        [F.employeeId]: a.employeeId,
        [F.key]: a.key,
        [F.date]: isoToUs(a.date),
        ...(a.shiftId ? { [F.shiftId]: a.shiftId } : {}),
        [F.type]: a.type === 'no_show' ? OPTION.exceptionType.no_show : OPTION.exceptionType.missed_out,
        [F.details]: a.details,
        [F.status]: OPTION.exceptionStatus.open,
      })
    },
    startCoverage: async (shift) => startNoShowCoverage(shift.id, { today, employeeName: nameOf(shift.employeeId ?? '') }),
    offerCoverage: async (openShiftId) => {
      const fresh = await fetchScheduleData()
      const open = fresh.shifts.find((s) => s.id === openShiftId)
      if (!open) return 0
      const ctx: CandidateContext = { shifts: fresh.shifts, differentials: fresh.differentials, availability: fresh.availability, timeOff: fresh.timeOff, hrEligibility: fresh.hrEligibility, pickupsThisMonth: fresh.pickupsThisMonth, settings: fresh.settings }
      const ranked = rankCandidates(fresh.employees, open, ctx)
      const plan = planOffers(ranked, open, now, { urgentHours: fresh.texting.urgentHours })
      const made = await sendOffers(base, open, plan.recipients, plan.tier, { quiet: isQuietHours(minuteOfDay, fresh.texting.quietStartMin, fresh.texting.quietEndMin), urgent: plan.urgent })
      return made.length
    },
  })
}
