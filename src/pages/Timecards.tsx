import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { TimecardGrid } from '../components/TimecardGrid.tsx'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { GqlError } from '../lib/gql.ts'
import { formatMoney } from '../lib/formData.ts'
import { addDays, dayOfWeek } from '../lib/scheduling/calc.ts'
import { computePeriod, fetchTimekeepingData, nowMinutes } from '../lib/timekeeping/data.ts'
import type { TimekeepingData } from '../lib/timekeeping/data.ts'
import { dateOfMinute } from '../lib/timekeeping/engine.ts'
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
  { key: 'approved', label: 'Approved' },
]
const STATE_LABEL: Record<CardState, string> = { needs_fixing: 'Needs fixing', ready: 'Ready', approved: 'Approved' }
const STATE_TONE: Record<CardState, string> = { needs_fixing: 'high', ready: 'info', approved: 'ok' }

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
    for (const t of data.savedTimecards) if (t.periodId === period.id) savedStatuses[t.employeeId] = t.status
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
    return { period, cards, employees, summary }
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

  const { period, cards, employees, summary } = view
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
          <button type="button" class="staff-button staff-button-primary" disabled title="Arrives with the payroll export step">
            Send approved hours to payroll
          </button>
          <span class="staff-sub">{ready ? 'Every card is approved.' : `Available when every payroll card is approved (${k.approved} of ${k.payrollCards} so far).`}</span>
        </div>
      </div>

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
          <button type="button" class="staff-button" disabled title="Arrives with the approval step">
            Approve all ready cards ({summary.counts.ready})
          </button>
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
                  <button type="button" class="staff-button staff-button-primary" disabled title="Approval with a PIN arrives with the approval step">
                    {rowOf(card.employeeId).state === 'approved' ? 'Approved' : 'Approve with PIN'}
                  </button>
                </div>
              </div>
              <TimecardGrid data={data} card={card} employee={emp} periodStart={period.start} periodEnd={period.end} periodId={period.id} editable={true} onChanged={() => setReloadKey((n) => n + 1)} />
            </>
          ) : (
            <p class="staff-muted">Pick a person.</p>
          )}
        </section>
      </div>
    </div>
  )
}
