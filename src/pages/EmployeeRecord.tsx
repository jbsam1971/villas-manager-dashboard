import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { Link } from 'preact-router'
import { EntryPanel } from '../components/EntryPanel.tsx'
import { sourceByKey } from '../lib/entries/sources.ts'
import { fetchEmployeeDetail, formatDate, tenure, CREDENTIAL_STATUS_LABEL } from '../lib/staff.ts'
import type { EmployeeDetail, Section, CredentialStatus } from '../lib/staff.ts'
import { formatMoney } from '../lib/formData.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { TimecardGrid } from '../components/TimecardGrid.tsx'
import { DocumentsTab, OnboardingTab, PhoneEditor } from '../components/StaffOnboarding.tsx'
import { StaffDischarge } from '../components/StaffDischarge.tsx'
import { onboardingAttention, summarizeOnboarding } from '../lib/onboarding.ts'
import type { EmployeeDocument, OnboardingTask } from '../lib/onboarding.ts'
import { fetchDocuments, fetchOnboarding } from '../lib/staffOnboardingData.ts'
import { ledgerBalance, parseLog } from '../lib/timekeeping/approvals.ts'
import { computePeriod, fetchTimekeepingData, nowMinutes } from '../lib/timekeeping/data.ts'
import type { PeriodCards, TimekeepingData } from '../lib/timekeeping/data.ts'
import { dateOfMinute } from '../lib/timekeeping/engine.ts'
import './staff.css'
import './timecards.css'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string; code?: string }
  | { status: 'missing' }
  | { status: 'ready'; detail: EmployeeDetail }

type TabId = 'overview' | 'pay' | 'creds' | 'time' | 'off' | 'onboarding' | 'performance' | 'documents'

/** The lists of past entries shown under each tab. */
const TAB_ENTRIES: Partial<Record<TabId, string[]>> = {
  pay: ['pay-history', 'job-history'],
  creds: ['certifications'],
  time: ['timecards'],
  off: ['time-off'],
  onboarding: ['onboarding'],
  performance: ['reviews'],
  documents: ['documents'],
}

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'pay', label: 'Job & pay' },
  { id: 'creds', label: 'Credentials & training' },
  { id: 'time', label: 'Time & attendance' },
  { id: 'off', label: 'Time off' },
  { id: 'onboarding', label: 'Onboarding' },
  { id: 'performance', label: 'Performance' },
  { id: 'documents', label: 'Documents' },
]

const STATUS_CHIP: Record<string, string> = {
  Active: 'staff-chip-ok',
  'On leave': 'staff-chip-warn',
  Suspended: 'staff-chip-high',
  Terminated: 'staff-chip',
  Unknown: 'staff-chip',
}

function credTone(status: CredentialStatus): string {
  if (status === 'expired' || status === 'expiring_7' || status === 'expiring_30') return 'staff-chip-high'
  if (status === 'expiring_60') return 'staff-chip-warn'
  if (status === 'missing') return 'staff-chip-high'
  return 'staff-chip-ok'
}

/** "11/16/2026 5:52AM" -> "5:52AM"; a bare time passes through. */
function timeOnly(s: string | null): string {
  if (!s) return '—'
  return s.replace(/^\d{1,2}\/\d{1,2}\/\d{4}\s*/, '') || '—'
}

function Dash({ value }: { value: string | number | null | undefined }) {
  return <>{value === null || value === undefined || value === '' ? '—' : value}</>
}

/** Shows a section's content, or a plain note when the signed-in user can't read that form. */
function Gate<T>({ section, children }: { section: Section<T>; children: (data: T) => ComponentChildren }) {
  if (!section.ok) {
    return <p class="staff-muted">This section could not be loaded ({section.message}). It may need the Human Resources permission.</p>
  }
  return <>{children(section.data)}</>
}

