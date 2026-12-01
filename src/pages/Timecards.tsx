import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { AttendancePanel } from '../components/AttendancePanel.tsx'
import { SignOffDialog } from '../components/SignOffDialog.tsx'
import { TimecardGrid } from '../components/TimecardGrid.tsx'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { GqlError } from '../lib/gql.ts'
import { formatMoney } from '../lib/formData.ts'
import { addDays, dayOfWeek } from '../lib/scheduling/calc.ts'
import { computePeriod, fetchTimekeepingData, nowMinutes } from '../lib/timekeeping/data.ts'
import type { TimekeepingData } from '../lib/timekeeping/data.ts'
import { canReopen, canSign, hasDrifted, isLocked, parseLog, planClose, planReopenLedger, STEP_LABEL } from '../lib/timekeeping/approvals.ts'
import type { ApprovalContext, ApprovalStep, LedgerRow } from '../lib/timekeeping/approvals.ts'
import { clearConfirmation, closePeriod, reopenPeriod, reopenTimecard, saveSignature } from '../lib/timekeeping/approvalsData.ts'
import { dateOfMinute } from '../lib/timekeeping/engine.ts'
import { DEMO_DIRECTOR, DEMO_SUPERVISOR } from '../lib/timekeeping/signatures.ts'
import type { SignatureRecord, Signer } from '../lib/timekeeping/signatures.ts'
import { readyForPayroll, summarizePeriod } from '../lib/timekeeping/period.ts'
import type { CardState, SavedStatus } from '../lib/timekeeping/period.ts'
import './staff.css'
import './schedule.css'
import './timecards.css'

type Filter = 'all' | CardState

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'needs_fixing', label: 'Needs fixing' },
  { key: 'ready', label: 'Ready' },
  { key: 'awaiting_director', label: 'Awaiting director' },
  { key: 'approved', label: 'Approved' },
]
const STATE_LABEL: Record<CardState, string> = { needs_fixing: 'Needs fixing', ready: 'Ready', awaiting_director: 'Awaiting director', approved: 'Approved' }
const STATE_TONE: Record<CardState, string> = { needs_fixing: 'high', ready: 'info', awaiting_director: 'warn', approved: 'ok' }
const MANAGER = 'Manager'

