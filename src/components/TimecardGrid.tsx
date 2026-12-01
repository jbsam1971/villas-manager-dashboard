import { useState } from 'preact/hooks'
import { addDays, dayOfWeek } from '../lib/scheduling/calc.ts'
import { shiftTypeOf } from '../lib/scheduling/candidates.ts'
import { clockLabel } from '../lib/scheduling/sms.ts'
import { minuteToPlatform } from '../lib/timekeeping/format.ts'
import { dateOfMinute } from '../lib/timekeeping/engine.ts'
import { CODE_LABEL, EXCEPTION_ACTIONS, EXCEPTION_LABEL, RESOLUTION_LABEL, clockText, codesText, orderedCodes, parseClockInput, resolveTargetMinute } from '../lib/timekeeping/display.ts'
import { decideAdjustment, resolveException, saveAdjustment } from '../lib/timekeeping/data.ts'
import type { TimekeepingData } from '../lib/timekeeping/data.ts'
import type { EmployeeTimecard, TimeException, TimecardLine } from '../lib/timekeeping/types.ts'
import type { SchedEmployee } from '../lib/scheduleData.ts'
import { formatMoney } from '../lib/formData.ts'

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MANAGER = 'Manager'
const NOUN = { in: 'a clock-in', out: 'a clock-out', break_start: 'a break start', break_end: 'a break end' }

interface Pending {
  line: TimecardLine
  field: 'in' | 'out'
  at: number
  before: string
  after: string
}

interface Props {
  data: TimekeepingData
  card: EmployeeTimecard
  employee: SchedEmployee
  periodStart: string
  periodEnd: string
  periodId?: string
  /** Editing and resolving write to the platform; the employee tab shows the same card read-only. */
  editable: boolean
  /** What happened to the saved card (signed, reopened, ...), shown with the other changes. */
  extraLog?: Array<{ at: number; by: string; text: string }>
  onChanged: () => void
}

function lineKey(l: TimecardLine): string {
  return `${l.date}|${l.shiftId ?? l.inPunchId ?? l.outPunchId ?? 'x'}`
}

function scheduledLabel(l: TimecardLine): string {
  if (l.scheduledStart === null || l.scheduledEnd === null) return '—'
  const startMin = ((l.scheduledStart % 1440) + 1440) % 1440
  const endMin = ((l.scheduledEnd % 1440) + 1440) % 1440
  const type = shiftTypeOf({ startMin })
  return `${type} ${clockLabel(startMin)}–${clockLabel(endMin)}`
}

