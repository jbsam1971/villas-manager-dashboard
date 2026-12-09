// Edit buttons for the cards on a resident's record. A card asks `useEditor(spec)` for its button (beside the title) and its panel
// (under the title); the panel lists what is saved, lets a person add, change or remove an entry, and tells the page to reload.

import { createContext } from 'preact'
import { useContext, useEffect, useMemo, useState } from 'preact/hooks'
import { createEntry, deleteEntry, updateEntry } from '../lib/entries/entryData.ts'
import type { FormInfo } from '../lib/entries/entryData.ts'
import { validateInputs, valuesToSend } from '../lib/entries/entryForm.ts'
import type { FormBox, Inputs } from '../lib/entries/entryForm.ts'
import type { Entry } from '../lib/entries/entryLogic.ts'
import { boxesFor, endInfo, endValues, entryTitle, errorText, loadRows, startingInputs, withAlsoSet } from '../lib/recordEdit.ts'
import { toIso } from '../lib/roomRules.ts'
import { usDate } from '../lib/entries/entryLogic.ts'
import { friendlyDates } from '../lib/dateText.ts'
import type { EditSpec, Rows } from '../lib/recordEdit.ts'
import '../pages/pastEntries.css'
import './recordEditor.css'

/** Who is being edited and how to refresh the page after a save. Not provided on pages that are read-only (former residents). */
export interface EditContextValue {
  recordId: string
  reload: () => void
}
export const EditContext = createContext<EditContextValue | null>(null)

/** The button and panel for one card. Both are null when this page cannot edit. */
export function useEditor(spec: EditSpec | undefined, label = 'Edit'): { button: preact.ComponentChildren; panel: preact.ComponentChildren } {
  const ctx = useContext(EditContext)
  const [open, setOpen] = useState(false)
  if (!spec || !ctx) return { button: null, panel: null }
  return {
    button: (
      <button type="button" class="rr-edit-btn rpt-noprint" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Close' : label}
      </button>
    ),
    panel: open ? <EditPanel spec={spec} ctx={ctx} onClose={() => setOpen(false)} /> : null,
  }
}

/** A card with a title, an optional Edit button beside it, and its editor opening under the title. */
export function EditableCard({ title, spec, label, extraClass, children }: { title: string; spec?: EditSpec; label?: string; extraClass?: string; children: preact.ComponentChildren }) {
  const ed = useEditor(spec, label)
  return (
    <div class={`resident-record-card resident-record-section-card${extraClass ? ` ${extraClass}` : ''}`}>
      <div class="rr-card-head">
        <h3>{title}</h3>
        {ed.button}
      </div>
      {ed.panel}
      {children}
    </div>
  )
}

type Mode ={ kind: 'list' } | { kind: 'form'; entry: Entry | null }
type Load = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'done'; data: Rows }