/** What the sign-off dialog is open for: one signature on one or more timecards, or closing or reopening the period. */
interface SignOffTask {
  kind: 'sign' | 'close' | 'reopen-period'
  step?: ApprovalStep
  ids: string[]
  signer: Signer
  title: string
  summary: string[]
  confirmLabel: string
}

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function longDate(d: string): string {
  return new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

/** The period to open first: the one today is in if it already has punches, otherwise the latest one that has any. */
function defaultPeriod(data: TimekeepingData, today: string): number {
  const hasPunches = (start: string, end: string) => data.punches.some((p) => dateOfMinute(p.at) >= start && dateOfMinute(p.at) <= end)
  const containing = data.periods.findIndex((p) => today >= p.start && today <= p.end)
  if (containing >= 0 && hasPunches(data.periods[containing].start, data.periods[containing].end)) return containing
  for (let i = data.periods.length - 1; i >= 0; i--) if (hasPunches(data.periods[i].start, data.periods[i].end)) return i
  return Math.max(0, containing)
}

export function Timecards() {
  const [data, setData] = useState<TimekeepingData | null>(null)
  const [error, setError] = useState<{ message: string; code?: string } | null>(null)
  const [periodIndex, setPeriodIndex] = useState<number | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [reloadKey, setReloadKey] = useState(0)
  const [signOffTask, setSignOffTask] = useState<SignOffTask | null>(null)
  const [reopening, setReopening] = useState<{ id: string; reason: string } | null>(null)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [working, setWorking] = useState(false)
  const today = localToday()

  useEffect(() => {
    let cancelled = false
    fetchTimekeepingData()
      .then((d) => {
        if (cancelled) return
        setData(d)
        setPeriodIndex((i) => i ?? defaultPeriod(d, today))
      })
      .catch((e: unknown) => {
        if (!cancelled) setError({ message: e instanceof Error ? e.message : String(e), code: e instanceof GqlError ? e.code : undefined })
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  const view = useMemo(() => {
    if (!data || periodIndex === null || !data.periods[periodIndex]) return null
    const period = data.periods[periodIndex]
    const asOf = period.end >= today ? nowMinutes() : undefined
    const { cards, employees } = computePeriod(data, period.start, period.end, asOf)
    const savedStatuses: Record<string, SavedStatus> = {}
    // A signed card whose hours no longer match what was signed counts as unsigned: it has to be reopened and signed again.
    const drifted = new Set<string>()
    for (const t of data.savedTimecards) {
      if (t.periodId !== period.id) continue
      const c = cards.find((x) => x.employeeId === t.employeeId)
      if (c && t.status !== 'open' && t.status !== 'exported' && hasDrifted(t, c)) {
        drifted.add(t.employeeId)
        savedStatuses[t.employeeId] = 'open'
      } else savedStatuses[t.employeeId] = t.status
    }
    const pendingRequests: Record<string, number> = {}
    for (const a of data.adjustments) if (a.status === 'pending') pendingRequests[a.employeeId] = (pendingRequests[a.employeeId] ?? 0) + 1
    const summary = summarizePeriod({
      cards,
      employees,
      savedStatuses,
      shifts: data.schedule.shifts,
      periodStart: period.start,
      periodEnd: period.end,
      today,
      weekBudget: data.schedule.weekBudget,
      periodDays: data.periodSettings.periodDays,
      pendingRequests,
    })
    return { period, cards, employees, summary, savedStatuses, drifted }
  }, [data, periodIndex, today])

  if (error) {
    return (
      <div class="staff-page">
        <h1>Timecards</h1>
        {error.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load timecards: {error.message}</p>}
      </div>
    )
  }
  if (!data || !view) {
    return (
      <div class="staff-page">
        <h1>Timecards</h1>
        <p class="staff-muted">{data && data.periods.length === 0 ? 'No pay period is set up yet.' : 'Loading timecards…'}</p>
      </div>
    )
  }

  const { period, cards, employees, summary, savedStatuses, drifted } = view
  const k = summary.kpis
  const rowOf = (id: string) => summary.rows.find((r) => r.employeeId === id)!
  const empOf = (id: string) => employees.find((e) => e.id === id)!
  const list = cards.filter((c) => filter === 'all' || rowOf(c.employeeId).state === filter)
  const currentId = selected && cards.some((c) => c.employeeId === selected) ? selected : (cards.find((c) => rowOf(c.employeeId).state === 'needs_fixing') ?? cards[0])?.employeeId
  const card = cards.find((c) => c.employeeId === currentId)
  const emp = card ? empOf(card.employeeId) : null
  const ended = today > period.end
  const deadline = period.deadline ?? addDays(period.end, data.periodSettings.approvalDeadlineDays)
  const holidays = data.settings.holidays.filter((h) => h.date >= period.start && h.date <= period.end)
  const ready = readyForPayroll(summary)
  const where = ended ? `Period ended ${DAY_NAMES[dayOfWeek(period.end)]} ${longDate(period.end)}` : `Day ${dayDiff(period.start, today) + 1} of ${data.periodSettings.periodDays}`
  const left = dayDiff(today, deadline)
  const deadlineText = `approvals due ${DAY_NAMES[dayOfWeek(deadline)]} ${longDate(deadline)}${left >= 0 ? ` (${left} day${left === 1 ? '' : 's'} left)` : ' (past due)'}`

  // ---- approvals
  const periodEnded = today > period.end
  const savedOf = (id: string) => data.savedTimecards.find((t) => t.periodId === period.id && t.employeeId === id)
  const ctxOf = (id: string): ApprovalContext => ({ status: savedStatuses[id] ?? 'open', blocking: rowOf(id).blocking, isAgency: rowOf(id).isAgency, periodEnded, periodState: period.status, drifted: drifted.has(id) })
  const nextStep = (id: string): ApprovalStep | null => {
    const st = savedStatuses[id] ?? 'open'
    return st === 'open' || st === 'employee_confirmed' ? 'supervisor' : st === 'supervisor_approved' ? 'director' : null
  }
  const ledger: LedgerRow[] = data.balances.map((b) => ({ employeeId: b.employeeId, type: b.type, entry: b.entry, hours: b.hours, periodId: b.periodId }))
  const readyIds = cards.filter((c) => rowOf(c.employeeId).state === 'ready' && canSign('supervisor', ctxOf(c.employeeId)).ok).map((c) => c.employeeId)
  const awaitingIds = cards.filter((c) => rowOf(c.employeeId).state === 'awaiting_director' && canSign('director', ctxOf(c.employeeId)).ok).map((c) => c.employeeId)
  const allApproved = ready && periodEnded && period.status === 'open'
  const closePlan = planClose({ periodId: period.id, periodEnd: period.end, cards, employees, sickEvery: data.periodSettings.sickAccrualHours, ptoEvery: data.periodSettings.ptoAccrualHours, existing: ledger })
  const sumHours = (type: 'sick' | 'pto', entry: 'accrual' | 'used') => Math.round(closePlan.entries.filter((e) => e.type === type && e.entry === entry).reduce((s, e) => s + e.hours, 0) * 100) / 100

  const askSign = (ids: string[], step: ApprovalStep) => {
    const names = ids.map((id) => empOf(id).name)
    const one = ids.length === 1 ? rowOf(ids[0]) : null
    setNotice(null)
    setSignOffTask({
      kind: 'sign',
      step,
      ids,
      signer: step === 'director' ? DEMO_DIRECTOR : DEMO_SUPERVISOR,
      title: step === 'director' ? (ids.length > 1 ? `Sign off ${ids.length} timecards` : 'Sign off timecard') : ids.length > 1 ? `Approve ${ids.length} timecards` : 'Approve timecard',
      summary: one ? [`${names[0]} · pay period ${longDate(period.start)} – ${longDate(period.end)} · ${one.workedHours} h · ${formatMoney(one.gross)}`] : [`${names.join(', ')}`, 'One signature covers all of them; each timecard records it.'],
      confirmLabel: step === 'director' ? 'Sign off' : 'Approve',
    })
  }
  const askClose = () => {
    setNotice(null)
    setSignOffTask({
      kind: 'close',
      ids: [],
      signer: DEMO_DIRECTOR,
      title: 'Close this pay period',
      summary: [
        `Sick time earned: ${sumHours('sick', 'accrual')} h and PTO earned: ${sumHours('pto', 'accrual')} h across ${new Set(closePlan.entries.map((e) => e.employeeId)).size} people.`,
        `Sick time used: ${sumHours('sick', 'used')} h and PTO used: ${sumHours('pto', 'used')} h. Closing locks every timecard in the period.`,
      ],
      confirmLabel: 'Close period',
    })
  }
  const askReopenPeriod = () => {
    setNotice(null)
    setSignOffTask({ kind: 'reopen-period', ids: [], signer: DEMO_DIRECTOR, title: 'Reopen this pay period', summary: ['Reopening takes back the sick and PTO hours posted when it was closed, so balances return to what they were.'], confirmLabel: 'Reopen period' })
  }

  const onSigned = async (record: SignatureRecord) => {
    const t = signOffTask
    if (!t) return
    if (t.kind === 'sign' && t.step) {
      for (const id of t.ids) {
        const c = cards.find((x) => x.employeeId === id)
        const e = empOf(id)
        if (c) await saveSignature({ key: { employeeId: id, employeeName: e.name, periodId: period.id, periodStart: period.start }, saved: savedOf(id), card: c, step: t.step, signature: record })
      }
      setNotice({ tone: 'ok', text: `${STEP_LABEL[t.step]}: ${t.ids.length === 1 ? empOf(t.ids[0]).name : `${t.ids.length} timecards`} (signature ${record.signatureId}).` })
    } else if (t.kind === 'close') {
      await closePeriod({ period, entries: closePlan.entries, by: record.signerName })
      setNotice({ tone: 'ok', text: `Pay period closed. ${closePlan.entries.length} balance entries posted (signature ${record.signatureId}).` })
    } else {
      await reopenPeriod({ period, reversal: planReopenLedger({ periodId: period.id, periodEnd: period.end, employees, existing: ledger }), by: record.signerName })
      setNotice({ tone: 'ok', text: `Pay period reopened and its balance entries reversed (signature ${record.signatureId}).` })
    }
    setSignOffTask(null)
    setReloadKey((n) => n + 1)
  }

  const doReopen = async (id: string, reason: string) => {
    const saved = savedOf(id)
    if (!saved) return
    setWorking(true)
    try {
      await reopenTimecard({ saved, reason: reason.trim(), by: DEMO_SUPERVISOR.name })
      setReopening(null)
      setNotice({ tone: 'ok', text: `${empOf(id).name}'s timecard was reopened. The signatures were cleared and the reason is in its change log.` })
      setReloadKey((n) => n + 1)
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setWorking(false)
    }
  }

  const status: SavedStatus = card ? (savedStatuses[card.employeeId] ?? 'open') : 'open'
  const saved = card ? savedOf(card.employeeId) : undefined
  const step = card ? nextStep(card.employeeId) : null
  const verdict = card && step ? canSign(step, ctxOf(card.employeeId)) : null
  const reopenVerdict = canReopen({ status: saved?.status ?? 'open', periodState: period.status })
  const when = (m: number | null) => (m === null ? '' : longDate(dateOfMinute(m)))

  /** After a manager changes a card: if the employee had confirmed it, that confirmation no longer applies. */
  const afterChange = async (id: string) => {
    const sv = savedOf(id)
    try {
      if (sv && sv.status === 'employee_confirmed') await clearConfirmation({ saved: sv, why: 'a punch or exception was changed', by: MANAGER })
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) })
    }
    setReloadKey((n) => n + 1)
  }

  const cards6: Array<{ label: string; value: string; sub: string; tone: string }> = [
    { label: 'Approved', value: `${k.approved} of ${k.payrollCards}`, sub: k.approved === k.payrollCards ? 'All approved' : `${k.payrollCards - k.approved} to go`, tone: k.approved === k.payrollCards ? 'ok' : 'info' },
    { label: 'Open exceptions', value: String(k.openExceptions), sub: k.openExceptions === 0 ? 'Nothing blocking' : `${summary.counts.needs_fixing} cards need fixing`, tone: k.openExceptions === 0 ? 'ok' : 'high' },
    { label: 'Worked vs scheduled', value: `${k.workedHours} / ${k.scheduledToDate} h`, sub: k.scheduledToDate > 0 ? `${Math.round((k.workedHours / k.scheduledToDate) * 100)}% of scheduled` : 'Nothing scheduled', tone: 'info' },
    { label: 'Overtime', value: `${k.overtimeHours} h`, sub: k.overtimeHours > 0 ? 'Paid at the overtime rate' : 'None', tone: k.overtimeHours > 0 ? 'warn' : 'ok' },
    { label: 'Gross payroll', value: formatMoney(k.grossPayroll), sub: k.budgetDollars ? `${Math.round((k.grossPayroll / k.budgetDollars) * 100)}% of ${formatMoney(k.budgetDollars)} budget` : 'No budget set', tone: k.budgetDollars && k.grossPayroll > k.budgetDollars * 1.05 ? 'high' : 'info' },
    { label: 'Agency to invoice', value: formatMoney(k.agencyDollars), sub: `${k.agencyHours} h`, tone: 'info' },
  ]

  return (
    <div class="staff-page sch-page">
      <div class="staff-panel-head">
        <div>
          <span class="staff-lbl">Timecards · care staff · test data</span>
          <div class="tc-period">
            <button type="button" class="staff-button" aria-label="Previous pay period" disabled={periodIndex === 0} onClick={() => setPeriodIndex((periodIndex ?? 0) - 1)}>
              ‹
            </button>
            <h1>
              Pay period {longDate(period.start)} – {longDate(period.end)}, {period.end.slice(0, 4)}
            </h1>
            <button type="button" class="staff-button" aria-label="Next pay period" disabled={periodIndex === data.periods.length - 1} onClick={() => setPeriodIndex((periodIndex ?? 0) + 1)}>
              ›
            </button>
          </div>
          <span class="staff-muted">
            {where} · {deadlineText}
            {holidays.length > 0 ? ` · ${holidays.map((h) => `${h.name} ${longDate(h.date)} pays ${h.multiplier}×`).join(', ')}` : ''}
          </span>
        </div>
        <div class="tc-export">
          {ready || period.status === 'exported' ? (
            <Link href={`/payroll?period=${encodeURIComponent(period.id)}`} class="staff-button staff-button-primary">
              {period.status === 'exported' ? 'View payroll export' : 'Send approved hours to payroll'}
            </Link>
          ) : (
            <button type="button" class="staff-button staff-button-primary" disabled>
              Send approved hours to payroll
            </button>
          )}
          <span class="staff-sub">{ready ? 'Every card is approved.' : `Available when every payroll card is approved (${k.approved} of ${k.payrollCards} so far).`}</span>
          {period.status === 'open' && (
            <button type="button" class="staff-button" disabled={!allApproved || working} title={allApproved ? '' : 'Every payroll card has to be approved, and the period has to have ended'} onClick={askClose}>
              Close pay period
            </button>
          )}
          {period.status === 'closed' && (
            <span class="tc-closed">
              <span class="staff-chip staff-chip-ok">Period closed</span>
              <button type="button" class="staff-button" disabled={working} onClick={askReopenPeriod}>
                Reopen period
              </button>
            </span>
          )}
          {period.status === 'exported' && <span class="staff-chip staff-chip-ok">Sent to payroll</span>}
        </div>
      </div>

      {notice && (
        <p class={`tc-notice tc-notice-${notice.tone}`} role="status">
          {notice.text}
        </p>
      )}

      <AttendancePanel data={data} onDone={() => setReloadKey((n) => n + 1)} />

      <div class="sch-cards" aria-label="Pay period at a glance">
        {cards6.map((c) => (
          <div class="sch-card" key={c.label}>
            <span class="staff-sub">{c.label}</span>
            <span class="sch-card-value">{c.value}</span>
            <span class={`staff-chip staff-chip-${c.tone}`} style="align-self: flex-start">
              {c.sub}
            </span>
          </div>
        ))}
      </div>

      <div class="tc-layout">
        <section class="staff-panel tc-list" aria-label="Employees">
          <div class="tc-filters" role="group" aria-label="Filter">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" class={`sch-seg-btn${filter === f.key ? ' sch-seg-on' : ''}`} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
                {f.label} · {f.key === 'all' ? summary.counts.all : summary.counts[f.key]}
              </button>
            ))}
          </div>
          {list.length === 0 && <p class="staff-muted">Nobody in this list.</p>}
          {list.map((c) => {
            const r = rowOf(c.employeeId)
            const e = empOf(c.employeeId)
            return (
              <button key={c.employeeId} type="button" class={`tc-person${c.employeeId === currentId ? ' tc-person-on' : ''}`} aria-pressed={c.employeeId === currentId} onClick={() => setSelected(c.employeeId)}>
                <span class="tc-person-top">
                  <b>{e.name}</b>
                  <span class={`staff-chip staff-chip-${STATE_TONE[r.state]}`}>{r.state === 'needs_fixing' ? `${r.blocking} to fix` : STATE_LABEL[r.state]}</span>
                </span>
                <span class="staff-sub">
                  {e.position} · {r.workedHours} h worked{r.isAgency ? ` · ${formatMoney(r.invoice)} to invoice` : ` · ${r.overtimeHours} h OT · ${formatMoney(r.gross)}`}
                </span>
              </button>
            )
          })}
          <button type="button" class="staff-button" disabled={readyIds.length === 0 || working} title={readyIds.length === 0 ? (periodEnded ? 'No card is ready: each one needs every exception fixed' : 'Approvals open after the last day of the pay period') : ''} onClick={() => askSign(readyIds, 'supervisor')}>
            Approve all ready cards ({readyIds.length})
          </button>
          {summary.counts.awaiting_director > 0 && (
            <button type="button" class="staff-button" disabled={awaitingIds.length === 0 || working} onClick={() => askSign(awaitingIds, 'director')}>
              Director sign-off for all ({awaitingIds.length})
            </button>
          )}
        </section>

        <section class="staff-panel tc-detail" aria-label="Timecard">
          {card && emp ? (
            <>
              <div class="staff-panel-head">
                <div>
                  <h2>
                    <Link href={`/staff/${encodeURIComponent(emp.recordId)}`}>{emp.name}</Link>
                  </h2>
                  <span class="staff-muted">
                    {emp.position} · {emp.payTypeLabel} · {emp.rateLabel} · from the employee record
                  </span>
                </div>
                <div class="tc-actions">
                  <Link href="/schedule" class="staff-button">
                    Schedule
                  </Link>
                  {step ? (
                    <button type="button" class="staff-button staff-button-primary" disabled={!verdict?.ok || working} title={verdict && !verdict.ok ? verdict.reason : ''} onClick={() => askSign([card.employeeId], step)}>
                      {step === 'supervisor' ? 'Approve' : 'Sign off'}
                    </button>
                  ) : (
                    <span class="staff-chip staff-chip-ok">{status === 'exported' ? 'Sent to payroll' : 'Approved'}</span>
                  )}
                  {reopenVerdict.ok && (
                    <button type="button" class="staff-button" disabled={working} onClick={() => setReopening({ id: card.employeeId, reason: '' })}>
                      Reopen
                    </button>
                  )}
                </div>
              </div>
              {(saved?.confirmedSig || saved?.supervisorSig || saved?.directorSig) && status !== 'open' && (
                <p class="tc-trail">
                  {saved.confirmedSig ? `Employee confirmed ${when(saved.confirmedAt)} · ` : ''}
                  {saved.supervisorSig ? `Supervisor ${saved.supervisorBy ?? ''} approved ${when(saved.supervisorAt)} · ` : ''}
                  {saved.directorSig ? `Director ${saved.directorBy ?? ''} signed off ${when(saved.directorAt)}` : ''}
                </p>
              )}
              {step && verdict && !verdict.ok && !isLocked(status) && <p class="staff-muted tc-why">{verdict.reason}</p>}
              {drifted.has(card.employeeId) && <p class="staff-attn staff-attn-high">The hours changed after this timecard was signed. The old signatures no longer count: it has to be signed again.</p>}
              {isLocked(status) && <p class="staff-attn staff-attn-info">This timecard is approved and locked. To change a punch or an exception, reopen it first; the reason goes in its change log.</p>}
              {period.status !== 'open' && <p class="staff-attn staff-attn-info">This pay period is {period.status === 'closed' ? 'closed' : 'sent to payroll'}, so its timecards are locked.</p>}
              {reopening && reopening.id === card.employeeId && (
                <div class="tc-reopen">
                  <label>
                    Why is it being reopened?
                    <input type="text" value={reopening.reason} placeholder="Wrong break time" onInput={(e) => setReopening({ id: reopening.id, reason: (e.target as HTMLInputElement).value })} />
                  </label>
                  <button type="button" class="staff-button staff-button-primary" disabled={working || reopening.reason.trim().length < 3} onClick={() => void doReopen(reopening.id, reopening.reason)}>
                    Reopen timecard
                  </button>
                  <button type="button" class="staff-button" onClick={() => setReopening(null)}>
                    Cancel
                  </button>
                </div>
              )}
              <TimecardGrid
                data={data}
                card={card}
                employee={emp}
                periodStart={period.start}
                periodEnd={period.end}
                periodId={period.id}
                editable={!isLocked(status) && period.status === 'open'}
                extraLog={parseLog(saved?.changeLog)}
                onChanged={() => void afterChange(card.employeeId)}
              />
            </>
          ) : (
            <p class="staff-muted">Pick a person.</p>
          )}
        </section>
      </div>

      {signOffTask && (
        <SignOffDialog
          title={signOffTask.title}
          summary={signOffTask.summary}
          signer={signOffTask.signer}
          confirmLabel={signOffTask.confirmLabel}
          onSigned={onSigned}
          onCancel={() => setSignOffTask(null)}
        />
      )}
    </div>
  )
}
