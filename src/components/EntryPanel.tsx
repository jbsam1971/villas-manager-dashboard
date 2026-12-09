// A list of the entries on one form, to put inside a feature's own page: a title, a New Entry button, a date range (last 30 days
// to start with), a search box, and one row per entry with edit and delete. Used by the Huddle, Rooms, resident and staff pages.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { createEntry, loadEntries, loadOneEntry, MAX_ENTRIES } from '../lib/entries/entryData.ts'
import type { FormField, Loaded } from '../lib/entries/entryData.ts'
import { validateInputs, valuesToSend } from '../lib/entries/entryForm.ts'
import type { FormBox, Inputs } from '../lib/entries/entryForm.ts'
import {
  countText,
  entriesCsv,
  matchesSearch,
  momentText,
  presetRange,
  RANGE_CHOICES,
  rangeKeyFor,
  rangeLabel,
  sortEntries,
  validateRange,
} from '../lib/entries/entryLogic.ts'
import type { Entry, RangeKey, SortDir } from '../lib/entries/entryLogic.ts'
import type { EntrySource } from '../lib/entries/sources.ts'
import { resolveRecordId } from '../lib/entries/entryData.ts'
import { csvFileName } from '../lib/reports/format.ts'
import { toIso } from '../lib/roomRules.ts'
import '../pages/pastEntries.css'

/** The first look always covers the last 30 days, so a busy form never loads its whole history at once. */
export const DEFAULT_RANGE: Exclude<RangeKey, 'custom'> = '30d'
const SHOW_STEP = 100
const EXPAND_ALL_LIMIT = 150
const COLUMNS_SHOWN = 3

const localToday = (): string => toIso(new Date())

function download(name: string, text: string): void {
  const blob = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Finds the record (resident, staff member) an entry id belongs to, for lists inside a person's page. */
export function useRecordId(entryTopId: string | undefined): { recordId: string | null; failed: boolean } {
  const [recordId, setRecordId] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    setRecordId(null)
    setFailed(false)
    if (!entryTopId) return
    resolveRecordId(entryTopId)
      .then((r) => {
        if (!live) return
        if (r) setRecordId(r)
        else setFailed(true)
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [entryTopId])
  return { recordId, failed }
}

export interface EntryPanelProps {
  source: EntrySource
  /** The record to show entries for (a resident, a staff member). Leave out for community-wide forms. */
  recordId?: string
  /** Shown above the list; defaults to the form's name. */
  title?: string
  /** Narrows the loaded entries further (for example to one room). */
  where?: (e: Entry) => boolean
  /** Values to start a new entry with, by field name. */
  presets?: Record<string, string>
  /** An entry id from a link, opened (and found even outside the dates) when the list is first shown. */
  openId?: string
}

type LoadState = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'done'; data: Loaded }

const PencilIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
    <path d="M4 20l1-4L16.5 4.5a2 2 0 0 1 3 3L8 19z" />
    <path d="M14 7l3 3" />
  </svg>
)

const errorText = (e: unknown): string => {
  const m = e instanceof Error ? e.message : 'Something went wrong.'
  return /CONCURRENT_MODIFICATION/i.test(m) ? 'Someone else changed this entry while you had it open. Close it, then open it again to see their change.' : m
}

