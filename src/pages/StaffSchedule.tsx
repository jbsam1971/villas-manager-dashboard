import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { fetchScheduleData, ROLE_ORDER, roleGroup } from '../lib/scheduleData.ts'
import type { ScheduleData, SchedEmployee } from '../lib/scheduleData.ts'
import { addDays, budgetColor, careHoursPerResidentDay, compareToBudget, coverageForDay, dayOfWeek, shiftCosts, shiftHours, weekStartOf, weekTotals } from '../lib/scheduling/calc.ts'
import { shiftTypeOf } from '../lib/scheduling/candidates.ts'
import { buildAlerts } from '../lib/scheduling/alerts.ts'
import { WORKING_STATUSES } from '../lib/scheduling/types.ts'
import type { Shift } from '../lib/scheduling/types.ts'
import { formatMoney } from '../lib/formData.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { FillShiftPanel } from '../components/FillShiftPanel.tsx'
import { ShiftDetailPanel } from '../components/ShiftDetailPanel.tsx'
import { DayView } from '../components/DayView.tsx'
import { MonthView } from '../components/MonthView.tsx'
import { copyWeek, publishWeek } from '../lib/scheduleShiftOps.ts'
import { blendWeek } from '../lib/timekeeping/actuals.ts'
import { computePeriod, fetchTimekeepingData, nowMinutes } from '../lib/timekeeping/data.ts'
import type { TimekeepingData } from '../lib/timekeeping/data.ts'
import { onTheClock } from '../lib/timekeeping/punchrules.ts'
import './schedule.css'

type Mode = 'day' | 'week' | 'month'

type LoadState = { status: 'loading' } | { status: 'error'; message: string; code?: string } | { status: 'ready'; data: ScheduleData }

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Local wall-clock "now" in the same minutes-since-1970 form the schedule math uses (clock times are treated as UTC). */
function localNowMinutes(): number {
  const d = new Date()
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 60_000) + d.getHours() * 60 + d.getMinutes()
}

