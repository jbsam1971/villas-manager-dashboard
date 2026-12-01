// Time & Attendance — acting on the attendance checks. Everything that touches the outside world (saving an alert row,
// texting, creating the open shift, sending the offers) is handed in, so the same orchestration runs against the platform
// (jobsLive.ts), a test, or the "Run now" button's simulation. Pure apart from what it is given.

import type { MessageEntry } from '../scheduling/offers.ts'
import type { SmsProvider } from '../scheduling/sms.ts'
import type { Shift } from '../scheduling/types.ts'
import { dateOfMinute } from './engine.ts'
import { missedClockOutText, noShowAlertText, planMissedClockOuts, planNoShows } from './jobs.ts'
import type { JobInput } from './jobs.ts'

export interface AlertRecord {
  key: string
  type: 'no_show' | 'missed_out'
  employeeId: string
  employeeName: string
  /** yyyy-mm-dd */
  date: string
  shiftId: string | null
  details: string
}

export interface JobDeps {
  input: JobInput
  community: string
  employeeName(id: string): string
  phoneOf(id: string): string | null
  /** True when this phone said STOP. */
  optedOut(phone: string): boolean
  /** The person who hears about no-shows. */
  supervisor: { id: string; name: string } | null
  provider: SmsProvider
  /** Quiet hours right now: staff texts wait for the next run. */
  quiet: boolean
  saveAlert(a: AlertRecord): Promise<void>
  /** Creates the open shift that covers a no-show. Returns its id, or null when it could not be made. */
  startCoverage(shift: Shift): Promise<string | null>
  /** Sends the open-shift offers for it. Returns how many went out. */
  offerCoverage(openShiftId: string): Promise<number>
  logMessage(m: MessageEntry): Promise<void>
  nowIso: string
}

export interface JobReport {
  noShows: Array<{ name: string; shiftStart: number; minutesLate: number; openShiftId: string | null; offersSent: number; supervisorTexted: boolean }>
  reminders: Array<{ name: string; minutesOver: number; texted: boolean; why: string }>
  /** Reminders held back because it is quiet hours: they go out on the first run after. */
  held: number
}

async function text(deps: JobDeps, to: string, body: string, template: 'no_show_alert' | 'missed_clock_out', employeeId: string, name: string, shiftId: string | null): Promise<boolean> {
  const result = await deps.provider.send({ to, text: body, template, employeeId, shiftId })
  await deps.logMessage({ direction: 'out', phone: to, employeeId, employeeName: name, template, text: body, providerMessageId: result.providerMessageId, status: result.ok ? 'sent' : 'failed', at: deps.nowIso })
  return result.ok
}

export async function runAttendanceJobs(deps: JobDeps): Promise<JobReport> {
  const report: JobReport = { noShows: [], reminders: [], held: 0 }

  // ---- no-shows: alert first (so a second run cannot repeat it), then start covering the shift and tell the supervisor
  for (const a of planNoShows(deps.input)) {
    const name = deps.employeeName(a.employeeId)
    await deps.saveAlert({ key: a.key, type: 'no_show', employeeId: a.employeeId, employeeName: name, date: a.shift.date, shiftId: a.shift.id, details: `No clock-in ${a.minutesLate} minutes after the shift started` })
    const openShiftId = await deps.startCoverage(a.shift)
    const offersSent = openShiftId ? await deps.offerCoverage(openShiftId) : 0
    let told = false
    const to = deps.supervisor ? deps.phoneOf(deps.supervisor.id) : null
    if (deps.supervisor && to && !deps.optedOut(to)) told = await text(deps, to, noShowAlertText(name, a), 'no_show_alert', deps.supervisor.id, deps.supervisor.name, a.shift.id)
    report.noShows.push({ name, shiftStart: a.shift.startMin, minutesLate: a.minutesLate, openShiftId, offersSent, supervisorTexted: told })
  }

  // ---- missed clock-outs: one reminder per clock-in, never during quiet hours
  for (const m of planMissedClockOuts(deps.input)) {
    const name = deps.employeeName(m.employeeId)
    if (deps.quiet) {
      report.held++
      continue
    }
    const to = deps.phoneOf(m.employeeId)
    let texted = false
    let why = 'Reminder sent'
    if (!to) why = 'No mobile number on file; the app shows the reminder'
    else if (deps.optedOut(to)) why = 'Replied STOP; the app shows the reminder'
    else {
      texted = await text(deps, to, missedClockOutText(deps.community, m), 'missed_clock_out', m.employeeId, name, m.shift?.id ?? null)
      if (!texted) why = 'The text could not be sent; the app shows the reminder'
    }
    await deps.saveAlert({ key: m.key, type: 'missed_out', employeeId: m.employeeId, employeeName: name, date: dateOfMinute(m.inAt), shiftId: m.shift?.id ?? null, details: `Still clocked in ${m.minutesOver} minutes after the shift ended. ${why}.` })
    report.reminders.push({ name, minutesOver: m.minutesOver, texted, why })
  }
  return report
}
