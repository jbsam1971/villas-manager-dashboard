import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { Link, route } from 'preact-router'
import { BLANK_STAFF, EMPLOYMENT_TYPES, FLSA_CHOICES, POSITIONS, validateNewStaff } from '../lib/addStaff.ts'
import type { NewStaff, StaffErrors } from '../lib/addStaff.ts'
import { GqlError } from '../lib/gql.ts'
import { fetchEmployees } from '../lib/staff.ts'
import { createStaff, PartialStaffError } from '../lib/staffCreateData.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './staff.css'

function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ComponentChildren }) {
  return (
    <label class="add-field">
      <span class="staff-lbl">{label}</span>
      {children}
      {hint && !error && <span class="staff-sub">{hint}</span>}
      {error && <span class="add-error">{error}</span>}
    </label>
  )
}

/** Add New Staff: the person's name, job and contact details. Saves a Staff record and its Employment Information. */
export function AddStaff() {
  const [form, setForm] = useState<NewStaff>({ ...BLANK_STAFF })
  const [errors, setErrors] = useState<StaffErrors>({})
  const [names, setNames] = useState<string[]>([])
  const [signedOut, setSignedOut] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [partial, setPartial] = useState<string | null>(null)
  const [tried, setTried] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchEmployees()
      .then((all) => !cancelled && setNames(all.map((e) => e.fullName)))
      .catch((e: unknown) => !cancelled && e instanceof GqlError && e.code === 'UNAUTHENTICATED' && setSignedOut(true))
    return () => {
      cancelled = true
    }
  }, [])

  // Each change builds on the latest values (several can arrive at once, for example from autofill), and the checks re-run as you fix things.
  const set = <K extends keyof NewStaff>(key: K, value: NewStaff[K]) => setForm((prev) => ({ ...prev, [key]: value }))
  useEffect(() => {
    if (tried) setErrors(validateNewStaff(form, names))
  }, [form, names, tried])
  const text = (key: keyof NewStaff, type: 'text' | 'email' | 'tel' | 'date' = 'text') => (
    <input type={type as 'text'} value={String(form[key])} onInput={(e) => set(key, (e.target as HTMLInputElement).value as never)} />
  )

  const submit = async (e: Event) => {
    e.preventDefault()
    setTried(true)
    setProblem(null)
    setPartial(null)
    const found = validateNewStaff(form, names)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    try {
      const { staffRecordId } = await createStaff(form)
      // Open the new person's record (it is addressed by its base entry id, so look it up).
      const all = await fetchEmployees()
      const made = all.find((x) => x.staffRecordId === staffRecordId)
      route(made ? `/staff/${encodeURIComponent(made.recordId)}` : '/staff')
    } catch (err) {
      if (err instanceof PartialStaffError) setPartial(err.message)
      else if (err instanceof GqlError && err.code === 'UNAUTHENTICATED') setSignedOut(true)
      else {
        const m = err instanceof Error ? err.message : String(err)
        setProblem(/permission|not allowed|access|forbidden/i.test(m) ? `${m} Adding staff needs the Human Resources permission.` : m)
      }
    } finally {
      setBusy(false)
    }
  }

  if (signedOut) {
    return (
      <div class="staff-page">
        <h1>Add New Staff</h1>
        <SignInPrompt />
      </div>
    )
  }

  const err = (k: keyof NewStaff) => errors[k]
  return (
    <div class="staff-page">
      <div class="staff-crumbs">
        <Link href="/staff">Active Staff</Link>
        <span aria-hidden="true">/</span>
        <span>Add New Staff</span>
      </div>
      <div class="staff-panel-head">
        <h1>Add New Staff</h1>
      </div>

      <form class="add-staff" onSubmit={submit} noValidate>
        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Who is joining</h2>
            <span class="staff-count">Required fields are marked *</span>
          </div>
          <div class="add-grid">
            <Field label="First name *" error={err('firstName')}>
              {text('firstName')}
            </Field>
            <Field label="Last name *" error={err('lastName')}>
              {text('lastName')}
            </Field>
            <Field label="Email" error={err('email')}>
              {text('email', 'email')}
            </Field>
            <Field label="Mobile phone" error={err('mobilePhone')} hint="Used for shift texts.">
              {text('mobilePhone', 'tel')}
            </Field>
          </div>
          {err('allowDuplicate') && (
            <label class="add-dup">
              <input type="checkbox" checked={form.allowDuplicate} onChange={(e) => set('allowDuplicate', (e.target as HTMLInputElement).checked)} /> {err('allowDuplicate')}
            </label>
          )}
        </section>

        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Job</h2>
          </div>
          <div class="add-grid">
            <Field label="Position *" error={err('position')}>
              <select value={form.position} onChange={(e) => set('position', (e.target as HTMLSelectElement).value)}>
                <option value="">Choose a position</option>
                {POSITIONS.map((p) => (
                  <option key={p.id} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Employment type *" error={err('employmentType')}>
              <select value={form.employmentType} onChange={(e) => set('employmentType', (e.target as HTMLSelectElement).value)}>
                {EMPLOYMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Hire date *" error={err('hireDate')}>
              {text('hireDate', 'date')}
            </Field>
            <Field label="Hourly rate" error={err('hourlyRate')} hint="Dollars per hour, for example 22.50.">
              {text('hourlyRate')}
            </Field>
            <Field label="Pay type">
              <select value={form.flsa} onChange={(e) => set('flsa', (e.target as HTMLSelectElement).value)}>
                {FLSA_CHOICES.map((f) => (
                  <option key={f.id} value={f.label}>
                    {f.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Department">{text('department')}</Field>
            <Field label="Reports to">{text('supervisor')}</Field>
            <Field label="Payroll ID">{text('payrollId')}</Field>
          </div>
          <label class="add-check">
            <input type="checkbox" checked={form.onSchedule} onChange={(e) => set('onSchedule', (e.target as HTMLInputElement).checked)} /> Put this person on the staffing schedule
          </label>
        </section>

        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Emergency contact</h2>
          </div>
          <div class="add-grid">
            <Field label="Name">{text('emergencyName')}</Field>
            <Field label="Relationship">{text('emergencyRelationship')}</Field>
            <Field label="Phone" error={err('emergencyPhone')}>
              {text('emergencyPhone', 'tel')}
            </Field>
          </div>
        </section>

        {tried && Object.keys(errors).length > 0 && <p class="staff-error">Please fix the highlighted fields above, then save again.</p>}
        {problem && <p class="staff-error">{problem}</p>}
        {partial && (
          <p class="staff-error">
            {partial} Open <Link href="/staff">Active Staff</Link> to find the new record and finish it there; do not add the person again.
          </p>
        )}

        <div class="add-actions">
          <button type="submit" class="staff-button staff-button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save staff member'}
          </button>
          <Link href="/staff" class="staff-button">
            Cancel
          </Link>
        </div>
        <p class="staff-note">This creates the person's staff record. Pay history, credentials, onboarding and documents are added from their record afterwards. Adding staff needs the Human Resources permission.</p>
      </form>
    </div>
  )
}