function Panel({ title, aside, children }: { title: string; aside?: ComponentChildren; children: ComponentChildren }) {
  return (
    <section class="staff-panel">
      <div class="staff-panel-head">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

function Empty({ children }: { children: ComponentChildren }) {
  return <p class="staff-muted">{children}</p>
}

function OverviewTab({ d, go, onChanged }: { d: EmployeeDetail; go: (t: TabId) => void; onChanged: () => void }) {
  const e = d.employee
  // Onboarding and documents are read on the side: if they cannot be read (no HR permission) the overview simply leaves them out.
  const [hr, setHr] = useState<{ tasks: OnboardingTask[]; docs: EmployeeDocument[] } | null>(null)
  useEffect(() => {
    let cancelled = false
    Promise.all([fetchOnboarding(e.recordId), fetchDocuments(e.recordId)])
      .then(([tasks, docs]) => !cancelled && setHr({ tasks, docs }))
      .catch(() => !cancelled && setHr(null))
    return () => {
      cancelled = true
    }
  }, [e.recordId])
  const todayIso = (() => {
    const t = new Date()
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
  })()
  const credCount = d.credentials.ok ? d.credentials.data.held.length : null
  const credOk = d.credentials.ok ? d.credentials.data.held.filter((c) => c.status === 'current').length : null
  const hours = d.timecards.ok ? d.timecards.data.reduce((sum, t) => sum + (t.hours ?? 0), 0) : null
  const missed = d.timecards.ok ? d.timecards.data.filter((t) => t.missedClockOut).length : 0
  const pending = d.timeOff.ok ? d.timeOff.data.filter((t) => /pending/i.test(t.status ?? '')).length : 0
  const lastCheck = d.exclusions.ok ? d.exclusions.data[0] : undefined

  const cards: Array<{ k: string; v: string; sub: string; tone: string; tab: TabId }> = [
    { k: 'Recent timecards', v: hours === null ? '—' : `${hours.toFixed(2)} h`, sub: missed ? `${missed} missed punch${missed === 1 ? '' : 'es'} to fix` : 'No missed punches', tone: missed ? 'staff-chip-high' : 'staff-chip-ok', tab: 'time' },
    { k: 'Credentials', v: credCount === null ? '—' : `${credOk} of ${credCount} current`, sub: d.attention.some((a) => a.tone === 'high' && /expire|not on file/i.test(a.title)) ? 'Needs attention' : 'In good standing', tone: d.attention.some((a) => a.tone === 'high' && /expire|not on file/i.test(a.title)) ? 'staff-chip-high' : 'staff-chip-ok', tab: 'creds' },
    { k: 'Time off', v: `${pending} waiting`, sub: pending ? 'Request needs approval' : 'Nothing pending', tone: pending ? 'staff-chip-warn' : 'staff-chip-ok', tab: 'off' },
    { k: 'Exclusion list check', v: lastCheck?.run ? formatDate(lastCheck.run) : 'None on file', sub: lastCheck?.result ?? 'Run the monthly check', tone: /clear/i.test(lastCheck?.result ?? '') ? 'staff-chip-ok' : 'staff-chip-warn', tab: 'creds' },
  ]
  if (hr && hr.tasks.length > 0) {
    const s = summarizeOnboarding(hr.tasks, todayIso)
    cards.push({ k: 'Onboarding', v: `${s.finished} of ${s.total} done`, sub: s.overdue ? `${s.overdue} overdue` : s.complete ? 'Complete' : 'On track', tone: s.overdue ? 'staff-chip-high' : 'staff-chip-ok', tab: 'onboarding' })
  }
  const attention = [...d.attention, ...(hr ? onboardingAttention(hr.tasks, hr.docs, todayIso) : [])]

  return (
    <div class="staff-grid" style="flex-direction: column; align-items: stretch">
      <div class="staff-cards">
        {cards.map((c) => (
          <button key={c.k} type="button" class="staff-card" style="text-align: left; cursor: pointer; font: inherit" onClick={() => go(c.tab)}>
            <span class="staff-sub">{c.k}</span>
            <span class="staff-card-value">{c.v}</span>
            <span class={`staff-chip ${c.tone}`} style="align-self: flex-start">
              {c.sub}
            </span>
          </button>
        ))}
      </div>
      <div class="staff-grid">
        <Panel title="Needs attention">
          {attention.length === 0 ? (
            <Empty>Nothing needs attention.</Empty>
          ) : (
            <div style="display: flex; flex-direction: column; gap: 8px">
              {attention.map((a, i) => (
                <div key={i} class={`staff-attn staff-attn-${a.tone}`}>
                  <b>{a.title}</b>
                  <span>{a.text}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel title="Contact">
          <dl class="staff-kv">
            <dt>Email</dt>
            <dd><Dash value={e.email} /></dd>
            <dt>Mobile phone</dt>
            <dd><PhoneEditor key={e.mobilePhone ?? ''} employee={e} onSaved={onChanged} /></dd>
            <dt>Emergency contact</dt>
            <dd>{e.emergencyName ? `${e.emergencyName}${e.emergencyRelationship ? ` · ${e.emergencyRelationship}` : ''}${e.emergencyPhone ? ` · ${e.emergencyPhone}` : ''}` : '—'}</dd>
            <dt>Text messages</dt>
            <dd>{e.textsOk ? `On${e.consentSource ? ` · ${e.consentSource}` : ''}${e.consentDate ? ` · ${formatDate(e.consentDate)}` : ''}` : 'Off'}</dd>
            <dt>Languages</dt>
            <dd><Dash value={e.languages} /></dd>
            <dt>Home community</dt>
            <dd>{e.homeCommunity ?? '—'}{e.canFloat ? ' · can float to sister sites' : ''}</dd>
            <dt>Availability</dt>
            <dd>
              <Gate section={d.availability}>
                {(rows) => (rows.length === 0 ? '—' : rows.map((r) => `${r.day ?? '?'}${r.shifts ? ` (${r.shifts})` : ''}`).join(' · '))}
              </Gate>
            </dd>
          </dl>
        </Panel>
      </div>
    </div>
  )
}

function PayTab({ d }: { d: EmployeeDetail }) {
  const e = d.employee
  const p = d.payPosition
  const steps = d.scale.ok ? d.scale.data.filter((s) => (s.position ?? '').toLowerCase() === (e.position ?? '').toLowerCase()) : []
  return (
    <div class="staff-grid">
      <Panel title="Current job">
        <dl class="staff-kv">
          <dt>Position</dt>
          <dd><Dash value={e.position} /></dd>
          <dt>Department</dt>
          <dd><Dash value={e.department} /></dd>
          <dt>Status</dt>
          <dd>{[e.employmentType, e.weeklyHours ? `${e.weeklyHours} h per week` : null].filter(Boolean).join(' · ') || '—'}</dd>
          <dt>Pay type</dt>
          <dd>{e.flsa ? `Hourly · ${e.flsa.toLowerCase()}${/non/i.test(e.flsa) ? ' (overtime eligible)' : ''}` : '—'}</dd>
          <dt>Base rate</dt>
          <dd>{p.currentRate !== null ? `${formatMoney(p.currentRate)} / h` : '—'}</dd>
          <dt>Pay scale</dt>
          <dd>
            {p.currentStep !== null ? `${e.position ?? 'Position'} step ${p.currentStep}${steps.length ? ` of ${steps.length}` : ''}` : '—'}
            {p.nextStep ? ` · next step ${p.nextStep.date ? formatDate(p.nextStep.date) : ''}${p.nextStep.rate !== null ? ` (${formatMoney(p.nextStep.rate)})` : ''}` : ''}
          </dd>
          <dt>Differentials</dt>
          <dd>
            {p.differentials.length === 0
              ? '—'
              : p.differentials
                  .map((x) => `${x.type ?? 'Other'} ${x.amount !== null ? `+${formatMoney(x.amount)}` : x.multiplier !== null ? `${x.multiplier}×` : ''}`.trim())
                  .join(' · ')}
          </dd>
          <dt>Payroll ID</dt>
          <dd><Dash value={e.payrollId} /></dd>
          <dt>Reports to</dt>
          <dd><Dash value={e.supervisor} /></dd>
        </dl>
      </Panel>
      <Panel title={`Pay scale · ${e.position ?? 'position'}`}>
        <Gate section={d.scale}>
          {() =>
            steps.length === 0 ? (
              <Empty>No pay scale is set up for this position yet. Add it under Setup: Pay Scale.</Empty>
            ) : (
              <div class="staff-table">
                <div class="staff-row staff-row-head staff-cols-3">
                  <span>Step</span>
                  <span>Years</span>
                  <span>Rate</span>
                </div>
                {steps.map((s) => (
                  <div key={s.step} class="staff-row staff-cols-3" style={s.step === p.currentStep ? 'background: var(--blu-050); font-weight: 600' : ''}>
                    <span>
                      Step {s.step}
                      {s.step === p.currentStep ? ' · current' : ''}
                    </span>
                    <span>{s.yearsTo !== null ? `${s.yearsFrom ?? 0}–${s.yearsTo}` : `${s.yearsFrom ?? 0}+`} years</span>
                    <span>{s.rate !== null ? formatMoney(s.rate) : '—'}</span>
                  </div>
                ))}
              </div>
            )
          }
        </Gate>
      </Panel>
      <Panel title="Pay history" aside={<span class="staff-count">The current rate is the latest effective date</span>}>
        <Gate section={d.pay}>
          {(rows) =>
            rows.length === 0 ? (
              <Empty>No pay changes recorded.</Empty>
            ) : (
              <div class="staff-rows-wrap">
                <div class="staff-table">
                  <div class="staff-row staff-row-head staff-cols-pay">
                    <span>Effective</span>
                    <span>Rate</span>
                    <span>Step</span>
                    <span>Reason</span>
                    <span>Approved by</span>
                  </div>
                  {rows.map((r, i) => (
                    <div key={i} class="staff-row staff-cols-pay">
                      <span>{formatDate(r.effective)}</span>
                      <b>{r.rate !== null ? formatMoney(r.rate) : '—'}</b>
                      <span><Dash value={r.step} /></span>
                      <span><Dash value={r.reason} /></span>
                      <span><Dash value={r.approvedBy} /></span>
                    </div>
                  ))}
                </div>
              </div>
            )
          }
        </Gate>
      </Panel>
      <Panel title="Job history">
        <Gate section={d.jobs}>
          {(rows) =>
            rows.length === 0 ? (
              <Empty>No job changes recorded.</Empty>
            ) : (
              <div class="staff-rows-wrap">
                <div class="staff-table">
                  <div class="staff-row staff-row-head staff-cols-job">
                    <span>Effective</span>
                    <span>Position</span>
                    <span>Department</span>
                    <span>Type</span>
                    <span>Reason</span>
                  </div>
                  {rows.map((r, i) => (
                    <div key={i} class="staff-row staff-cols-job">
                      <span>{formatDate(r.effective)}</span>
                      <b>{r.position ?? '—'}</b>
                      <span><Dash value={r.department} /></span>
                      <span><Dash value={r.employmentType} /></span>
                      <span><Dash value={r.reason} /></span>
                    </div>
                  ))}
                </div>
              </div>
            )
          }
        </Gate>
        <p class="staff-note">Pay and job changes are made in the platform for now. Signed changes from this screen come later.</p>
      </Panel>
    </div>
  )
}

function CredsTab({ d }: { d: EmployeeDetail }) {
  return (
    <div class="staff-grid" style="flex-direction: column; align-items: stretch">
      <Panel title="Licenses, certifications and training" aside={<span class="staff-count">An expired item blocks the shifts and eMAR tasks that need it</span>}>
        <Gate section={d.credentials}>
          {({ held, missing }) =>
            held.length === 0 && missing.length === 0 ? (
              <Empty>No credentials on file.</Empty>
            ) : (
              <div class="staff-rows-wrap">
                <div class="staff-table">
                  <div class="staff-row staff-row-head staff-cols-cred">
                    <span>Item</span>
                    <span>Expires</span>
                    <span>Status</span>
                    <span>Verified</span>
                  </div>
                  {missing.map((m) => (
                    <div key={`m-${m.name}`} class="staff-row staff-cols-cred staff-row-flag">
                      <b>{m.name}</b>
                      <span>—</span>
                      <span class="staff-chip staff-chip-high">{CREDENTIAL_STATUS_LABEL.missing}</span>
                      <span class="staff-sub">Required for {d.employee.position ?? 'this position'}</span>
                    </div>
                  ))}
                  {held.map((c, i) => (
                    <div key={i} class="staff-row staff-cols-cred">
                      <b>{c.name}</b>
                      <span>{formatDate(c.expires)}</span>
                      <span class={`staff-chip ${credTone(c.status)}`}>{CREDENTIAL_STATUS_LABEL[c.status]}</span>
                      <span class="staff-sub">{c.verified ?? 'Not verified'}</span>
                    </div>
                  ))}
                </div>
              </div>
            )
          }
        </Gate>
      </Panel>
      <Panel title="Exclusion list checks" aside={<span class="staff-count">Due every month</span>}>
        <Gate section={d.exclusions}>
          {(rows) =>
            rows.length === 0 ? (
              <Empty>No exclusion list check has been recorded.</Empty>
            ) : (
              <div class="staff-rows-wrap">
                <div class="staff-table">
                  <div class="staff-row staff-row-head staff-cols-excl">
                    <span>Date run</span>
                    <span>Lists checked</span>
                    <span>Result</span>
                    <span>Notes</span>
                  </div>
                  {rows.map((r, i) => (
                    <div key={i} class="staff-row staff-cols-excl">
                      <span>{formatDate(r.run)}</span>
                      <span><Dash value={r.sources} /></span>
                      <span class={`staff-chip ${/clear/i.test(r.result ?? '') ? 'staff-chip-ok' : 'staff-chip-high'}`}>{r.result ?? '—'}</span>
                      <span class="staff-sub"><Dash value={r.notes} /></span>
                    </div>
                  ))}
                </div>
              </div>
            )
          }
        </Gate>
      </Panel>
    </div>
  )
}

function TimeTab({ d }: { d: EmployeeDetail }) {
  return (
    <Panel title="Timecard" aside={<span class="staff-count">Most recent 31 days. Punches never change; fixes become adjustments.</span>}>
      <Gate section={d.timecards}>
        {(rows) =>
          rows.length === 0 ? (
            <Empty>No timecard entries yet.</Empty>
          ) : (
            <>
              <p class="staff-sub">
                Hours worked: <b>{rows.reduce((s, t) => s + (t.hours ?? 0), 0).toFixed(2)} h</b> across {rows.length} entries
              </p>
              <div class="staff-rows-wrap">
                <div class="staff-table">
                  <div class="staff-row staff-row-head staff-cols-time">
                    <span>Date</span>
                    <span>Scheduled</span>
                    <span>In</span>
                    <span>Out</span>
                    <span>Hours</span>
                    <span>Exception</span>
                  </div>
                  {rows.map((t, i) => (
                    <div key={i} class={`staff-row staff-cols-time${t.missedClockOut ? ' staff-row-flag' : ''}`}>
                      <b>{formatDate(t.date)}</b>
                      <span class="staff-sub"><Dash value={t.scheduled} /></span>
                      <span>{timeOnly(t.clockIn)}</span>
                      <span style={t.missedClockOut ? 'color: var(--db-status-error-ink); font-weight: 700' : ''}>{t.missedClockOut ? '—' : timeOnly(t.clockOut)}</span>
                      <b>{t.hours !== null ? t.hours.toFixed(2) : '—'}</b>
                      <span>{t.missedClockOut ? <span class="staff-chip staff-chip-high">Missed clock-out</span> : t.differential ? <span class="staff-chip staff-chip-info">Differential {t.differential}</span> : ''}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )
        }
      </Gate>
    </Panel>
  )
}

/** Time & attendance: this person's timecard for the latest pay period with punches, the same card the Timecards screen shows. */
function TimeAttendanceTab({ d }: { d: EmployeeDetail }) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'none' } | { status: 'ready'; data: TimekeepingData; start: string; end: string; periodId: string; cards: PeriodCards }>({ status: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchTimekeepingData()
      .then((data) => {
        if (cancelled) return
        const today = new Date()
        const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
        const has = (a: string, b: string) => data.punches.some((p) => p.employeeId === d.employee.staffRecordId && dateOfMinute(p.at) >= a && dateOfMinute(p.at) <= b)
        const period = [...data.periods].reverse().find((p) => has(p.start, p.end))
        if (!period) return setState({ status: 'none' })
        const cards = computePeriod(data, period.start, period.end, period.end >= iso ? nowMinutes() : undefined)
        setState({ status: 'ready', data, start: period.start, end: period.end, periodId: period.id, cards })
      })
      .catch(() => !cancelled && setState({ status: 'none' }))
    return () => {
      cancelled = true
    }
  }, [d.employee.staffRecordId, reloadKey])

  if (state.status === 'loading') return <p class="staff-muted">Loading time and attendance…</p>
  if (state.status === 'none') return <TimeTab d={d} />
  const card = state.cards.cards.find((c) => c.employeeId === d.employee.staffRecordId)
  const emp = state.cards.employees.find((e) => e.id === d.employee.staffRecordId)
  if (!card || !emp) return <TimeTab d={d} />
  const saved = state.data.savedTimecards.find((t) => t.periodId === state.periodId && t.employeeId === emp.id)
  const ledger = state.data.balances.filter((b) => b.employeeId === emp.id).map((b) => ({ employeeId: b.employeeId, type: b.type, entry: b.entry, hours: b.hours, periodId: b.periodId }))
  const recent = state.data.balances.filter((b) => b.employeeId === emp.id).slice(-6).reverse()
  const stage = !saved || saved.status === 'open' ? 'Not signed yet' : saved.status === 'employee_confirmed' ? 'Confirmed by the employee, waiting for a supervisor' : saved.status === 'supervisor_approved' ? 'Approved by a supervisor, waiting for the director' : saved.status === 'director_approved' ? 'Approved: signed off by the director' : 'Sent to payroll'
  return (
    <>
      <Panel title={`Time & attendance: pay period ${state.start.slice(5).replace('-', '/')} to ${state.end.slice(5).replace('-', '/')}`} aside={<span class="staff-count">Same card as the Timecards screen. Punches never change; fixes become adjustments.</span>}>
        <p class="staff-note" style="margin: 0 0 8px">
          Approval: <b>{stage}</b>
        </p>
        <TimecardGrid data={state.data} card={card} employee={emp} periodStart={state.start} periodEnd={state.end} periodId={state.periodId} editable={false} extraLog={parseLog(saved?.changeLog)} onChanged={() => setReloadKey((n) => n + 1)} />
      </Panel>
      <Panel title="Sick and PTO balances">
        <span class="clock-line">
          <span>PTO balance</span>
          <b>{ledgerBalance(ledger, emp.id, 'pto').toFixed(2)} h</b>
        </span>
        <span class="clock-line">
          <span>Sick time balance</span>
          <b>{ledgerBalance(ledger, emp.id, 'sick').toFixed(2)} h</b>
        </span>
        {recent.length > 0 && (
          <ul class="staff-note" style="margin: 8px 0 0; padding-left: 18px">
            {recent.map((b) => (
              <li key={b.id}>
                {b.date ? `${b.date.slice(5).replace('-', '/')} ` : ''}
                {b.type === 'pto' ? 'PTO' : 'Sick'} {b.entry}: {b.hours > 0 ? '+' : ''}
                {b.hours} h
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  )
}

function TimeOffTab({ d }: { d: EmployeeDetail }) {
  return (
    <Panel title="Time off requests">
      <Gate section={d.timeOff}>
        {(rows) =>
          rows.length === 0 ? (
            <Empty>No time off requests.</Empty>
          ) : (
            <div class="staff-rows-wrap">
              <div class="staff-table">
                <div class="staff-row staff-row-head staff-cols-off">
                  <span>Dates</span>
                  <span>Days</span>
                  <span>Status</span>
                  <span>Reason and note</span>
                </div>
                {rows.map((t, i) => (
                  <div key={i} class="staff-row staff-cols-off">
                    <b>{t.from && t.to && t.from.getTime() !== t.to.getTime() ? `${formatDate(t.from)} – ${formatDate(t.to)}` : formatDate(t.from)}</b>
                    <span><Dash value={t.days} /></span>
                    <span class={`staff-chip ${/approved/i.test(t.status ?? '') ? 'staff-chip-ok' : /denied/i.test(t.status ?? '') ? 'staff-chip-high' : 'staff-chip-warn'}`}>{t.status ?? 'Pending'}</span>
                    <span>{[t.reason, t.managerNote].filter(Boolean).join(' · ') || '—'}</span>
                  </div>
                ))}
              </div>
            </div>
          )
        }
      </Gate>
    </Panel>
  )
}

function PerformanceTab({ d }: { d: EmployeeDetail }) {
  return (
    <Panel title="Reviews and goals" aside={<span class="staff-count">HR and director only</span>}>
      <Gate section={d.performance}>
        {(rows) =>
          rows.length === 0 ? (
            <Empty>No reviews recorded.</Empty>
          ) : (
            <div style="display: flex; flex-direction: column; gap: 14px">
              {rows.map((r, i) => (
                <dl key={i} class="staff-kv">
                  {r.fields.map((f) => [
                    <dt key={`${f.label}-t`}>{f.label}</dt>,
                    <dd key={`${f.label}-d`}>{f.value}</dd>,
                  ])}
                </dl>
              ))}
            </div>
          )
        }
      </Gate>
    </Panel>
  )
}

export function EmployeeRecord({ id }: { id?: string }) {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [tab, setTab] = useState<TabId>('overview')
  const [reloadKey, setReloadKey] = useState(0)
  const recordId = id ? decodeURIComponent(id) : ''

  useEffect(() => {
    let cancelled = false
    if (reloadKey === 0) setState({ status: 'loading' })
    fetchEmployeeDetail(recordId)
      .then((detail) => {
        if (cancelled) return
        setState(detail ? { status: 'ready', detail } : { status: 'missing' })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setState({
          status: 'error',
          message: err instanceof Error ? err.message : String(err),
          code: err instanceof GqlError ? err.code : undefined,
        })
      })
    return () => {
      cancelled = true
    }
  }, [recordId, reloadKey])

  if (state.status === 'loading') {
    return (
      <div class="staff-page">
        <h1>Employee</h1>
        <p class="staff-muted">Loading employee…</p>
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div class="staff-page">
        <h1>Employee</h1>
        {state.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load this employee: {state.message}</p>}
      </div>
    )
  }
  if (state.status === 'missing') {
    return (
      <div class="staff-page">
        <h1>Employee</h1>
        <p class="staff-muted">
          That employee wasn't found. <Link href="/staff">Back to Active Staff</Link>
        </p>
      </div>
    )
  }

  const d = state.detail
  const e = d.employee
  const flagCount = d.attention.filter((a) => a.tone === 'high').length

  return (
    <div class="staff-page">
      <div class="staff-crumbs">
        <Link href={e.status === 'Terminated' ? '/staff/discharged' : '/staff'}>{e.status === 'Terminated' ? 'Discharged Staff' : 'Active Staff'}</Link>
        <span aria-hidden="true">/</span>
        <span>{e.fullName}</span>
      </div>

      <section class="staff-panel" aria-label="Employee summary">
        <div class="staff-summary">
          <div class="staff-avatar staff-avatar-lg" role="img" aria-label="Employee photo">
            {e.initials}
          </div>
          <div class="staff-summary-main">
            <h1>{e.fullName}</h1>
            <span class="staff-muted">
              {[e.position, e.department, e.employmentType, e.hireDate ? `Hired ${formatDate(e.hireDate)}${tenure(e.hireDate) ? ` (${tenure(e.hireDate)})` : ''}` : null, e.supervisor ? `Reports to ${e.supervisor}` : null, e.payrollId ? `Employee ID ${e.payrollId}` : null]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <div class="staff-chips">
              <span class={`staff-chip ${STATUS_CHIP[e.status]}`}>{e.status === 'Unknown' ? 'Incomplete record' : e.status === 'Terminated' ? 'Discharged' : e.status}</span>
              {flagCount > 0 && (
                <span class="staff-chip staff-chip-high">
                  {flagCount} item{flagCount === 1 ? '' : 's'} need attention
                </span>
              )}
              {d.shiftsToday.ok && d.shiftsToday.data.length > 0 && <span class="staff-chip staff-chip-info">Today: {d.shiftsToday.data[0].shift ?? 'Scheduled'}</span>}
            </div>
          </div>
          <div class="staff-chips" style="align-content: flex-start; align-items: flex-start">
            <Link class="staff-button staff-button-primary" href="/time-clock">
              Staff phone view
            </Link>
            <StaffDischarge key={e.status} employee={e} />
          </div>
        </div>
      </section>

      <div class="staff-tabs" role="tablist" aria-label="Employee record sections">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" class="staff-tab" aria-selected={tab === t.id ? 'true' : 'false'} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && <OverviewTab d={d} go={setTab} onChanged={() => setReloadKey((n) => n + 1)} />}
      {tab === 'pay' && <PayTab d={d} />}
      {tab === 'creds' && <CredsTab d={d} />}
      {tab === 'time' && <TimeAttendanceTab d={d} />}
      {tab === 'off' && <TimeOffTab d={d} />}
      {tab === 'performance' && <PerformanceTab d={d} />}
      {tab === 'onboarding' && <OnboardingTab employee={e} />}
      {tab === 'documents' && <DocumentsTab employee={e} />}

      {(TAB_ENTRIES[tab] ?? []).map((k) => (
        <EntryPanel key={`${k}-${e.staffRecordId}`} source={sourceByKey(k)!} recordId={e.staffRecordId} />
      ))}

      <p class="staff-note">The same employee record feeds the staff schedule, the time clock, eMAR sign-in rights and the signature key on MAR reports.</p>
    </div>
  )
}
