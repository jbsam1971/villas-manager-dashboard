import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { fetchEmployees, fetchCredentialSummary, formatDate, tenure } from '../lib/staff.ts'
import type { Employee, CredentialStatus } from '../lib/staff.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './staff.css'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string; code?: string }
  | { status: 'ready'; employees: Employee[] }

type CredSummary = Map<string, { worst: CredentialStatus; label: string }>

const STATUS_CHIP: Record<string, string> = {
  Active: 'staff-chip-ok',
  'On leave': 'staff-chip-warn',
  Suspended: 'staff-chip-high',
  Terminated: 'staff-chip',
  Unknown: 'staff-chip',
}

function credChip(status: CredentialStatus): string {
  if (status === 'expired' || status === 'expiring_7') return 'staff-chip-high'
  if (status === 'expiring_30' || status === 'expiring_60') return 'staff-chip-warn'
  return 'staff-chip-ok'
}

export function Employees({ view = 'active' }: { view?: 'active' | 'discharged' }) {
  const discharged = view === 'discharged'
  const title = discharged ? 'Discharged Staff' : 'Active Staff'
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [creds, setCreds] = useState<CredSummary | null>(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [positionFilter, setPositionFilter] = useState('')

  useEffect(() => {
    let cancelled = false
    fetchEmployees()
      .then((employees) => {
        if (!cancelled) setState({ status: 'ready', employees })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setState({
          status: 'error',
          message: err instanceof Error ? err.message : String(err),
          code: err instanceof GqlError ? err.code : undefined,
        })
      })
    // The credential chip is a nice-to-have: a failed read just leaves the column blank.
    if (!discharged) fetchCredentialSummary()
      .then((c) => {
        if (!cancelled) setCreds(c)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // Discharged = Staff Status Terminated (or the last day of employment has passed). Everyone else, including people on leave, suspended or with an incomplete record, is on the Active Staff list.
  const everyone = state.status === 'ready' ? state.employees : []
  const employees = everyone.filter((e) => (e.status === 'Terminated') === discharged)
  const positions = useMemo(() => [...new Set(employees.map((e) => e.position).filter((p): p is string => !!p))].sort(), [employees])
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return employees.filter((e) => {
      if (statusFilter && e.status !== statusFilter) return false
      if (positionFilter && e.position !== positionFilter) return false
      if (q && !`${e.fullName} ${e.position ?? ''} ${e.department ?? ''} ${e.payrollId ?? ''}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [employees, query, statusFilter, positionFilter, discharged])

  if (state.status === 'loading') {
    return (
      <div class="staff-page">
        <h1>{title}</h1>
        <p class="staff-muted">Loading staff…</p>
      </div>
    )
  }

  if (state.status === 'error') {
    return (
      <div class="staff-page">
        <h1>{title}</h1>
        {state.code === 'UNAUTHENTICATED' ? (
          <SignInPrompt />
        ) : (
          <p class="staff-error">
            Could not load employees: {state.message}. Staff records are only visible to people in the Human Resources group.
          </p>
        )}
      </div>
    )
  }

  return (
    <div class="staff-page">
      <div class="staff-panel-head">
        <h1>{title}</h1>
        <span class="staff-count">
          {visible.length} of {employees.length} shown
        </span>
      </div>

      <div class="staff-toolbar">
        <input type="search" placeholder="Search name, position, department or payroll ID" aria-label="Search employees" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
        {!discharged && (
          <select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter((e.target as HTMLSelectElement).value)}>
            <option value="">All active staff</option>
            <option value="Active">Active</option>
            <option value="On leave">On leave</option>
            <option value="Suspended">Suspended</option>
            <option value="Unknown">Incomplete record</option>
          </select>
        )}
        <select aria-label="Filter by position" value={positionFilter} onChange={(e) => setPositionFilter((e.target as HTMLSelectElement).value)}>
          <option value="">All positions</option>
          {positions.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>

      <section class="staff-panel" aria-label="Employee list">
        <div class="staff-rows-wrap">
          <div class="staff-table">
            <div class={`staff-row staff-row-head ${discharged ? 'staff-cols-gone' : 'staff-cols-list'}`}>
              <span>Employee</span>
              <span>Position</span>
              <span>Type</span>
              {discharged ? <span>Hired</span> : <span>Status</span>}
              {discharged ? <span>Last day</span> : <span>Hired</span>}
              {discharged ? <span>Reason</span> : <span>Credentials</span>}
            </div>
            {visible.length === 0 && <p class="staff-muted">{discharged && employees.length === 0 ? "Nobody has been discharged yet. When a person's Staff Status is set to Terminated, or their last day of employment passes, their record moves here." : 'No staff match.'}</p>}
            {visible.map((e) => {
              const c = creds?.get(e.recordId)
              return (
                <Link key={e.recordId} class={`staff-row ${discharged ? 'staff-cols-gone' : 'staff-cols-list'}`} href={`/staff/${encodeURIComponent(e.recordId)}`}>
                  <span class="staff-person">
                    <span class="staff-avatar" aria-hidden="true">
                      {e.initials}
                    </span>
                    <span>
                      <span class="staff-name">{e.fullName}</span>
                      <br />
                      <span class="staff-sub">{e.department ?? '—'}</span>
                    </span>
                  </span>
                  <span>{e.position ?? '—'}</span>
                  <span>{e.employmentType ?? '—'}</span>
                  {discharged ? (
                    <>
                      <span>{formatDate(e.hireDate)}</span>
                      <span>{formatDate(e.lastDay)}</span>
                      <span>{e.terminationReason ?? '—'}</span>
                    </>
                  ) : (
                    <>
                      <span>
                        <span class={`staff-chip ${STATUS_CHIP[e.status]}`}>{e.status === 'Unknown' ? 'Incomplete' : e.status}</span>
                      </span>
                      <span>
                        {formatDate(e.hireDate)}
                        <br />
                        <span class="staff-sub">{tenure(e.hireDate) ?? ''}</span>
                      </span>
                      <span>{c ? <span class={`staff-chip ${credChip(c.worst)}`}>{c.label}</span> : <span class="staff-sub">—</span>}</span>
                    </>
                  )}
                </Link>
              )
            })}
          </div>
        </div>
        <p class="staff-note">{discharged ? "Discharged staff keep their full record (pay history, credentials, timecards, documents). They no longer appear on the schedule, the time clock or eMAR." : 'One record per employee. The staff schedule, time clock and eMAR all read from this list.'}</p>
      </section>
    </div>
  )
}
