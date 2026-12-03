import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { Link, route } from 'preact-router'
import { BLANK_PROVIDER, PROVIDER_TYPES, validateNewProvider } from '../lib/addProvider.ts'
import type { NewProvider, ProviderErrors } from '../lib/addProvider.ts'
import { GqlError } from '../lib/gql.ts'
import { createProvider, PartialProviderError } from '../lib/providerCreateData.ts'
import { fetchProviderLists } from '../lib/providerRecords.ts'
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

/** Add New Provider: name, type, practice and contact details. Saves a Provider record with its Provider Information and Contact Information. */
export function AddProvider() {
  const [form, setForm] = useState<NewProvider>({ ...BLANK_PROVIDER })
  const [errors, setErrors] = useState<ProviderErrors>({})
  const [names, setNames] = useState<string[]>([])
  const [signedOut, setSignedOut] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [partial, setPartial] = useState<string | null>(null)
  const [tried, setTried] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchProviderLists()
      .then((l) => !cancelled && setNames([...l.active, ...l.former].map((p) => p.recordName)))
      .catch((e: unknown) => !cancelled && e instanceof GqlError && e.code === 'UNAUTHENTICATED' && setSignedOut(true))
    return () => {
      cancelled = true
    }
  }, [])

  // Each change builds on the latest values, and the checks re-run as you fix things.
  const set = <K extends keyof NewProvider>(key: K, value: NewProvider[K]) => setForm((prev) => ({ ...prev, [key]: value }))
  useEffect(() => {
    if (tried) setErrors(validateNewProvider(form, names))
  }, [form, names, tried])

  const text = (key: keyof NewProvider, type: 'text' | 'email' | 'tel' = 'text') => <input type={type as 'text'} value={String(form[key])} onInput={(e) => set(key, (e.target as HTMLInputElement).value as never)} />

  const submit = async (e: Event) => {
    e.preventDefault()
    setTried(true)
    setProblem(null)
    setPartial(null)
    const found = validateNewProvider(form, names)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    try {
      const { recordId } = await createProvider(form)
      const lists = await fetchProviderLists()
      const made = [...lists.active, ...lists.former].find((p) => p.id === recordId)
      route(made ? `/providers/${encodeURIComponent(made.recordId)}` : '/providers')
    } catch (err) {
      if (err instanceof PartialProviderError) setPartial(err.message)
      else if (err instanceof GqlError && err.code === 'UNAUTHENTICATED') setSignedOut(true)
      else setProblem(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (signedOut) {
    return (
      <div class="staff-page">
        <h1>Add New Provider</h1>
        <SignInPrompt />
      </div>
    )
  }

  const err = (k: keyof NewProvider) => errors[k]
  return (
    <div class="staff-page">
      <div class="staff-crumbs">
        <Link href="/providers">Active Providers</Link>
        <span aria-hidden="true">/</span>
        <span>Add New Provider</span>
      </div>
      <div class="staff-panel-head">
        <h1>Add New Provider</h1>
      </div>

      <form class="add-staff" onSubmit={submit} noValidate>
        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Who</h2>
            <span class="staff-count">Required fields are marked *</span>
          </div>
          <div class="add-grid">
            <Field label="First name *" error={err('firstName')} hint='For a practice or pharmacy you can use "Dr" or the contact person.'>
              {text('firstName')}
            </Field>
            <Field label="Last name or practice name *" error={err('lastName')}>
              {text('lastName')}
            </Field>
            <Field label="Provider type *" error={err('providerType')}>
              <select value={form.providerType} onChange={(e) => set('providerType', (e.target as HTMLSelectElement).value)}>
                <option value="">Choose a type</option>
                {PROVIDER_TYPES.map((t) => (
                  <option key={t.id} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Practice, clinic or pharmacy">{text('organization')}</Field>
            <Field label="NPI number" error={err('npi')} hint="10 digits.">
              {text('npi')}
            </Field>
            <Field label="DEA number" error={err('dea')} hint="Two letters and seven digits.">
              {text('dea')}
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
            <h2>Contact</h2>
          </div>
          <div class="add-grid">
            <Field label="Phone" error={err('workPhone')}>
              {text('workPhone', 'tel')}
            </Field>
            <Field label="Cell phone" error={err('cellPhone')}>
              {text('cellPhone', 'tel')}
            </Field>
            <Field label="Fax" error={err('fax')}>
              {text('fax', 'tel')}
            </Field>
            <Field label="Email" error={err('email')}>
              {text('email', 'email')}
            </Field>
            <Field label="Street address">{text('address')}</Field>
            <Field label="City">{text('city')}</Field>
            <Field label="State" error={err('state')}>
              {text('state')}
            </Field>
            <Field label="Zip code" error={err('zip')}>
              {text('zip')}
            </Field>
          </div>
        </section>

        {tried && Object.keys(errors).length > 0 && <p class="staff-error">Please fix the highlighted fields above, then save again.</p>}
        {problem && <p class="staff-error">{problem}</p>}
        {partial && (
          <p class="staff-error">
            {partial} Open <Link href="/providers">Active Providers</Link> to find the new record; do not add the provider again.
          </p>
        )}

        <div class="add-actions">
          <button type="submit" class="staff-button staff-button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save provider'}
          </button>
          <Link href="/providers" class="staff-button">
            Cancel
          </Link>
        </div>
        <p class="staff-note">The provider starts as active. Linking them to residents' care teams is done on each resident's record in BlueStep.</p>
      </form>
    </div>
  )
}
