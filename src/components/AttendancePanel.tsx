import { useState } from 'preact/hooks'
import type { TimekeepingData } from '../lib/timekeeping/data.ts'
import { nowMinutes } from '../lib/timekeeping/data.ts'
import { clockText, parseClockInput } from '../lib/timekeeping/display.ts'
import { minuteOfDate } from '../lib/timekeeping/engine.ts'
import { runLiveAttendanceJobs } from '../lib/timekeeping/jobsLive.ts'
import type { JobReport } from '../lib/timekeeping/jobsRun.ts'
import { onTheClock } from '../lib/timekeeping/punchrules.ts'

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

interface Props {
  data: TimekeepingData
  onDone: () => void
}

/** Who is on the clock right now, and the attendance checks (no-show after 15 minutes, missed clock-out after 60). */
export function AttendancePanel({ data, onDone }: Props) {
  const [asOf, setAsOf] = useState('')
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<JobReport | null>(null)
  const [error, setError] = useState<string | null>(null)

  const parsed = asOf.trim() ? parseClockInput(asOf) : null
  const now = parsed !== null ? minuteOfDate(localToday(), parsed) : nowMinutes()
  const on = onTheClock(data.effectivePunches, now, data.settings.maxShiftHours)
  const name = (id: string) => data.schedule.employees.find((e) => e.id === id)?.name ?? id

  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      setReport(await runLiveAttendanceJobs(parsed !== null ? now : undefined))
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <details class="staff-panel att-panel">
      <summary>
        Attendance: <b>{on.length}</b> on the clock now · no-show and missed clock-out checks
      </summary>
      <div class="att-body">
        <section>
          <h3>On the clock {parsed !== null ? `at ${clockText(now)}` : 'now'}</h3>
          {on.length === 0 ? (
            <p class="staff-muted">Nobody is clocked in.</p>
          ) : (
            <ul class="att-list">
              {on.map((p) => (
                <li key={p.employeeId}>
                  <b>{name(p.employeeId)}</b> since {clockText(p.since)}
                  {p.onBreak ? ' (on a break)' : ''}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h3>Attendance checks</h3>
          <p class="staff-muted">
            Two checks watch the clock. <b>No-show:</b> 15 minutes after a shift starts with nobody clocked in, the supervisor is alerted and an open shift with offers starts. <b>Missed clock-out:</b> 60 minutes after a shift ends with the person still clocked in, they get a text and a reminder in the app. In production they run by themselves every few minutes; here you can run them now. Texts are simulated: nothing real is sent.
          </p>
          <div class="att-run">
            <label>
              Pretend it is (optional)
              <input type="text" placeholder="real time" value={asOf} onInput={(e) => setAsOf((e.target as HTMLInputElement).value)} />
            </label>
            <button type="button" class="staff-button staff-button-primary" disabled={busy || (asOf.trim() !== '' && parsed === null)} onClick={() => void run()}>
              {busy ? 'Checking…' : 'Run attendance checks now'}
            </button>
          </div>
          {error && <p class="clock-bad">{error}</p>}
          {report && (
            <div class="att-report" role="status">
              {report.noShows.length === 0 && report.reminders.length === 0 && report.held === 0 && <p>Nothing needed attention.</p>}
              {report.noShows.map((n) => (
                <p key={n.name + n.shiftStart}>
                  <b>No-show:</b> {n.name} ({clockText(n.shiftStart)} shift, {n.minutesLate} minutes late). {n.openShiftId ? `Open shift started, ${n.offersSent} offer${n.offersSent === 1 ? '' : 's'} sent.` : 'The open shift could not be made.'} {n.supervisorTexted ? 'Supervisor texted.' : 'No supervisor number to text.'}
                </p>
              ))}
              {report.reminders.map((r) => (
                <p key={r.name + r.minutesOver}>
                  <b>Missed clock-out:</b> {r.name} ({r.minutesOver} minutes after the shift ended). {r.why}.
                </p>
              ))}
              {report.held > 0 && <p>{report.held} reminder{report.held === 1 ? ' is' : 's are'} waiting for quiet hours to end.</p>}
            </div>
          )}
        </section>
      </div>
    </details>
  )
}
