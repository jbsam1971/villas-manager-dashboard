import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { Link, route } from 'preact-router'
import { BLANK_RESIDENT, GENDERS, MARITAL_STATUSES, validateNewResident } from '../lib/addResident.ts'
import type { NewResident, ResidentErrors } from '../lib/addResident.ts'
import { GqlError } from '../lib/gql.ts'
import { fetchResidentLists } from '../lib/residentRecords.ts'
import { createResident, PartialResidentError } from '../lib/residentCreateData.ts'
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

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Add New Resident: name, personal details and the move-in. Saves a Resident record, its Resident Information and its first Admission. */
export function AddResident() {
  const [form, setForm] = useState<NewResident>({ ...BLANK_RESIDENT, admissionDate: localToday() })
  const [errors, setErrors] = useState<ResidentErrors>({})
  const [names, setNames] = useState<string[]>([])
  const [signedOut, setSignedOut] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [partial, setPartial] = useState<string | null>(null)
  const [tried, setTried] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchResidentLists()
      .then((l) => !cancelled && setNames([...l.active, ...l.former].map((r) => r.recordName)))
      .catch((e: unknown) => !cancelled && e instanceof GqlError && e.code === 'UNAUTHENTICATED' && setSignedOut(true))
    return () => {
      cancelled = true
    }
  }, [])

  // Each change builds on the latest values, and the checks re-run as you fix things.
  const set = <K extends keyof NewResident>(key: K, value: NewResident[K]) => setForm((prev) => ({ ...prev, [key]: value }))
  useEffect(() => {
    if (tried) setErrors(validateNewResident(form, names, localToday()))
  }, [form, names, tried])

  const text = (key: keyof NewResident, type: 'text' | 'date' | 'time' = 'text') => <input type={type as 'text'} value={String(form[key])} onInput={(e) => set(key, (e.target as HTMLInputElement).value as never)} />

  const submit = async (e: Event) => {
    e.preventDefault()
    setTried(true)
    setProblem(null)
    setPartial(null)
    const found = validateNewResident(form, names, localToday())
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    try {
      const { recordId } = await createResident(form)
      const lists = await fetchResidentLists()
      const made = [...lists.active, ...lists.former].find((r) => r.id === recordId)
      route(made ? `/residents/profile/${encodeURIComponent(made.recordId)}` : '/residents')
    } catch (err) {
      if (err instanceof PartialResidentError) setPartial(err.message)
      else if (err instanceof GqlError && err.code === 'UNAUTHENTICATED') setSignedOut(true)
      else setProblem(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (signedOut) {
    return (
      <div class="staff-page">
        <h1>Add New Resident</h1>
        <SignInPrompt />
      </div>
    )
  }

  const err = (k: keyof NewResident) => errors[k]
  return (
    <div class="staff-page">
      <div class="staff-crumbs">
        <Link href="/residents">Active Residents</Link>
        <span aria-hidden="true">/</span>
        <span>Add New Resident</span>
      </div>
      <div class="staff-panel-head">
        <h1>Add New Resident</h1>
      </div>

      <form class="add-staff" onSubmit={submit} noValidate>
        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Who is moving in</h2>
            <span class="staff-count">Required fields are marked *</span>
          </div>
          <div class="add-grid">
            <Field label="First name *" error={err('firstName')}>
              {text('firstName')}
            </Field>
            <Field label="Last name *" error={err('lastName')}>
              {text('lastName')}
            </Field>
            <Field label="Birth date" error={err('birthDate')}>
              {text('birthDate', 'date')}
            </Field>
            <Field label="Gender" error={err('gender')}>
              <select value={form.gender} onChange={(e) => set('gender', (e.target as HTMLSelectElement).value)}>
                <option value="">Not recorded</option>
                {GENDERS.map((g) => (
                  <option key={g.id} value={g.label}>
                    {g.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Marital status">
              <select value={form.maritalStatus} onChange={(e) => set('maritalStatus', (e.target as HTMLSelectElement).value)}>
                {MARITAL_STATUSES.map((m) => (
                  <option key={m} value={m}>
                    {m || 'Not recorded'}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Religious preference">{text('religion')}</Field>
            <Field label="Preferred hospital">{text('hospital')}</Field>
          </div>
          {err('allowDuplicate') && (
            <label class="add-dup">
              <input type="checkbox" checked={form.allowDuplicate} onChange={(e) => set('allowDuplicate', (e.target as HTMLInputElement).checked)} /> {err('allowDuplicate')}
            </label>
          )}
        </section>

        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Move-in</h2>
          </div>
          <div class="add-grid">
            <Field label="Move-in date *" error={err('admissionDate')}>
              {text('admissionDate', 'date')}
            </Field>
            <Field label="Time" error={err('admissionTime')}>
              {text('admissionTime', 'time')}
            </Field>
          </div>
        </section>

        {tried && Object.keys(errors).length > 0 && <p class="staff-error">Please fix the highlighted fields above, then save again.</p>}
        {problem && <p class="staff-error">{problem}</p>}
        {partial && (
          <p class="staff-error">
            {partial} Open <Link href="/residents">Active Residents</Link> to find the new record; do not add the person again.
          </p>
        )}

        <div class="add-actions">
          <button type="submit" class="staff-button staff-button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save resident'}
          </button>
          <Link href="/residents" class="staff-button">
            Cancel
          </Link>
        </div>
        <p class="staff-note">This creates the resident's record and their admission, and BlueStep makes them a resident. Room assignment, medications, diagnoses, contacts and billing are set up afterwards in BlueStep.</p>
      </form>
    </div>
  )
}
