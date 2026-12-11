import { useEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { DEFAULT_NAME, DEFAULT_SUBTITLE, fetchBranding, fitSize, LOGO_MAX_SIDE, MAX_NAME, MAX_SUBTITLE, saveBranding, validateBranding } from '../lib/branding.ts'
import type { Branding, BrandingErrors, SavedBranding } from '../lib/branding.ts'
import { setBranding } from '../lib/brandingStore.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { DEFAULT_STATE_REPORT_HOURS, fetchCommunitySettings, saveCommunitySettings, settingErrors, settingInputs, SETTINGS } from '../lib/communitySettings.ts'
import type { SettingKey } from '../lib/communitySettings.ts'
import './staff.css'
import './rooms.css'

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

/** Shrinks a chosen picture so its longest side is LOGO_MAX_SIDE pixels, and returns it as a PNG data URL (keeps see-through backgrounds). */
async function readLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('That file could not be read as a picture. Choose a PNG, JPG, GIF, WebP or SVG file.'))
      el.src = url
    })
    // An SVG with no size of its own reports 0; give it a sensible one.
    const natural = { width: img.naturalWidth || 300, height: img.naturalHeight || 300 }
    const { width, height } = fitSize(natural.width, natural.height, LOGO_MAX_SIDE)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('This browser could not prepare the picture.')
    ctx.drawImage(img, 0, 0, width, height)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Settings: the community name, the line under it, and the logo shown at the top of the menu. */
export function Settings() {
  const [saved, setSaved] = useState<SavedBranding | null>(null)
  const [form, setForm] = useState<Branding>({ name: '', subtitle: '', logo: null })
  const [errors, setErrors] = useState<BrandingErrors>({})
  const [loadProblem, setLoadProblem] = useState<{ message: string; code?: string } | null>(null)
  const [signedOut, setSignedOut] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    fetchBranding()
      .then((b) => {
        if (cancelled) return
        setSaved(b)
        // Before anything is saved, start from what the menu shows now.
        setForm({ name: b.isSet ? b.name : '', subtitle: b.isSet ? b.subtitle : DEFAULT_SUBTITLE, logo: b.logo })
      })
      .catch((e: unknown) => {
        if (cancelled) return
        if (e instanceof GqlError && e.code === 'UNAUTHENTICATED') setSignedOut(true)
        else setLoadProblem({ message: e instanceof Error ? e.message : String(e) })
      })
    return () => {
      cancelled = true
    }
  }, [])

  const set = <K extends keyof Branding>(key: K, value: Branding[K]) => {
    setDone(false)
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  const chooseLogo = async (e: Event) => {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    setProblem(null)
    try {
      const data = await readLogo(file)
      set('logo', data)
      setErrors((prev) => ({ ...prev, logo: undefined }))
    } catch (err) {
      setErrors((prev) => ({ ...prev, logo: err instanceof Error ? err.message : String(err) }))
    }
  }

  const submit = async (e: Event) => {
    e.preventDefault()
    if (!saved) return
    setProblem(null)
    setDone(false)
    const found = validateBranding(form)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    try {
      const next = await saveBranding(saved, form)
      setSaved(next)
      setBranding(next)
      setDone(true)
    } catch (err) {
      if (err instanceof GqlError && err.code === 'UNAUTHENTICATED') setSignedOut(true)
      else if (err instanceof GqlError && err.code === 'CONCURRENT_MODIFICATION') setProblem('Someone else saved these settings while you were here. Reload the page to see their change, then try again.')
      else {
        const m = err instanceof Error ? err.message : String(err)
        setProblem(/permission|not allowed|access|forbidden/i.test(m) ? `${m} Saving settings needs permission to edit the dashboard settings in BlueStep (the Administration group).` : m)
      }
    } finally {
      setBusy(false)
    }
  }

  if (signedOut) {
    return (
      <div class="staff-page">
        <h1>Settings</h1>
        <SignInPrompt />
      </div>
    )
  }
  if (loadProblem) {
    return (
      <div class="staff-page">
        <h1>Settings</h1>
        <p class="staff-error">Could not load the settings: {loadProblem.message}</p>
      </div>
    )
  }
  if (!saved) {
    return (
      <div class="staff-page">
        <h1>Settings</h1>
        <p class="staff-muted">Loading settings…</p>
      </div>
    )
  }

  return (
    <div class="staff-page">
      <div class="staff-panel-head">
        <h1>Settings</h1>
      </div>

      <form class="add-staff" onSubmit={submit} noValidate>
        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Community name and logo</h2>
            <span class="staff-count">Shown at the top of the left menu</span>
          </div>
          <div class="add-grid">
            <Field label="Community name *" error={errors.name} hint={`Now showing ${saved.isSet ? saved.name : DEFAULT_NAME}.`}>
              <input type="text" maxLength={MAX_NAME} value={form.name} onInput={(e) => set('name', (e.target as HTMLInputElement).value)} />
            </Field>
            <Field label="Line under the name" error={errors.subtitle} hint="For example the types of care you offer. Leave blank for none.">
              <input type="text" maxLength={MAX_SUBTITLE} value={form.subtitle} onInput={(e) => set('subtitle', (e.target as HTMLInputElement).value)} />
            </Field>
          </div>

          <div class="settings-logo">
            <span class="staff-lbl">Logo</span>
            <div class="settings-logo-row">
              <span class="settings-logo-preview" aria-label="Logo preview">
                {form.logo ? <img src={form.logo} alt="" /> : <span>LOGO</span>}
              </span>
              <div class="room-actions">
                <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" onChange={chooseLogo} style="display:none" aria-label="Choose a logo file" />
                <button type="button" class="staff-button" onClick={() => fileInput.current?.click()}>
                  {form.logo ? 'Choose a different picture' : 'Choose a picture'}
                </button>
                {form.logo && (
                  <button type="button" class="staff-button" onClick={() => set('logo', null)}>
                    Remove logo
                  </button>
                )}
              </div>
            </div>
            {errors.logo ? <span class="add-error">{errors.logo}</span> : <span class="staff-sub">A PNG, JPG, GIF, WebP or SVG file. A square or wide logo with a plain or see-through background looks best. It is shrunk automatically.</span>}
          </div>
        </section>

        {problem && <p class="staff-error">{problem}</p>}
        {done && (
          <p class="staff-note" role="status">
            ✓ Saved. The menu on the left now shows your community name{form.logo ? ' and logo' : ''}.
          </p>
        )}

        <div class="add-actions">
          <button type="submit" class="staff-button staff-button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save settings'}
          </button>
        </div>
        <p class="staff-note">These settings are saved in BlueStep, so everyone who signs in to the dashboard sees the same name and logo. Only people in the Administration group can change them.</p>
      </form>

      <RulesAndGoals />
    </div>
  )
}

