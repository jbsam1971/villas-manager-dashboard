import { useState } from 'preact/hooks'
import { shiftLabel } from '../lib/scheduling/sms.ts'
import type { Shift } from '../lib/scheduling/types.ts'
import type { ScheduleData } from '../lib/scheduleData.ts'
import { recordCallOff } from '../lib/scheduleShiftOps.ts'
import { formatMoney } from '../lib/formData.ts'

const REASONS = ['Sick', 'Family emergency', 'Transportation', 'Other']

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

interface Props {
  data: ScheduleData
  shift: Shift
  cost: number | null
  onClose: () => void
  /** Called with the new open shift's id once a call-off is recorded. */
  onCalledOff: (openShiftId: string) => void
  /** Whether the shift may still be moved (it has not started). */
  canMove: boolean
  /** Asks the schedule to move this shift to a person and day (the same path as dragging it). */
  onMove: (employeeId: string, date: string) => void
}

/** Details of a scheduled shift, and the call-off button. A call-off turns the hours into an open shift to fill. */
export function ShiftDetailPanel({ data, shift, cost, onClose, onCalledOff, canMove, onMove }: Props) {
  const [moveTo, setMoveTo] = useState(shift.employeeId ?? '')
  const [moveDate, setMoveDate] = useState(shift.date)
  const [reason, setReason] = useState(REASONS[0])
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const person = data.employees.find((e) => e.id === shift.employeeId)
  const name = person?.name ?? data.meta[shift.id]?.employeeName ?? 'Someone'
  const canCallOff = shift.employeeId !== null && (shift.status === 'scheduled' || shift.status === 'filled')

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await recordCallOff(shift.id, { reportedBy: 'Manager', reason, today: localToday(), employeeName: (id) => data.employees.find((e) => e.id === id)?.name ?? id })
      onCalledOff(result.openShiftId)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }

  const statusLabel = shift.status === 'called_off' ? 'Called off' : shift.status === 'pto' ? 'Time off' : shift.status === 'filled' ? 'Picked up (filled)' : shift.status === 'scheduled' ? 'Scheduled' : shift.status

  return (
    <section class="staff-panel sch-fill" aria-label="Shift details">
      <div class="staff-panel-head">
        <div>
          <h2>Shift details</h2>
          <span class="staff-muted">{shiftLabel(shift)}</span>
        </div>
        <button type="button" class="staff-button" onClick={onClose}>
          Close
        </button>
      </div>
      <dl class="staff-kv">
        <dt>Person</dt>
        <dd>{name}</dd>
        <dt>Status</dt>
        <dd>{statusLabel}</dd>
        {shift.differentialTypes.length > 0 && (
          <>
            <dt>Differentials</dt>
            <dd>{shift.differentialTypes.join(', ')}</dd>
          </>
        )}
        {cost !== null && data.ratesAvailable && (
          <>
            <dt>Cost of this shift</dt>
            <dd>{formatMoney(cost)}</dd>
          </>
        )}
        {data.meta[shift.id]?.notes && (
          <>
            <dt>Notes</dt>
            <dd>{data.meta[shift.id].notes}</dd>
          </>
        )}
      </dl>

      {canMove && shift.employeeId !== null && (
        <div class="sch-actions sch-moveform">
          <b>Move or reassign</b>
          <label class="staff-sub" for="move-person">
            Person
          </label>
          <select id="move-person" value={moveTo} onChange={(e) => setMoveTo((e.target as HTMLSelectElement).value)} style="min-height: 44px">
            {data.employees
              .filter((e) => e.status === 'Active' || e.id === shift.employeeId)
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
          </select>
          <label class="staff-sub" for="move-date">
            Day
          </label>
          <input id="move-date" type="date" value={moveDate} onInput={(e) => setMoveDate((e.target as HTMLInputElement).value)} style="min-height: 44px" />
          <button type="button" class="staff-button" disabled={!moveTo || !moveDate || (moveTo === shift.employeeId && moveDate === shift.date)} onClick={() => onMove(moveTo, moveDate)}>
            Move it
          </button>
        </div>
      )}
      {canCallOff && !confirming && (
        <div class="sch-actions">
          <label class="staff-sub" for="calloff-reason">
            Reason
          </label>
          <select id="calloff-reason" value={reason} onChange={(e) => setReason((e.target as HTMLSelectElement).value)} style="min-height: 44px">
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <button type="button" class="staff-button" onClick={() => setConfirming(true)}>
            Record call-off
          </button>
        </div>
      )}
      {canCallOff && confirming && (
        <p class="staff-attn staff-attn-warn">
          <b>Record that {name} is not coming?</b>
          <span>The shift is marked called off and the same hours become an open shift to fill. Reason: {reason}.</span>
          <span class="sch-actions">
            <button type="button" class="staff-button staff-button-primary" disabled={busy} onClick={submit}>
              Yes, record it
            </button>
            <button type="button" class="staff-button" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </span>
        </p>
      )}
      {error && <p class="staff-error">{error}</p>}
    </section>
  )
}