/** 360 -> "6a", 840 -> "2p", 390 -> "6:30a". */
function clock(min: number): string {
  const h24 = Math.floor(min / 60) % 24
  const m = min % 60
  const h = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h}${m ? `:${String(m).padStart(2, '0')}` : ''}${h24 >= 12 ? 'p' : 'a'}`
}

function rangeLabel(weekStart: string): string {
  const end = addDays(weekStart, 6)
  const fmt = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return `${fmt(weekStart)} – ${fmt(end)}, ${end.slice(0, 4)}`
}

function Chip({ shift, name, ot, cost, selected, onSelect }: { shift: Shift; name: string; ot: boolean; cost: number | null; selected?: boolean; onSelect?: () => void }) {
  const type = shiftTypeOf(shift).toLowerCase()
  const label = shift.status === 'pto' ? 'PTO' : `${clock(shift.startMin)}–${clock(shift.endMin)}`
  const title = [name, shift.unit, shift.status === 'called_off' ? 'Called off' : null, cost !== null ? `Costs ${formatMoney(cost)}` : null, ot ? 'Overtime starts on this shift' : null, onSelect ? 'click for details' : null].filter(Boolean).join(' · ')
  const klass = `sch-chip sch-chip-${shift.status === 'pto' ? 'pto' : shift.status === 'called_off' ? 'off' : type}${onSelect ? ' sch-chip-button' : ''}${selected ? ' sch-chip-picked' : ''}`
  const body = (
    <>
      {label}
      {shift.unit && shift.status !== 'pto' ? <span class="sch-chip-unit"> {shift.unit}</span> : null}
      {ot && <span class="sch-ot">OT</span>}
    </>
  )
  return onSelect ? (
    <button type="button" class={klass} title={title} onClick={onSelect}>
      {body}
    </button>
  ) : (
    <span class={klass} title={title}>
      {body}
    </span>
  )
}

function Card({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: 'ok' | 'warn' | 'high' | 'info' }) {
  return (
    <div class="sch-card">
      <span class="staff-sub">{label}</span>
      <span class="sch-card-value">{value}</span>
      <span class={`staff-chip staff-chip-${tone}`} style="align-self: flex-start">
        {sub}
      </span>
    </div>
  )
}

const COLOR_TONE = { green: 'ok', amber: 'warn', red: 'high' } as const

export function StaffSchedule() {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [weekStart, setWeekStart] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [mode, setMode] = useState<Mode>('week')
  const [dayDate, setDayDate] = useState<string | null>(null)
  const [monthStart, setMonthStart] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [confirmCopy, setConfirmCopy] = useState(false)
  // Timecards and punches: days that have passed show what was really worked, not what was scheduled. Optional: if they
  // cannot be read the page falls back to the schedule alone.
  const [tk, setTk] = useState<TimekeepingData | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchScheduleData()
      .then((data) => {
        if (cancelled) return
        setState({ status: 'ready', data })
        setWeekStart((w) => w ?? weekStartOf(localToday(), data.settings.weekStartsOn))
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ status: 'error', message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  useEffect(() => {
    let cancelled = false
    fetchTimekeepingData()
      .then((d) => !cancelled && setTk(d))
      .catch(() => !cancelled && setTk(null))
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  const data = state.status === 'ready' ? state.data : null
  const today = localToday()

  const view = useMemo(() => {
    if (!data || !weekStart) return null
    const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
    const costs = shiftCosts(data.shifts, data.employees, data.differentials, weekStart, data.settings)
    const planned = weekTotals(data.shifts, data.employees, data.differentials, weekStart, data.settings)
    const cards = tk && weekStart < today ? computePeriod(tk, weekStart, addDays(weekStart, 6), nowMinutes()).cards : []
    const blend = blendWeek({ weekStart, today, shifts: data.shifts, employees: data.employees, differentials: data.differentials, settings: data.settings, cards })
    const totals = blend.totals
    const actualThrough = blend.actualThrough
    const weekShifts = data.shifts.filter((s) => s.date >= weekStart && s.date <= days[6])
    const shiftNames = Object.fromEntries(Object.entries(data.meta).map(([id, m]) => [id, m.name]))
    const alerts = buildAlerts({
      weekStart,
      today,
      nowMinutes: localNowMinutes(),
      shifts: data.shifts,
      employees: data.employees,
      differentials: data.differentials,
      rules: data.rules,
      weekBudget: data.weekBudget,
      monthBudget: data.monthBudget,
      census: data.census,
      credentials: data.credentials,
      shiftNames,
      settings: data.settings,
      totalsOverride: totals,
      actualThrough,
    })
    const budget = data.weekBudget ? compareToBudget(totals, { ...data.weekBudget, agencyCap: data.monthBudget?.agencyCap ?? null }) : null
    const dayCoverage = days.map((d) => coverageForDay(data.shifts, data.rules, d, data.census))
    const dayHours = days.map((d) => weekShifts.filter((s) => s.date === d && s.employeeId && WORKING_STATUSES.includes(s.status)).reduce((sum, s) => sum + shiftHours(s), 0))
    return { days, costs, totals, weekShifts, shiftNames, alerts, budget, dayCoverage, dayHours, actualThrough, planned, blend }
  }, [data, weekStart, today, tk])

  if (state.status === 'loading') {
    return (
      <div class="staff-page">
        <h1>Staff schedule</h1>
        <p class="staff-muted">Loading the schedule…</p>
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div class="staff-page">
        <h1>Staff schedule</h1>
        {state.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load the schedule: {state.message}</p>}
      </div>
    )
  }
  if (!data || !weekStart || !view) return null

  const { days, costs, totals, weekShifts, shiftNames, alerts, budget, dayCoverage, dayHours, actualThrough, planned, blend } = view
  const clockNow = tk ? onTheClock(tk.effectivePunches, nowMinutes(), tk.settings.maxShiftHours) : []
  const byPerson = (e: SchedEmployee) => weekShifts.filter((s) => s.employeeId === e.id).sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin)
  const groups = [...ROLE_ORDER, ...[...new Set(data.employees.map((e) => e.group))].filter((g) => !ROLE_ORDER.includes(g))].filter((g) => data.employees.some((e) => e.group === g) || weekShifts.some((s) => roleGroup(s.positionId) === g))
  const dailyBudget = data.weekBudget ? data.weekBudget.hours / 7 : null
  const diffSummary = data.differentials.map((d) => `${d.type} ${d.amountPerHour !== null ? `+${formatMoney(d.amountPerHour)}` : d.multiplier !== null ? `${d.multiplier}×` : ''}`.trim()).join(' · ')
  const careHours = careHoursPerResidentDay(totals.scheduledHours, data.census ?? 0, 7)

  const weekOf = (d: string) => weekStartOf(d, data.settings.weekStartsOn)
  const activeDay = dayDate ?? (today >= weekStart && today <= addDays(weekStart, 6) ? today : weekStart)
  const activeMonth = monthStart ?? `${weekStart.slice(0, 7)}-01`
  const period = data.periods.find((p) => p.start === weekStart) ?? null
  const nameOf = (id: string) => data.employees.find((e) => e.id === id)?.name ?? id
  const refresh = () => setReloadKey((k) => k + 1)

  const shiftDays = (delta: number) => {
    if (mode === 'day') {
      const next = addDays(activeDay, delta)
      setDayDate(next)
      setWeekStart(weekOf(next))
    } else if (mode === 'month') {
      const d = new Date(`${activeMonth}T12:00:00`)
      d.setMonth(d.getMonth() + delta)
      const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
      setMonthStart(next)
      setWeekStart(weekOf(next))
    } else {
      setWeekStart(addDays(weekStart, delta * 7))
    }
  }
  const goToday = () => {
    setWeekStart(weekOf(today))
    setDayDate(today)
    setMonthStart(`${today.slice(0, 7)}-01`)
  }
  const pickDay = (d: string) => {
    setDayDate(d)
    setWeekStart(weekOf(d))
    setMode('day')
  }
  const act = async (work: () => Promise<string>) => {
    setBusy(true)
    setNotice(null)
    setProblem(null)
    try {
      setNotice(await work())
      refresh()
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const doPublish = () =>
    act(async () => {
      const v = await publishWeek({ weekStart, period, publishedBy: 'Scheduler' })
      return `Week of ${rangeLabel(weekStart)} is published (version ${v}).`
    })
  const doCopy = () =>
    act(async () => {
      setConfirmCopy(false)
      const r = await copyWeek({ shifts: data.shifts, fromWeekStart: addDays(weekStart, -7), toWeekStart: weekStart, weekStartsOn: data.settings.weekStartsOn, createdBy: 'Copy week', employeeName: nameOf })
      if (r.blocked) throw new Error(r.blocked)
      return `Copied ${r.created} shifts from the week of ${rangeLabel(addDays(weekStart, -7))}. Review them, then publish.`
    })
  const pickChip = (id: string) => setSelectedId((cur) => (cur === id ? null : id))
  const periodLabel = mode === 'month' ? new Date(`${activeMonth}T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : mode === 'day' ? new Date(`${activeDay}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : `week of ${rangeLabel(weekStart)}`

  return (
    <div class="staff-page sch-page">
      <div class="staff-panel-head">
        <div>
          <h1>Staff schedule</h1>
          <span class="staff-muted">
            {data.communityName} · {periodLabel}
          </span>
        </div>
        <div class="sch-toolbar">
          <div class="sch-seg" role="group" aria-label="Schedule view">
            {(['day', 'week', 'month'] as Mode[]).map((m) => (
              <button key={m} type="button" class={`sch-seg-btn${mode === m ? ' sch-seg-on' : ''}`} aria-pressed={mode === m} onClick={() => setMode(m)}>
                {m === 'day' ? 'Day' : m === 'week' ? 'Week' : 'Month'}
              </button>
            ))}
          </div>
          <Link href="/schedule/texting" class="staff-button">
            Texting
          </Link>
          <button type="button" class="staff-button" onClick={() => shiftDays(-1)} aria-label={`Previous ${mode}`}>
            ‹
          </button>
          <button type="button" class="staff-button" onClick={goToday}>
            Today
          </button>
          <button type="button" class="staff-button" onClick={() => shiftDays(1)} aria-label={`Next ${mode}`}>
            ›
          </button>
        </div>
      </div>

      <div class="sch-publish">
        <span class={`staff-chip staff-chip-${period?.status === 'published' ? 'ok' : 'warn'}`}>{period?.status === 'published' ? `Published · version ${period.version}` : 'Draft: staff cannot see it yet'}</span>
        <button type="button" class="staff-button staff-button-primary" disabled={busy} onClick={doPublish}>
          {period?.status === 'published' ? 'Publish changes' : 'Publish week'}
        </button>
        <button type="button" class="staff-button" disabled={busy} onClick={() => setConfirmCopy(true)}>
          Copy last week here
        </button>
        {confirmCopy && (
          <span class="sch-confirm">
            Copy the week of {rangeLabel(addDays(weekStart, -7))} onto this week?
            <button type="button" class="staff-button staff-button-primary" disabled={busy} onClick={doCopy}>
              Yes, copy it
            </button>
            <button type="button" class="staff-button" onClick={() => setConfirmCopy(false)}>
              Cancel
            </button>
          </span>
        )}
      </div>
      {notice && <p class="staff-attn staff-attn-info">{notice}</p>}
      {problem && <p class="staff-error">{problem}</p>}

      <div class="sch-cards">
        <Card
          label={actualThrough ? 'Hours (worked + scheduled)' : 'Scheduled hours'}
          value={budget ? `${totals.scheduledHours} / ${data.weekBudget?.hours} h` : `${totals.scheduledHours} h`}
          sub={actualThrough ? `${blend.actualHours} h worked through ${DAY_SHORT[dayOfWeek(actualThrough)]}, ${blend.projectedHours} h to come${budget ? ` · ${budget.hoursPct}% of budget` : ''}` : budget ? `${budget.hoursPct}% of budget` : 'No budget set'}
          tone={budget ? COLOR_TONE[budget.hoursColor] : 'info'}
        />
        <Card
          label={actualThrough ? 'Labor cost (actual + scheduled)' : 'Labor cost'}
          value={formatMoney(totals.laborDollars)}
          sub={actualThrough ? `${formatMoney(blend.actualDollars)} paid so far${budget ? ` · ${budget.dollarsPct}% of ${formatMoney(data.weekBudget?.dollars ?? 0)}` : ''}` : budget ? `${budget.dollarsPct}% of ${formatMoney(data.weekBudget?.dollars ?? 0)}` : 'No budget set'}
          tone={budget ? COLOR_TONE[budget.dollarsColor] : 'info'}
        />
        <Card
          label="Overtime"
          value={`${totals.overtimeHours} h`}
          sub={totals.overtimeHours > 0 ? `${formatMoney(totals.overtimeDollars)}${actualThrough ? `; the schedule alone planned ${planned.overtimeHours} h` : ' at 1.5×'}` : 'None'}
          tone={totals.overtimeHours > 0 ? 'warn' : 'ok'}
        />
        <Card
          label="Agency this week"
          value={formatMoney(totals.agencyDollars)}
          sub={budget?.agencyPctOfCap != null ? `${budget.agencyPctOfCap}% of monthly cap` : `${totals.agencyHours} h`}
          tone={budget?.agencyNearCap ? 'warn' : 'ok'}
        />
        <Card label="Open shifts" value={String(totals.openShifts)} sub={totals.openShifts > 0 ? 'Need coverage' : 'All filled'} tone={totals.openShifts > 0 ? 'high' : 'ok'} />
        <Card label="Care hours per resident day" value={data.census ? String(careHours) : '—'} sub={data.census ? `${data.census} residents` : 'Census not available'} tone="info" />
      </div>

      {clockNow.length > 0 && (
        <p class="staff-note">
          On the clock now ({clockNow.length}): {clockNow.map((p) => data.employees.find((e) => e.id === p.employeeId)?.name ?? p.employeeId).join(', ')}.
        </p>
      )}

      {mode === 'day' && <DayView data={data} date={activeDay} today={today} selectedId={selectedId} onSelect={pickChip} />}
      {mode === 'month' && <MonthView data={data} monthStart={activeMonth} today={today} onPickDay={pickDay} />}

      {mode === 'week' && (
      <section class="staff-panel sch-gridwrap" aria-label="Week schedule">
        <div class="sch-grid" role="table">
          <div class="sch-row sch-head" role="row">
            <div class="sch-name staff-lbl" role="columnheader">
              Staff
            </div>
            {days.map((d) => (
              <div key={d} class={`sch-day${d === today ? ' sch-today' : ''}`} role="columnheader">
                <b>{DAY_SHORT[dayOfWeek(d)]}</b> {d.slice(5).replace('-', '/')}
              </div>
            ))}
          </div>

          {groups.map((group) => {
            const people = data.employees.filter((e) => e.group === group).sort((a, b) => a.name.localeCompare(b.name))
            const open = weekShifts.filter((s) => !s.employeeId && (s.status === 'open' || s.status === 'offered') && roleGroup(s.positionId) === group)
            return (
              <div key={group} role="rowgroup">
                <div class="sch-group">{group}</div>
                {people.map((e) => {
                  const mine = byPerson(e)
                  const hours = totals.byEmployee[e.id]?.hours ?? 0
                  const ot = (totals.byEmployee[e.id]?.overtimeHours ?? 0) > 0
                  return (
                    <div class="sch-row" role="row" key={e.id}>
                      <div class="sch-name" role="rowheader">
                        <Link href={`/staff/${encodeURIComponent(e.recordId)}`} class="sch-person">
                          {e.name}
                        </Link>
                        <span class="staff-sub">
                          {e.payTypeLabel} · {e.rateLabel}
                        </span>
                        <span class={`sch-hours${ot ? ' sch-hours-ot' : ''}`}>
                          {hours} h{ot ? ` · ${totals.byEmployee[e.id].overtimeHours} h OT` : ''}
                        </span>
                      </div>
                      {days.map((d) => (
                        <div key={d} class={`sch-cell${d === today ? ' sch-today' : ''}`} role="cell">
                          {mine
                            .filter((s) => s.date === d)
                            .map((s) => (
                              <Chip
                                key={s.id}
                                shift={s}
                                name={shiftNames[s.id] ?? ''}
                                ot={(costs[s.id]?.overtimeHours ?? 0) > 0}
                                cost={costs[s.id]?.total ?? null}
                                selected={selectedId === s.id}
                                onSelect={s.status === 'scheduled' || s.status === 'filled' ? () => pickChip(s.id) : undefined}
                              />
                            ))}
                        </div>
                      ))}
                    </div>
                  )
                })}
                <div class="sch-row sch-open" role="row">
                  <div class="sch-name" role="rowheader">
                    <b>Open shifts</b>
                    <span class="staff-sub">{open.length === 0 ? 'None' : `${open.length} to fill`}</span>
                  </div>
                  {days.map((d) => (
                    <div key={d} class={`sch-cell${d === today ? ' sch-today' : ''}`} role="cell">
                      {open
                        .filter((s) => s.date === d)
                        .map((s) => (
                          <button
                            type="button"
                            key={s.id}
                            class={`sch-chip sch-chip-open sch-chip-button${selectedId === s.id ? ' sch-chip-selected' : ''}`}
                            title={`${shiftNames[s.id] ?? ''} · ${s.positionId}${s.unit ? ` · ${s.unit}` : ''} · click to fill`}
                            onClick={() => setSelectedId(s.id)}
                          >
                            {clock(s.startMin)}–{clock(s.endMin)} {s.positionId}
                            {s.isSameDay && <span class="sch-ot">Today</span>}
                          </button>
                        ))}
                    </div>
                  ))}
                </div>
                <div class="sch-row sch-cov" role="row">
                  <div class="sch-name" role="rowheader">
                    <span class="staff-sub">Coverage vs required</span>
                  </div>
                  {days.map((d, i) => {
                    const rows = dayCoverage[i].filter((r) => roleGroup(r.positionId) === group)
                    const required = rows.reduce((s, r) => s + r.required, 0)
                    const scheduled = rows.reduce((s, r) => s + Math.min(r.scheduled, r.required), 0)
                    return (
                      <div key={d} class={`sch-cell${d === today ? ' sch-today' : ''}`} role="cell">
                        {required > 0 && (
                          <span class={`staff-chip ${scheduled >= required ? 'staff-chip-ok' : 'staff-chip-high'}`} title={rows.map((r) => `${r.templateId} ${r.positionId}: ${r.scheduled} of ${r.required}`).join('\n')}>
                            {scheduled}/{required}
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )
          })}

          <div class="sch-row sch-foot" role="row">
            <div class="sch-name" role="rowheader">
              <b>Hours scheduled</b>
              <span class="staff-sub">{dailyBudget ? `vs ${Math.round(dailyBudget * 10) / 10} h a day budget` : 'No budget set'}</span>
            </div>
            {days.map((d, i) => (
              <div key={d} class={`sch-cell${d === today ? ' sch-today' : ''}`} role="cell">
                <span class={`staff-chip staff-chip-${dailyBudget ? COLOR_TONE[budgetColor(dayHours[i], dailyBudget)] : 'info'}`}>{dayHours[i]} h</span>
              </div>
            ))}
          </div>
        </div>
        <p class="staff-note">
          Hours include only people expected to work (not called off or on time off). OT marks the shift where a person passes {data.settings.overtimeThreshold} hours. Green is 95 to 105% of budget, amber under, red over.
          {!data.ratesAvailable && ' Pay rates need the Human Resources permission, so costs may show as $0.'}
        </p>
      </section>
      )}

      {(() => {
        const selected = selectedId ? data.shifts.find((s) => s.id === selectedId) : null
        if (!selected) return <p class="staff-note">Click an open shift (dashed) to see who can take it and ask them. Click a scheduled shift to see its details or record a call-off.</p>
        if (selected.employeeId === null && (selected.status === 'open' || selected.status === 'offered')) {
          return <FillShiftPanel data={data} shift={selected} onClose={() => setSelectedId(null)} onChanged={refresh} />
        }
        return (
          <ShiftDetailPanel
            data={data}
            shift={selected}
            cost={costs[selected.id]?.total ?? null}
            onClose={() => setSelectedId(null)}
            onCalledOff={(openShiftId) => {
              setSelectedId(openShiftId)
              setNotice('Call-off recorded. The hours are now an open shift below: ask someone to cover it.')
              refresh()
            }}
          />
        )
      })()}

      <div class="staff-grid">
        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Alerts</h2>
            <span class="staff-count">{alerts.length} this week</span>
          </div>
          {alerts.length === 0 ? (
            <p class="staff-muted">Nothing needs attention.</p>
          ) : (
            <div style="display: flex; flex-direction: column; gap: 8px">
              {alerts.map((a, i) => (
                <div key={i} class={`staff-attn staff-attn-${a.tone}`}>
                  <b>{a.title}</b>
                  <span>{a.text}</span>
                </div>
              ))}
            </div>
          )}
        </section>
        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Pay rules</h2>
          </div>
          <dl class="staff-kv">
            <dt>Overtime</dt>
            <dd>
              After {data.settings.overtimeThreshold} h a week, paid at {data.settings.overtimeMultiplier}× the full rate (non-exempt staff only)
            </dd>
            <dt>Differentials</dt>
            <dd>{diffSummary || 'None set up'}</dd>
            <dt>Same-day pickup</dt>
            <dd>A bonus per hour is added when an open shift starts today</dd>
            <dt>Agency</dt>
            <dd>Contract rate per hour, no differentials or overtime</dd>
            <dt>Minimum rest</dt>
            <dd>{data.settings.minRestHours} h between shifts</dd>
            <dt>Pay week</dt>
            <dd>Starts {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][data.settings.weekStartsOn]}</dd>
          </dl>
        </section>
      </div>
    </div>
  )
}