export function EntryPanel({ source, recordId, title, where, presets, openId }: EntryPanelProps) {
  const today = useMemo(localToday, [])
  const def = presetRange(DEFAULT_RANGE, today)
  const [from, setFrom] = useState(def.from)
  const [to, setTo] = useState(def.to)
  const [fromBox, setFromBox] = useState(def.from)
  const [toBox, setToBox] = useState(def.to)
  const [rangeError, setRangeError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<SortDir>('newest')
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  const [shownCount, setShownCount] = useState(SHOW_STEP)
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set(openId ? [openId] : []))
  const [expandAll, setExpandAll] = useState(false)
  const [linked, setLinked] = useState<Entry | null>(null)
  const [adding, setAdding] = useState(false)
  const [viewing, setViewing] = useState<Entry | null>(null)
  const [flash, setFlash] = useState('')
  const [tick, setTick] = useState(0)
  const ticket = useRef(0)

  useEffect(() => {
    const mine = ++ticket.current
    setState({ kind: 'loading' })
    setShownCount(SHOW_STEP)
    loadEntries(source, from, to, recordId)
      .then((data) => mine === ticket.current && setState({ kind: 'done', data }))
      .catch((e) => mine === ticket.current && setState({ kind: 'error', message: e instanceof Error ? e.message : 'The entries could not be loaded.' }))
  }, [source, from, to, recordId, tick])

  const loaded = state.kind === 'done' ? state.data : null
  useEffect(() => {
    if (!openId || !loaded) return
    if (loaded.entries.some((e) => e.id === openId)) return setLinked(null)
    let live = true
    loadOneEntry(source, openId)
      .then((e) => live && setLinked(e))
      .catch(() => live && setLinked(null))
    return () => {
      live = false
    }
  }, [openId, loaded, source])

  const chooseRange = (k: Exclude<RangeKey, 'custom'>) => {
    const r = presetRange(k, today)
    setFromBox(r.from)
    setToBox(r.to)
    setRangeError(null)
    setFrom(r.from)
    setTo(r.to)
  }
  const applyCustom = () => {
    const err = validateRange(fromBox, toBox)
    setRangeError(err)
    if (!err) {
      setFrom(fromBox)
      setTo(toBox)
    }
  }

  const entries = loaded?.entries ?? []
  const scoped = useMemo(() => (where ? entries.filter(where) : entries), [entries, where])
  const visible = useMemo(() => sortEntries(scoped.filter((e) => matchesSearch(e, q)), sort), [scoped, q, sort])
  const hasRecords = !recordId && scoped.some((e) => e.record)
  const activeKey = rangeKeyFor(from, to, today)
  const total = loaded?.total ?? 0
  const capped = !!loaded && !where && total > entries.length

  // The columns: the form's own summary fields, a few of them.
  const columns = useMemo(() => {
    if (!loaded) return [] as string[]
    const named = loaded.info.summaryNames.filter((n) => loaded.info.fields.some((f) => f.name === n && f.kind !== 'date'))
    if (named.length > 0) return named.slice(0, COLUMNS_SHOWN)
    const counts = new Map<string, number>()
    for (const e of scoped) for (const f of e.fields) if (f.text && f.kind !== 'date') counts.set(f.label, (counts.get(f.label) ?? 0) + 1)
    return loaded.info.fields.filter((f) => f.kind !== 'date' && counts.has(f.name)).slice(0, COLUMNS_SHOWN).map((f) => f.name)
  }, [loaded, scoped])

  const canNew = source.write === 'full' && (source.scope === 'community' || !!recordId)
  const readyToAdd = canNew && !!loaded
  const heading = title ?? source.label

  const toggle = (id: string) => {
    const next = new Set(openIds)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setOpenIds(next)
  }
  const detailsOpen = (id: string) => (expandAll && visible.length <= EXPAND_ALL_LIMIT) || openIds.has(id)

  const exportCsv = () => {
    if (!loaded) return
    const labels = loaded.info.fields.filter((f) => !/^(creation|modified) datetime$/i.test(f.name)).map((f) => f.name)
    download(csvFileName(heading, localToday()), entriesCsv(visible, labels))
  }

  const saved = (message: string) => {
    setAdding(false)
    setFlash(message)
    setTick((t) => t + 1)
  }

  return (
    <section class="staff-panel pe-panel" aria-label={heading}>
      <div class="pe-panel-head">
        <h2>{heading}</h2>
        <div class="pe-head-actions rpt-noprint">
          <button type="button" class="staff-button" disabled={!loaded || visible.length === 0} onClick={() => window.print()}>
            Print
          </button>
          <button type="button" class="staff-button" disabled={!loaded || visible.length === 0} onClick={exportCsv}>
            Export (CSV)
          </button>
          {source.newHref && (
            <Link class="staff-button" href={source.newHref.href}>
              {source.newHref.label}
            </Link>
          )}
          {canNew && (
            <button type="button" class="staff-button staff-button-primary" disabled={!readyToAdd} onClick={() => (setFlash(''), setViewing(null), setAdding(true))}>
              New Entry
            </button>
          )}
        </div>
      </div>

      <div class="pe-controls rpt-noprint">
        <div class="pe-dates">
          <span class="pe-dates-label">{source.dateMeaning}:</span>
          <div class="pe-presets" role="group" aria-label="Choose dates">
            {RANGE_CHOICES.map((c) => (
              <button key={c.key} type="button" class={`pe-preset${activeKey === c.key ? ' pe-preset-on' : ''}`} aria-pressed={activeKey === c.key} onClick={() => chooseRange(c.key)}>
                {c.label}
              </button>
            ))}
          </div>
          <div class="pe-custom">
            <label>
              <span>From</span>
              <input type="date" value={fromBox} max={toBox || undefined} onInput={(e) => setFromBox((e.target as HTMLInputElement).value)} />
            </label>
            <label>
              <span>To</span>
              <input type="date" value={toBox} min={fromBox || undefined} onInput={(e) => setToBox((e.target as HTMLInputElement).value)} />
            </label>
            <button type="button" class="staff-button" onClick={applyCustom}>
              Show these dates
            </button>
            <label class="pe-grow">
              <span>Search</span>
              <input type="search" placeholder="A name, a word from the notes…" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
            </label>
            <label>
              <span>Order</span>
              <select value={sort} onChange={(e) => setSort((e.target as HTMLSelectElement).value as SortDir)}>
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
            </label>
          </div>
          {rangeError && (
            <p class="staff-error" role="alert">
              {rangeError}
            </p>
          )}
          {activeKey === 'all' && <p class="staff-muted">All dates can take a while on a busy form. A shorter range loads faster.</p>}
        </div>
      </div>

      {flash && (
        <p class="pe-flash" role="status">
          {flash}
        </p>
      )}
      {adding && loaded && (
        <EntryForm
          key="new"
          source={source}
          fields={loaded.info.fields}
          recordId={recordId}
          presets={presets}
          dateFieldName={loaded.dateField?.name}
          today={today}
          onCancel={() => setAdding(false)}
          onSaved={saved}
        />
      )}

      {viewing && loaded && <EntryView key={viewing.id} source={source} fields={loaded.info.fields} entry={viewing} onClose={() => setViewing(null)} />}

      {state.kind === 'loading' && (
        <p class="staff-muted" role="status">
          Loading {heading.toLowerCase()} for {rangeLabel(from, to).toLowerCase()}…
        </p>
      )}
      {state.kind === 'error' && (
        <div role="alert">
          <p class="staff-error">{state.message}</p>
          <button type="button" class="staff-button" onClick={() => setTick((t) => t + 1)}>
            Try again
          </button>
        </div>
      )}

      {loaded && (
        <>
          <div class="pe-summaryline">
            <strong>{countText(visible.length)}</strong>
            <span class="pe-range"> · {rangeLabel(from, to)}</span>
            {q && <span class="pe-range"> · matching “{q}”</span>}
            {visible.length > 0 && visible.length <= EXPAND_ALL_LIMIT && (
              <label class="pe-expandall rpt-noprint">
                <input type="checkbox" checked={expandAll} onChange={(e) => setExpandAll((e.target as HTMLInputElement).checked)} /> Show full details for every entry
              </label>
            )}
          </div>

          {capped && (
            <p class="pe-warn" role="status">
              {total.toLocaleString('en-US')} entries match these dates. Showing the first {MAX_ENTRIES.toLocaleString('en-US')}. Choose fewer dates to see the rest.
            </p>
          )}

          {linked && (
            <div class="pe-linked">
              <p class="staff-muted">The entry you linked to is outside these dates:</p>
              <Rows entries={[linked]} columns={columns} hasRecords={hasRecords} source={source} detailsOpen={() => true} toggle={() => undefined} onView={(e) => (setAdding(false), setViewing(e))} />
            </div>
          )}

          {visible.length === 0 ? (
            <p class="staff-muted pe-empty">
              {scoped.length === 0 ? 'No entries found in these dates.' : 'No entry matches your search.'}{' '}
              {scoped.length === 0 && activeKey !== 'all' && (
                <button type="button" class="pe-linkbutton rpt-noprint" onClick={() => chooseRange('all')}>
                  Look at all dates
                </button>
              )}
            </p>
          ) : (
            <>
              <Rows
                entries={visible.slice(0, shownCount)}
                columns={columns}
                hasRecords={hasRecords}
                source={source}
                detailsOpen={detailsOpen}
                toggle={toggle}
                onView={(e) => (setFlash(''), setAdding(false), setViewing(e))}
              />
              {visible.length > shownCount && (
                <div class="pe-more rpt-noprint">
                  <button type="button" class="staff-button" onClick={() => setShownCount((n) => n + SHOW_STEP)}>
                    Show {Math.min(SHOW_STEP, visible.length - shownCount)} more ({(visible.length - shownCount).toLocaleString('en-US')} not shown yet)
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}

// ------------------------------------------------------------------ the rows

interface RowsProps {
  entries: Entry[]
  columns: string[]
  hasRecords: boolean
  source: EntrySource
  detailsOpen: (id: string) => boolean
  toggle: (id: string) => void
  onView: (e: Entry) => void
}

function Rows(p: RowsProps) {
  const cols = p.columns
  const gridCols = `140px ${p.hasRecords ? 'minmax(0,1fr) ' : ''}${cols.map(() => 'minmax(0,1fr)').join(' ')} 150px 40px`
  return (
    <div class="pe-table" role="table" aria-label="Entries">
      <div class="pe-tr pe-th" role="row" style={{ gridTemplateColumns: gridCols }}>
        <span role="columnheader">{p.source.dateMeaning}</span>
        {p.hasRecords && <span role="columnheader">For</span>}
        {cols.map((c) => (
          <span key={c} role="columnheader">
            {c}
          </span>
        ))}
        <span role="columnheader">Recorded by</span>
        <span role="columnheader" class="pe-icon-col rpt-noprint">View</span>
      </div>
      {p.entries.map((e) => {
        const open = p.detailsOpen(e.id)
        const when = e.dateIso ? new Date(`${e.dateIso}T00:00:00`).toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' }) : 'No date'
        const text = (label: string) => e.fields.find((f) => f.label === label)?.text ?? ''
        const filled = e.fields.filter((f) => f.text)
        return (
          <div key={e.id} class={`pe-entry${open ? ' pe-entry-open' : ''}`} role="rowgroup">
            <div class="pe-tr" role="row" style={{ gridTemplateColumns: gridCols }}>
              <button type="button" class="pe-open" aria-expanded={open} onClick={() => p.toggle(e.id)} title={open ? 'Hide details' : 'Show details'}>
                {when}
              </button>
              {p.hasRecords && <span class="pe-cell">{e.record}</span>}
              {cols.map((c) => (
                <span key={c} class="pe-cell">
                  {text(c)}
                </span>
              ))}
              <span class="pe-cell pe-muted">{e.createdBy}</span>
              <button type="button" class="pe-icon rpt-noprint" aria-label={`View the entry from ${when} (read only)`} title="View (read only)" onClick={() => p.onView(e)}>
                <PencilIcon />
              </button>
            </div>
            {open && (
              <div class="pe-detail">
                <dl class="pe-fields">
                  {filled.map((f) => (
                    <div key={f.label} class={`pe-fieldrow${f.kind === 'memo' ? ' pe-fieldrow-wide' : ''}`}>
                      <dt>{f.label}</dt>
                      <dd class={f.kind === 'memo' ? 'pe-memo' : undefined}>{f.text}</dd>
                    </div>
                  ))}
                </dl>
                <p class="pe-meta">
                  {e.createdBy ? `Recorded by ${e.createdBy}` : 'Recorded'}
                  {e.createdAt ? ` on ${momentText(e.createdAt)}` : ''}
                  {e.modifiedAt && e.modifiedAt !== e.createdAt ? ` · Last changed ${e.modifiedBy ? `by ${e.modifiedBy} ` : ''}on ${momentText(e.modifiedAt)}` : ''}
                </p>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ------------------------------------------------------------------ a saved entry, the whole form, read only

/** A saved entry shown as the form it was filled in on, every box locked. Saved entries cannot be changed. */
function EntryView({ source, fields, entry, onClose }: { source: EntrySource; fields: FormField[]; entry: Entry; onClose: () => void }) {
  const shown = fields.filter((f) => !/^(creation|modified) datetime$/i.test(f.name))
  const textOf = (name: string): string => entry.fields.find((x) => x.label === name)?.text ?? ''
  const what = source.label.toLowerCase().replace(/s$/, '')
  return (
    <form class="pe-form pe-view" aria-label="Saved entry (read only)" onSubmit={(e) => e.preventDefault()}>
      <h3>{`This ${what}`}</h3>
      <p class="pe-readonly" role="status">
        Read only. A saved entry cannot be changed.
      </p>
      <div class="pe-form-grid">
        {shown.map((f) => {
          const id = `pe-v-${f.id}`
          const wide = f.control === 'memo'
          const value = textOf(f.name)
          return (
            <div key={f.id} class={`pe-formrow${wide ? ' pe-formrow-wide' : ''}`}>
              {f.control === 'checkbox' ? (
                <label class="pe-check">
                  <input type="checkbox" checked={/^(yes|true|checked)$/i.test(value)} disabled /> {f.name}
                </label>
              ) : (
                <>
                  <label for={id}>{f.name}</label>
                  {wide ? <textarea id={id} rows={Math.min(8, Math.max(3, value.split('\n').length + 1))} value={value} readOnly /> : <input id={id} type="text" value={value} readOnly />}
                </>
              )}
            </div>
          )
        })}
      </div>
      <p class="pe-meta">
        {entry.createdBy ? `Recorded by ${entry.createdBy}` : 'Recorded'}
        {entry.createdAt ? ` on ${momentText(entry.createdAt)}` : ''}
        {entry.modifiedAt && entry.modifiedAt !== entry.createdAt ? ` · Last changed ${entry.modifiedBy ? `by ${entry.modifiedBy} ` : ''}on ${momentText(entry.modifiedAt)}` : ''}
      </p>
      <div class="pe-form-actions">
        <button type="button" class="staff-button staff-button-primary" onClick={onClose}>
          Close
        </button>
      </div>
    </form>
  )
}

// ------------------------------------------------------------------ the form for a new entry

interface FormProps {
  source: EntrySource
  fields: FormField[]
  recordId?: string
  presets?: Record<string, string>
  dateFieldName?: string
  today: string
  onCancel: () => void
  onSaved: (message: string) => void
}

function EntryForm({ source, fields, recordId, presets, dateFieldName, today, onCancel, onSaved }: FormProps) {
  const boxes: FormBox[] = useMemo(
    () =>
      fields
        .filter((f) => f.control && f.control !== 'multi' && f.control !== 'yesno' && !/^(creation|modified) datetime$/i.test(f.name))
        .map((f) => ({ id: f.id, name: f.name, control: f.control!, required: f.required, choices: f.choices })),
    [fields],
  )
  const initial: Inputs = useMemo(() => {
    const out: Inputs = {}
    for (const b of boxes) {
      if (presets?.[b.name] !== undefined) out[b.id] = presets[b.name]
      else if (b.control === 'checkbox') out[b.id] = false
      else if (b.control === 'date' && b.name === dateFieldName) out[b.id] = today
      else out[b.id] = ''
    }
    return out
  }, [boxes, presets, dateFieldName, today])
  const [inputs, setInputs] = useState<Inputs>(initial)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const set = (id: string, v: string | boolean) => setInputs((cur) => ({ ...cur, [id]: v }))

  const save = async (ev: Event) => {
    ev.preventDefault()
    const found = validateInputs(boxes, inputs)
    setProblems(found)
    if (Object.keys(found).length > 0) return setError('Please fix the highlighted boxes.')
    const values = valuesToSend(boxes, inputs)
    if (Object.keys(valuesToSend(boxes, inputs, initial)).length === 0) return setError('Nothing has been filled in yet.')
    setBusy(true)
    setError('')
    try {
      await createEntry(source.formId, values, recordId)
      onSaved('The new entry was saved.')
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <form class="pe-form" onSubmit={save} aria-label="New entry">
      <h3>{`New ${source.label.toLowerCase().replace(/s$/, '')}`}</h3>
      <div class="pe-form-grid">
        {boxes.map((b) => {
          const v = inputs[b.id]
          const id = `pe-f-${b.id}`
          const wide = b.control === 'memo'
          return (
            <div key={b.id} class={`pe-formrow${wide ? ' pe-formrow-wide' : ''}${problems[b.id] ? ' pe-formrow-bad' : ''}`}>
              {b.control === 'checkbox' ? (
                <label class="pe-check">
                  <input type="checkbox" checked={v === true} onChange={(e) => set(b.id, (e.target as HTMLInputElement).checked)} /> {b.name}
                </label>
              ) : (
                <>
                  <label for={id}>
                    {b.name}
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

// ------------------------------------------------------------------ a list that loads only when opened

/** A collapsed heading that shows the list (and loads it) only when opened, for pages that carry several lists. */
export function LazyEntryPanel(props: EntryPanelProps & { startOpen?: boolean }) {
  const [open, setOpen] = useState(!!props.startOpen)
  const heading = props.title ?? props.source.label
  if (open) return <EntryPanel {...props} />
  return (
    <section class="staff-panel pe-panel pe-lazy rpt-noprint" aria-label={heading}>
      <div class="pe-panel-head">
        <h2>{heading}</h2>
        <button type="button" class="staff-button" onClick={() => setOpen(true)}>
          Show past entries
        </button>
      </div>
    </section>
  )
}
