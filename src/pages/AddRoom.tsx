import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { Link, route } from 'preact-router'
import { setFlash } from '../lib/flash.ts'
import { fetchRooms } from '../lib/rooms.ts'
import { BLANK_ROOM, CLASSIFICATIONS, MAX_BEDS, validateNewRoom } from '../lib/roomRules.ts'
import type { NewRoom, RoomErrors } from '../lib/roomRules.ts'
import { createRoom, LogFailedError } from '../lib/roomWrite.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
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

/** Add New Room: name, beds, care type and market rate. A new room counts toward census and occupancy from the start. */
export function AddRoom() {
  const [form, setForm] = useState<NewRoom>({ ...BLANK_ROOM })
  const [errors, setErrors] = useState<RoomErrors>({})
  const [names, setNames] = useState<string[]>([])
  const [signedOut, setSignedOut] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [tried, setTried] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchRooms()
      .then((rooms) => !cancelled && setNames(rooms.map((r) => r.roomName)))
      .catch((e: unknown) => !cancelled && e instanceof GqlError && e.code === 'UNAUTHENTICATED' && setSignedOut(true))
    return () => {
      cancelled = true
    }
  }, [])

  const set = <K extends keyof NewRoom>(key: K, value: NewRoom[K]) => setForm((prev) => ({ ...prev, [key]: value }))
  useEffect(() => {
    if (tried) setErrors(validateNewRoom(form, names))
  }, [form, names, tried])

  const text = (key: 'name' | 'beds' | 'marketRate', inputMode?: 'numeric' | 'decimal') => <input type="text" inputMode={inputMode} value={form[key]} onInput={(e) => set(key, (e.target as HTMLInputElement).value)} />

  const submit = async (e: Event) => {
    e.preventDefault()
    setTried(true)
    setProblem(null)
    const found = validateNewRoom(form, names)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    try {
      await createRoom(form)
      setFlash(`Room ${form.name.trim()} was added.`)
      route('/rooms')
    } catch (err) {
      if (err instanceof GqlError && err.code === 'UNAUTHENTICATED') setSignedOut(true)
      else if (err instanceof LogFailedError) {
        setProblem(`${err.message} The room itself was added: open Rooms to find it. Do not add it again.`)
      } else setProblem(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (signedOut) {
    return (
      <div class="staff-page">
        <h1>Add New Room</h1>
        <SignInPrompt />
      </div>
    )
  }

  const err = (k: keyof NewRoom) => errors[k]
  return (
    <div class="staff-page">
      <div class="staff-crumbs">
        <Link href="/rooms">Rooms</Link>
        <span aria-hidden="true">/</span>
        <span>Add New Room</span>
      </div>
      <div class="staff-panel-head">
        <h1>Add New Room</h1>
      </div>

      <form class="add-staff" onSubmit={submit} noValidate>
        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>The room</h2>
            <span class="staff-count">Required fields are marked *</span>
          </div>
          <div class="add-grid">
            <Field label="Room name or number *" error={err('name')}>
              {text('name')}
            </Field>
            <Field label="Care type *" error={err('classification')}>
              <select value={form.classification} onChange={(e) => set('classification', (e.target as HTMLSelectElement).value)}>
                <option value="">Choose a care type</option>
                {CLASSIFICATIONS.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Number of beds *" error={err('beds')} hint={`1 to ${MAX_BEDS}. You can add or remove beds later.`}>
              {text('beds', 'numeric')}
            </Field>
            <Field label="Market rate per month" error={err('marketRate')} hint="What the room is listed at for a month, for example 4,500. You can add it later.">
              {text('marketRate', 'decimal')}
            </Field>
          </div>
          <Field label="Notes">
            <textarea value={form.notes} onInput={(e) => set('notes', (e.target as HTMLTextAreaElement).value)} />
          </Field>
          {err('allowDuplicate') && (
            <label class="add-dup">
              <input type="checkbox" checked={form.allowDuplicate} onChange={(e) => set('allowDuplicate', (e.target as HTMLInputElement).checked)} /> {err('allowDuplicate')}
            </label>
          )}
        </section>

        {tried && Object.keys(errors).length > 0 && <p class="staff-error">Please fix the highlighted fields above, then save again.</p>}
        {problem && <p class="staff-error">{problem}</p>}

        <div class="add-actions">
          <button type="submit" class="staff-button staff-button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save room'}
          </button>
          <Link href="/rooms" class="staff-button">
            Cancel
          </Link>
        </div>
        <p class="staff-note">A new room counts toward census and occupancy from today. The change is recorded in the room's history.</p>
      </form>
    </div>
  )
}
