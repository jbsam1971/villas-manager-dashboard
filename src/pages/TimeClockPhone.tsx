import { useEffect, useState } from 'preact/hooks'
import { fetchEmployees, fetchEmployeeDetail, formatDate } from '../lib/staff.ts'
import type { Employee, EmployeeDetail } from '../lib/staff.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './staff.css'

/**
 * Staff phone · time clock (design: "Staff phone · time clock"). Reads the same
 * employee record as the Employees screens. Punching in and out is built with
 * Timecards, so the clock buttons stay disabled here and say so.
 */
export function TimeClockPhone() {
  const [employees, setEmployees] = useState<Employee[] | null>(null)
  const [selected, setSelected] = useState('')
  const [detail, setDetail] = useState<EmployeeDetail | null>(null)
  const [error, setError] = useState<{ message: string; code?: string } | null>(null)
  const [now, setNow] = useState(new Date())

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    let cancelled = false
    fetchEmployees()
      .then((list) => {
        if (cancelled) return
        const active = list.filter((e) => e.status === 'Active')
        setEmployees(active)
        if (active.length > 0) setSelected((s) => s || active[0].recordId)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError({ message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!selected) return
    let cancelled = false
    setDetail(null)
    fetchEmployeeDetail(selected)
      .then((d) => {
        if (!cancelled) setDetail(d)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError({ message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })
      })
    return () => {
      cancelled = true
    }
  }, [selected])

  if (error) {
    return (
      <div class="clock-phone">
        <div class="clock-body">{error.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load the time clock: {error.message}</p>}</div>
      </div>
    )
  }

  const hour = now.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const e = detail?.employee
  const shift = detail?.shiftsToday.ok ? detail.shiftsToday.data[0] : undefined
  const recent = detail?.timecards.ok ? detail.timecards.data : []
  const twoWeeksAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 14)
  const periodHours = recent.filter((t) => t.date && t.date >= twoWeeksAgo).reduce((s, t) => s + (t.hours ?? 0), 0)
  const missed = recent.find((t) => t.missedClockOut)
  const credAlert = detail?.attention.find((a) => a.tone === 'high' && /expire|not on file/i.test(a.title))

  return (
    <div class="clock-phone">
      <div class="clock-head">
        <span class="staff-lbl">Time clock</span>
        <h1>
          {greeting}
          {e ? `, ${e.preferredName ?? e.firstName ?? e.fullName}` : ''}
        </h1>
        <span style="font-size: 14px; color: #c6d4e6">
          {shift ? `Today: ${shift.shift ?? 'Scheduled'}${shift.start ? ` ${shift.start}` : ''}${shift.end ? ` – ${shift.end}` : ''}` : 'No shift scheduled today'}
          {e?.position ? ` · ${e.position}` : ''}
        </span>
        {employees && employees.length > 0 && (
          <select aria-label="Viewing as" value={selected} onChange={(ev) => setSelected((ev.target as HTMLSelectElement).value)}>
            {employees.map((x) => (
              <option key={x.recordId} value={x.recordId}>
                Viewing as {x.fullName}
              </option>
            ))}
          </select>
        )}
      </div>

      <div class="clock-body">
        <section class="staff-panel" style="display: flex; flex-direction: column; gap: 12px">
          <div class="clock-time" aria-live="off">
            {now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
          </div>
          <div class="clock-actions">
            <button type="button" class="staff-button staff-button-primary" disabled>
              Clock in
            </button>
            <button type="button" class="staff-button" disabled>
              Start break
            </button>
            <button type="button" class="staff-button" disabled>
              Fix a punch
            </button>
          </div>
          <p class="staff-note" style="margin: 0">Punching in and out arrives with Timecards. Until then this screen shows the employee's record.</p>
        </section>

        {missed && (
          <section class="clock-alert">
            <b>Missed clock-out {formatDate(missed.date)}</b>
            <span>Tell us when you left so your timecard can be approved. Your supervisor will confirm it.</span>
          </section>
        )}

        <section class="staff-panel" style="display: flex; flex-direction: column; gap: 8px">
          <b>Recent pay period</b>
          <span class="clock-line">
            <span>Hours worked (last 14 days)</span>
            <b>{detail ? `${periodHours.toFixed(2)} h` : '…'}</b>
          </span>
          {credAlert && (
            <span class="clock-line" style="color: var(--db-status-error-ink); font-weight: 600">
              <span>{credAlert.title}</span>
            </span>
          )}
        </section>
      </div>
    </div>
  )
}