/** The state's incident-reporting deadline and the dashboard's goal lines (lib/communitySettings.ts). Saved on their own. */
function RulesAndGoals() {
  const [inputs, setInputs] = useState<Record<SettingKey, string> | null>(null)
  const [errors, setErrors] = useState<Partial<Record<SettingKey, string>>>({})
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchCommunitySettings()
      .then((s) => !cancelled && setInputs(settingInputs(s.values)))
      .catch((e: unknown) => !cancelled && setProblem(`Could not load these settings: ${e instanceof Error ? e.message : String(e)}`))
    return () => {
      cancelled = true
    }
  }, [])

  if (!inputs) return problem ? <p class="staff-error">{problem}</p> : null

  const set = (key: SettingKey, value: string) => {
    setDone(false)
    setInputs({ ...inputs, [key]: value })
  }

  const submit = async (e: Event) => {
    e.preventDefault()
    setProblem(null)
    setDone(false)
    const found = settingErrors(inputs)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    try {
      const saved = await saveCommunitySettings(inputs)
      setInputs(settingInputs(saved.values))
      setDone(true)
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err)
      setProblem(/permission|not allowed|access|forbidden/i.test(m) ? `${m} Saving settings needs permission to edit the dashboard settings in BlueStep (the Administration group).` : m)
    } finally {
      setBusy(false)
    }
  }

  const box = (key: SettingKey) => {
    const info = SETTINGS.find((x) => x.key === key)!
    return (
      <Field key={key} label={info.label} error={errors[key]} hint={info.hint}>
        <input type="text" inputMode={info.whole ? 'numeric' : 'decimal'} value={inputs[key]} onInput={(e) => set(key, (e.target as HTMLInputElement).value)} />
      </Field>
    )
  }

  return (
    <form class="add-staff" onSubmit={submit} noValidate>
      <section class="staff-panel">
        <div class="staff-panel-head">
          <h2>Incident reporting to the state</h2>
          <span class="staff-count">Used by Incidents and the Executive Dashboard</span>
        </div>
        <p class="staff-muted">Every state sets its own deadline for reporting a critical incident. Enter yours; until you do, the dashboard uses {DEFAULT_STATE_REPORT_HOURS} hours.</p>
        <div class="add-grid">
          {box('stateReportHours')}
          {box('writtenReportDays')}
        </div>
      </section>
      <section class="staff-panel">
        <div class="staff-panel-head">
          <h2>Dashboard goals</h2>
          <span class="staff-count">The targets the Executive Dashboard compares against</span>
        </div>
        <p class="staff-muted">Leave a box blank to show no goal for it.</p>
        <div class="add-grid">
          {box('occupancyBudget')}
          {box('medPassGoal')}
          {box('fallsGoal')}
          {box('careHoursBudget')}
          {box('overtimeGoal')}
        </div>
      </section>
      {problem && <p class="staff-error">{problem}</p>}
      {done && (
        <p class="staff-note" role="status">
          ✓ Saved.
        </p>
      )}
      <div class="add-actions">
        <button type="submit" class="staff-button staff-button-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save reporting and goals'}
        </button>
      </div>
    </form>
  )
}
