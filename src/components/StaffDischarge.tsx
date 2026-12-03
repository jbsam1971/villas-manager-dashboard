import { useState } from 'preact/hooks'
import { route } from 'preact-router'
import { dischargeStaff, reinstateStaff, validateDischarge } from '../lib/staffDischarge.ts'
import type { Employee } from '../lib/staff.ts'

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const isoOf = (d: Date | null): string | null => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null)

/** Discharge (or reinstate) a staff member from their record. Needs the Human Resources permission. */
export function StaffDischarge({ employee }: { employee: Employee }) {
  const [open, setOpen] = useState(false)
  const [lastDay, setLastDay] = useState(localToday())
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const discharged = employee.status === 'Terminated'
  const name = employee.preferredName ?? employee.firstName ?? employee.fullName

  const run = async (work: () => Promise<void>, after: () => void) => {
    setBusy(true)
    setProblem(null)
    try {
      await work()
      setOpen(false)
      after()
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      setProblem(/permission|not allowed|access|forbidden/i.test(m) ? `${m} This needs the Human Resources permission.` : m)
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button type="button" class="staff-button" onClick={() => setOpen(true)}>
        {discharged ? 'Reinstate…' : 'Discharge…'}
      </button>
    )
  }

  if (discharged) {
    return (
      <div class="sch-actions" role="group" aria-label="Reinstate">
        <span>
          Reinstate <b>{employee.fullName}</b> as active staff?
        </span>
        <button type="button" class="staff-button staff-button-primary" disabled={busy} onClick={() => run(() => reinstateStaff(employee.employmentEntry), () => route('/staff'))}>
          Yes, reinstate
        </button>
        <button type="button" class="staff-button" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
        {problem && <span class="staff-error">{problem}</span>}
      </div>
    )
  }

  const error = validateDischarge(lastDay, reason, isoOf(employee.hireDate))
  return (
    <div class="add-discharge" role="group" aria-label="Discharge">
      <b>Discharge {name}?</b>
      <span class="staff-sub">Their record is kept. They move to Discharged Staff and no longer appear on the schedule. Shifts already assigned to them stay on the schedule until you reassign them.</span>
      <label class="add-field">
        <span class="staff-lbl">Last day of employment</span>
        <input type="date" value={lastDay} onInput={(e) => setLastDay((e.target as HTMLInputElement).value)} />
      </label>
      <label class="add-field">
        <span class="staff-lbl">Reason for leaving</span>
        <input type="text" placeholder="For example, resigned, moved away, end of contract" value={reason} onInput={(e) => setReason((e.target as HTMLInputElement).value)} />
      </label>
      {error && reason !== '' && <span class="add-error">{error}</span>}
      {problem && <span class="staff-error">{problem}</span>}
      <span class="sch-actions">
        <button type="button" class="staff-button staff-button-primary" disabled={busy || error !== null} onClick={() => run(() => dischargeStaff(employee.employmentEntry, lastDay, reason), () => route('/staff/discharged'))}>
          Yes, discharge
        </button>
        <button type="button" class="staff-button" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </span>
    </div>
  )
}