export function TimecardGrid({ data, card, employee, periodStart, periodEnd, periodId, editable, extraLog = [], onChanged }: Props) {
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<Pending | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const requests = data.adjustments.filter((a) => a.employeeId === employee.id && a.status === 'pending')
  const exceptionByKey = new Map(card.exceptions.map((e) => [e.key, e]))
  const holidays = new Map(data.settings.holidays.map((h) => [h.date, h]))
  const days: string[] = []
  for (let d = periodStart; d <= periodEnd; d = addDays(d, 1)) days.push(d)
  const weekOf = (d: string) => days.indexOf(d) / 7 | 0

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await work()
      onChanged()
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const commit = (l: TimecardLine, field: 'in' | 'out', draft: string) => {
    const key = `${lineKey(l)}:${field}`
    const original = clockText(field === 'in' ? l.clockIn : l.clockOut)
    if (draft.trim() === original) {
      setErrors((e) => ({ ...e, [key]: '' }))
      return
    }
    const minute = parseClockInput(draft)
    if (minute === null) {
      setErrors((e) => ({ ...e, [key]: 'Enter a time like 2:05 PM.' }))
      return
    }
    const target = resolveTargetMinute(l, field, minute, data.settings.maxShiftHours)
    if (!target.ok) {
      setErrors((e) => ({ ...e, [key]: target.error }))
      return
    }
    setErrors((e) => ({ ...e, [key]: '' }))
    setReason('')
    setPending({ line: l, field, at: target.at, before: original || 'blank', after: clockText(target.at) })
  }

  const savePending = () =>
    pending &&
    run(async () => {
      const p = pending
      const punchId = p.field === 'in' ? p.line.inPunchId : p.line.outPunchId
      await saveAdjustment({
        employeeId: employee.id,
        employeeName: employee.name,
        punchId,
        kind: punchId ? 'change' : 'add',
        newType: punchId ? undefined : p.field === 'in' ? 'in' : 'out',
        oldValue: p.before === 'blank' ? null : p.before,
        newTime: p.at,
        reason: reason.trim() || 'Corrected by manager',
        by: MANAGER,
      })
      setPending(null)
      setDrafts({})
    })

  const resolve = (e: TimeException, resolution: Parameters<typeof resolveException>[0]['resolution']) =>
    run(() => resolveException({ key: e.key, employeeId: employee.id, employeeName: employee.name, date: e.date, shiftId: e.shiftId, type: e.type, details: e.details, resolution, resolvedBy: MANAGER, periodId }))

  const log = [
    ...extraLog,
    ...data.adjustments
      .filter((a) => a.employeeId === employee.id && a.status === 'approved')
      .map((a) => ({ at: a.decidedAt ?? 0, text: `${a.kind === 'add' ? 'Added' : 'Changed'} a punch${a.oldValue ? ` from ${a.oldValue}` : ''} to ${a.newValue ?? ''}. Reason: ${a.reason || 'none given'}`, by: a.approvedBy ?? a.requestedBy })),
    ...data.resolutions
      .filter((r) => r.employeeId === employee.id)
      .map((r) => ({ at: r.resolvedAt ?? 0, text: `${r.type ? EXCEPTION_LABEL[r.type] : 'Exception'} on ${r.date.slice(5).replace('-', '/')}: ${RESOLUTION_LABEL[r.resolution]}`, by: r.resolvedBy })),
  ].sort((a, b) => b.at - a.at)

  const totals = orderedCodes(card.totals)

  return (
    <div class="tc-card">
      {card.isAgency && <p class="staff-attn staff-attn-info">Agency worker: hours are invoiced to the agency at the contract rate. Nothing here goes to payroll.</p>}

      {requests.length > 0 && (
        <div class="tc-requests">
          <b>Punch fixes {employee.name.split(' ')[0]} asked for</b>
          {requests.map((a) => (
            <div key={a.id} class="tc-request">
              <span>
                {a.kind === 'add' ? 'Add' : 'Change'} {a.newType ? NOUN[a.newType] : 'a punch'}
                {a.oldValue ? ` from ${a.oldValue}` : ''} to <b>{a.newTime !== null ? `${dateOfMinute(a.newTime).slice(5).replace('-', '/')} ${clockText(a.newTime)}` : '?'}</b>. Reason: {a.reason || 'none given'}
              </span>
              {editable ? (
                <span class="tc-request-actions">
                  <button type="button" class="staff-button staff-button-primary" disabled={busy} onClick={() => run(() => decideAdjustment(a, true, MANAGER))}>
                    Approve
                  </button>
                  <button type="button" class="staff-button" disabled={busy} onClick={() => run(() => decideAdjustment(a, false, MANAGER))}>
                    Deny
                  </button>
                </span>
              ) : (
                <span class="staff-muted">Waiting for a supervisor</span>
              )}
            </div>
          ))}
        </div>
      )}

      <div class="tc-wrap">
        <div class="tc-grid" role="table" aria-label={`Timecard for ${employee.name}`}>
          <div class="tc-row tc-head" role="row">
            {['Day', 'Scheduled', 'In', 'Out', 'Break', 'Paid h', 'Pay codes', 'Exceptions'].map((h) => (
              <div key={h} role="columnheader">
                {h}
              </div>
            ))}
          </div>
          {days.map((d, i) => {
            const lines = card.lines.filter((l) => l.date === d)
            const week = weekOf(d)
            const holiday = holidays.get(d)
            const weekStart = days[week * 7]
            return (
              <div key={d} role="rowgroup">
                {i % 7 === 0 && (
                  <div class="tc-weekhead">
                    Week of {weekStart.slice(5).replace('-', '/')} · {card.weeklyHours[weekStart] ?? 0} h worked
                  </div>
                )}
                {lines.length === 0 && (
                  <div class="tc-row tc-off" role="row">
                    <div class="tc-day">
                      <b>{DAY[dayOfWeek(d)]}</b> {d.slice(5).replace('-', '/')}
                    </div>
                    <div class="staff-muted">Off</div>
                  </div>
                )}
                {lines.map((l) => {
                  const key = lineKey(l)
                  const excs = l.exceptionKeys.map((k) => exceptionByKey.get(k)).filter((e): e is TimeException => !!e)
                  const canEdit = editable && l.kind !== 'leave' && !(l.kind === 'absent' && l.clockIn === null && l.shiftId === null)
                  const cell = (field: 'in' | 'out') => {
                    const value = clockText(field === 'in' ? l.clockIn : l.clockOut)
                    const k = `${key}:${field}`
                    const shownDraft = drafts[k] ?? value
                    const nextDay = field === 'out' && l.clockOut !== null && dateOfMinute(l.clockOut) !== l.date
                    if (!canEdit) {
                      return (
                        <div>
                          {value || '—'}
                          {nextDay && <span class="staff-sub"> +1</span>}
                        </div>
                      )
                    }
                    return (
                      <div class="tc-time">
                        <input
                          class="tc-input"
                          type="text"
                          value={shownDraft}
                          aria-label={`${field === 'in' ? 'Clock-in' : 'Clock-out'} for ${DAY[dayOfWeek(d)]} ${d.slice(5).replace('-', '/')}`}
                          onInput={(e) => setDrafts((x) => ({ ...x, [k]: (e.target as HTMLInputElement).value }))}
                          onBlur={(e) => commit(l, field, (e.target as HTMLInputElement).value)}
                          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                          disabled={busy}
                        />
                        {nextDay && <span class="staff-sub"> +1</span>}
                        {errors[k] && <span class="tc-error">{errors[k]}</span>}
                      </div>
                    )
                  }
                  return (
                    <div class={`tc-row${excs.some((e) => e.status === 'open') ? ' tc-row-bad' : ''}`} role="row" key={key}>
                      <div class="tc-day">
                        <b>{DAY[dayOfWeek(d)]}</b> {d.slice(5).replace('-', '/')}
                        {holiday && <span class="staff-chip staff-chip-info">{holiday.name} {holiday.multiplier}×</span>}
                      </div>
                      <div>{scheduledLabel(l)}</div>
                      {l.kind === 'leave' ? <div class="tc-span2 staff-muted">{l.codes.SICK ? 'Sick leave' : 'Paid time off'}</div> : l.kind === 'absent' && l.clockIn === null ? <div class="tc-span2 staff-muted">No punches</div> : <>{cell('in')}{cell('out')}</>}
                      <div>{l.breakMinutes > 0 ? `${l.breakMinutes} min` : '—'}</div>
                      <div>
                        <b>{l.kind === 'leave' ? (l.codes.SICK?.hours ?? l.codes.PTO?.hours ?? 0) : l.paidHours}</b>
                        {l.onTheClock && <span class="staff-chip staff-chip-ok">On the clock</span>}
                      </div>
                      <div class="staff-sub">{card.isAgency ? '' : codesText(l.codes) || '—'}</div>
                      <div class="tc-exc">
                        {excs.map((e) => (
                          <div key={e.key} class="tc-exc-item">
                            <span class={`staff-chip staff-chip-${e.status === 'open' ? 'high' : 'ok'}`} title={e.details}>
                              {EXCEPTION_LABEL[e.type]}
                              {e.status === 'resolved' && e.resolution ? `: ${RESOLUTION_LABEL[e.resolution]}` : ''}
                            </span>
                            {editable &&
                              e.status === 'open' &&
                              EXCEPTION_ACTIONS[e.type].map((a) => (
                                <button type="button" key={a.label} class="staff-button tc-small" disabled={busy} onClick={() => resolve(e, a.resolution)}>
                                  {a.label}
                                </button>
                              ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>

      {pending && (
        <div class="staff-attn staff-attn-warn tc-pending">
          <b>
            Change {DAY[dayOfWeek(pending.line.date)]} {pending.line.date.slice(5).replace('-', '/')} {pending.field === 'in' ? 'clock-in' : 'clock-out'} from {pending.before} to {pending.after}?
          </b>
          <span>The original punch stays on record; this saves a correction with your reason.</span>
          <span class="tc-actions">
            <input class="tc-reason" type="text" placeholder="Reason (for example: forgot to punch)" value={reason} onInput={(e) => setReason((e.target as HTMLInputElement).value)} aria-label="Reason for the change" />
            <button type="button" class="staff-button staff-button-primary" disabled={busy} onClick={savePending}>
              Save change
            </button>
            <button type="button" class="staff-button" disabled={busy} onClick={() => { setPending(null); setDrafts({}) }}>
              Cancel
            </button>
          </span>
        </div>
      )}
      {problem && <p class="staff-error">{problem}</p>}

      <div class="tc-totals" aria-label="Totals by pay code">
        {totals.length === 0 ? (
          <span class="staff-muted">No pay yet.</span>
        ) : (
          totals.map((t) => (
            <div key={t.code} class="tc-total">
              <span class="staff-sub">{CODE_LABEL[t.code]}</span>
              <b>
                {t.hours} h · {formatMoney(t.amount)}
              </b>
            </div>
          ))
        )}
        {!card.isAgency && (
          <div class="tc-total tc-total-gross">
            <span class="staff-sub">Gross pay</span>
            <b>{formatMoney(card.grossPay)}</b>
          </div>
        )}
      </div>

      <div class="staff-grid">
        <section class="staff-panel">
          <b>How this card is calculated</b>
          <p class="staff-note" style="margin: 6px 0 0">
            Paid time starts at the scheduled start; an early punch is not paid unless approved. Pay ends at the clock-out, but staying more than {data.settings.stayLateToleranceMin} minutes past the shift needs approval. Late beyond {data.settings.lateToleranceMin} minutes is paid from the clock-in. Unscheduled work pays nothing until approved. Breaks are taken out
            {data.settings.roundingMinutes > 0 ? `; pay is rounded to ${data.settings.roundingMinutes} minutes` : '; pay is exact to the minute'}. Hours over {data.settings.weeklyOtThresholdHours} in a week are overtime at {data.settings.otMultiplier}×. Evening, night and weekend premiums are by the hours actually worked. Holidays: {data.settings.holidays.map((h) => `${h.name} ${h.multiplier}×`).join(', ') || 'none'}. Edits never overwrite the original punch.
          </p>
        </section>
        <section class="staff-panel">
          <b>Change log</b>
          {log.length === 0 ? (
            <p class="staff-muted" style="margin: 6px 0 0">No changes yet.</p>
          ) : (
            <ul class="tc-log">
              {log.map((l, i) => (
                <li key={i}>
                  <b>{l.at ? minuteToPlatform(l.at) : ''}</b> · {l.text} · {l.by}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