function EditPanel({ spec, ctx, onClose }: { spec: EditSpec; ctx: EditContextValue; onClose: () => void }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [mode, setMode] = useState<Mode>({ kind: 'list' })
  const [flash, setFlash] = useState('')
  const [tick, setTick] = useState(0)
  const [removing, setRemoving] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    loadRows(spec.formId, ctx.recordId)
      .then((data) => {
        if (!live) return
        setLoad({ kind: 'done', data })
        // One set of answers: go straight to it.
        if (!spec.multi && tick === 0) setMode({ kind: 'form', entry: data.rows[0] ?? null })
      })
      .catch((e: unknown) => live && setLoad({ kind: 'error', message: errorText(e) }))
    return () => {
      live = false
    }
  }, [spec.formId, ctx.recordId, tick])

  const saved = (message: string) => {
    setFlash(message)
    setMode({ kind: 'list' })
    setTick((t) => t + 1)
    ctx.reload()
    if (!spec.multi) onClose()
  }

  // Some entries cannot be deleted by the platform (an allergy can only be ended), so those are given an end date instead.
  const remove = async (e: Entry) => {
    setBusy(true)
    setError('')
    try {
      if (spec.endName) {
        const values = endValues((load as { data: Rows }).data.info, spec, usDate(toIso(new Date())))
        if (!values) throw new Error(`This ${spec.noun} cannot be ended from here.`)
        await updateEntry(e.id, values, e.version)
      } else await deleteEntry(e.id, e.version)
      setRemoving(null)
      saved(spec.endName ? `The ${spec.noun} was ended.` : `The ${spec.noun} was removed.`)
    } catch (err) {
      setError(errorText(err))
    }
    setBusy(false)
  }

  if (load.kind === 'loading') return <p class="staff-muted rr-edit-panel" role="status">Opening…</p>
  if (load.kind === 'error')
    return (
      <div class="rr-edit-panel" role="alert">
        <p class="staff-error">{load.message}</p>
        <button type="button" class="staff-button" onClick={() => (setLoad({ kind: 'loading' }), setTick((t) => t + 1))}>
          Try again
        </button>
      </div>
    )

  const { info, rows } = load.data
  const endedOn = (r: Entry): string => (spec.endName ? endInfo(info, r, spec.endName).endedOn : '')

  if (mode.kind === 'form') {
    return (
      <EditForm
        key={mode.entry?.id ?? 'new'}
        spec={spec}
        info={info}
        boxes={boxesFor(info, spec)}
        entry={mode.entry}
        recordId={ctx.recordId}
        onCancel={() => (spec.multi ? setMode({ kind: 'list' }) : onClose())}
        onSaved={saved}
      />
    )
  }

  return (
    <div class="rr-edit-panel">
      {flash && <p class="pe-flash" role="status">{flash}</p>}
      {rows.length === 0 ? (
        <p class="resident-record-empty">No {spec.noun} entries yet.</p>
      ) : (
        <ul class="rr-edit-list">
          {rows.map((r) => (
            <li key={r.id}>
              <span class="rr-edit-title">
                {entryTitle(r, spec.noun, spec.titleNames)}
                {endedOn(r) && <span class="rr-edit-ended"> · ended {friendlyDates(endedOn(r))}</span>}
              </span>
              {removing === r.id ? (
                <span class="rr-edit-confirm">
                  {spec.endName ? `End this ${spec.noun} as of today?` : `Remove this ${spec.noun}?`}{' '}
                  <button type="button" class="staff-button rr-danger" disabled={busy} onClick={() => remove(r)}>
                    {busy ? 'Saving…' : spec.endName ? 'Yes, end it' : 'Yes, remove it'}
                  </button>{' '}
                  <button type="button" class="staff-button" disabled={busy} onClick={() => setRemoving(null)}>
                    Keep it
                  </button>
                </span>
              ) : (
                <span class="rr-edit-actions">
                  <button type="button" class="staff-button" onClick={() => (setFlash(''), setMode({ kind: 'form', entry: r }))}>
                    Change
                  </button>
                  {!endedOn(r) && (
                    <button type="button" class="staff-button" onClick={() => (setError(''), setRemoving(r.id))}>
                      {spec.endName ? `End ${spec.noun}` : 'Remove'}
                    </button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p class="staff-error" role="alert">{error}</p>}
      <div class="pe-form-actions">
        <button type="button" class="staff-button staff-button-primary" onClick={() => (setFlash(''), setMode({ kind: 'form', entry: null }))}>
          Add {spec.noun}
        </button>
        <button type="button" class="staff-button" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}

interface FormProps {
  spec: EditSpec
  info: FormInfo
  boxes: FormBox[]
  entry: Entry | null
  recordId: string
  onCancel: () => void
  onSaved: (message: string) => void
}

function EditForm({ spec, info, boxes, entry, recordId, onCancel, onSaved }: FormProps) {
  const initial: Inputs = useMemo(() => startingInputs(boxes, entry), [boxes, entry])
  const [inputs, setInputs] = useState<Inputs>(initial)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (id: string, v: string | boolean | string[]) => setInputs((cur) => ({ ...cur, [id]: v }))

  const save = async (ev: Event) => {
    ev.preventDefault()
    const found = validateInputs(boxes, inputs)
    setProblems(found)
    if (Object.keys(found).length > 0) return setError('Please fix the highlighted boxes.')
    const values = valuesToSend(boxes, inputs, entry ? initial : undefined)
    if (Object.keys(values).length === 0) return setError(entry ? 'Nothing has been changed yet.' : 'Nothing has been filled in yet.')
    setBusy(true)
    setError('')
    try {
      const send = withAlsoSet(info, spec, boxes, values)
      if (entry) await updateEntry(entry.id, send, entry.version)
      else await createEntry(spec.formId, send, recordId)
      onSaved(entry ? `The ${spec.noun} was saved.` : `The new ${spec.noun} was saved.`)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <form class="pe-form rr-edit-form" onSubmit={save} aria-label={entry ? `Change ${spec.noun}` : `New ${spec.noun}`}>
      <div class="pe-form-grid">
        {boxes.map((b) => {
          const v = inputs[b.id]
          const id = `rr-e-${b.id}`
          const wide = b.control === 'memo'
          return (
            <div key={b.id} class={`pe-formrow${wide ? ' pe-formrow-wide' : ''}${problems[b.id] ? ' pe-formrow-bad' : ''}`}>
              {b.control === 'checkbox' ? (
                <label class="pe-check">
                  <input type="checkbox" checked={v === true} onChange={(e) => set(b.id, (e.target as HTMLInputElement).checked)} /> {b.label ?? b.name}
                </label>
              ) : (
                <>
                  <label for={id}>
                    {b.label ?? b.name}
                    {b.required && <span aria-hidden="true"> *</span>}
                  </label>
                  {b.control === 'memo' ? (
                    <textarea id={id} rows={3} value={String(v ?? '')} onInput={(e) => set(b.id, (e.target as HTMLTextAreaElement).value)} />
                  ) : b.control === 'select' ? (
                    <select id={id} value={String(v ?? '')} onChange={(e) => set(b.id, (e.target as HTMLSelectElement).value)}>
                      <option value="">—</option>
                      {b.choices.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  ) : b.control === 'multi' ? (
                    <div id={id} class="rr-multi" role="group" aria-label={b.name}>
                      {b.choices.map((c) => {
                        const on = Array.isArray(v) && v.includes(c.id)
                        return (
                          <label key={c.id} class="pe-check">
                            <input
                              type="checkbox"
                              checked={on}
                              onChange={(e) => {
                                const cur = Array.isArray(v) ? v : []
                                set(b.id, (e.target as HTMLInputElement).checked ? [...cur, c.id] : cur.filter((x) => x !== c.id))
                              }}
                            />{' '}
                            {c.label}
                          </label>
                        )
                      })}
                    </div>
                  ) : b.control === 'yesno' ? (
                    <select id={id} value={String(v ?? '')} onChange={(e) => set(b.id, (e.target as HTMLSelectElement).value)}>
                      <option value="">Not recorded</option>
                      <option value="yes">Yes</option>
                      <option value="no">No</option>
                    </select>
                  ) : (
                    <input
                      id={id}
                      {...({ type: b.control === 'date' ? 'date' : b.control === 'datetime' ? 'datetime-local' : b.control === 'time' ? 'time' : 'text' } as Record<string, string>)}
                      inputMode={b.control === 'number' || b.control === 'money' ? 'decimal' : undefined}
                      value={String(v ?? '')}
                      onInput={(e) => set(b.id, (e.target as HTMLInputElement).value)}
                    />
                  )}
                </>
              )}
              {problems[b.id] && <span class="add-error">{problems[b.id]}</span>}
            </div>
          )
        })}
      </div>
      {error && (
        <p class="staff-error" role="alert">
          {error}
        </p>
      )}
      <div class="pe-form-actions">
        <button type="submit" class="staff-button staff-button-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" class="staff-button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  )
}
