// Every past huddle in one simple list: /huddle/past. Each row opens that day's whole huddle, read only.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { presetRange, rangeKeyFor, rangeLabel, RANGE_CHOICES, validateRange } from '../lib/entries/entryLogic.ts'
import type { RangeKey } from '../lib/entries/entryLogic.ts'
import { GqlError } from '../lib/gql.ts'
import { shortDay } from '../lib/huddle.ts'
import type { HuddleLog } from '../lib/huddle.ts'
import { fetchLogsBetween, logMatches, timeOfDay } from '../lib/huddleRecord.ts'
import { toIso } from '../lib/roomRules.ts'
import './staff.css'
import './huddle.css'
import './pastEntries.css'

const DEFAULT_RANGE = '30d'

const snippet = (s: string): string => (s.length > 140 ? `${s.slice(0, 137)}…` : s)

type State = { kind: 'loading' } | { kind: 'error'; error: unknown } | { kind: 'done'; logs: HuddleLog[] }

export function HuddlePast(_props: { path?: string }) {
  const today = useMemo(() => toIso(new Date()), [])
  const def = presetRange(DEFAULT_RANGE, today)
  const [from, setFrom] = useState(def.from)
  const [to, setTo] = useState(def.to)
  const [fromBox, setFromBox] = useState(def.from)
  const [toBox, setToBox] = useState(def.to)
  const [rangeError, setRangeError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [state, setState] = useState<State>({ kind: 'loading' })
  const ticket = useRef(0)

  useEffect(() => {
    const mine = ++ticket.current
    setState({ kind: 'loading' })
    fetchLogsBetween(from, to)
      .then((logs) => mine === ticket.current && setState({ kind: 'done', logs }))
      .catch((error: unknown) => mine === ticket.current && setState({ kind: 'error', error }))
  }, [from, to])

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

  const activeKey = rangeKeyFor(from, to, today)
  const logs = state.kind === 'done' ? state.logs : []
  const shown = useMemo(() => logs.filter((l) => logMatches(l, q)).sort((a, b) => b.date.localeCompare(a.date)), [logs, q])

  return (
    <div class="staff-page hd-page">
      <header class="hd-head">
        <div>
          <span class="staff-muted">
            <Link href="/huddle">← Today’s huddle</Link>
          </span>
          <h1>Past huddles</h1>
        </div>
      </header>

      <section class="staff-panel">
        <div class="pe-controls">
          <div class="pe-dates">
            <span class="pe-dates-label">Huddle date:</span>
            <div class="pe-presets" role="group" aria-label="Choose dates">
              {RANGE_CHOICES.filter((c) => c.key !== 'today' && c.key !== 'yesterday').map((c) => (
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
            </div>
            {rangeError && <p class="staff-error">{rangeError}</p>}
          </div>
        </div>

        {state.kind === 'loading' && <p class="staff-muted">Loading past huddles…</p>}
        {state.kind === 'error' &&
          (state.error instanceof GqlError && state.error.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load the huddles: {state.error instanceof Error ? state.error.message : String(state.error)}</p>)}
        {state.kind === 'done' && (
          <>
            <p class="staff-muted hd-past-count" role="status">
              {shown.length === 0 ? 'No huddles' : `${shown.length} ${shown.length === 1 ? 'huddle' : 'huddles'}`} · {rangeLabel(from, to)}
              {q.trim() ? ` · matching “${q.trim()}”` : ''}
            </p>
            {shown.length > 0 && (
              <table class="staff-table hd-past-table">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Led by</th>
                    <th scope="col">Status</th>
                    <th scope="col">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((l) => (
                    <tr key={l.id}>
                      <td>
                        <Link href={`/huddle/day/${l.date}`}>{shortDay(l.date)}</Link>
                      </td>
                      <td>{l.ledBy || '—'}</td>
                      <td>{l.finishedAt ? <span class="staff-chip staff-chip-ok">Finished {timeOfDay(l.finishedAt)}</span> : <span class="staff-chip staff-chip-warn">Not finished</span>}</td>
                      <td class="staff-muted">{l.notes ? snippet(l.notes) : l.staffInput ? snippet(l.staffInput) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </section>
    </div>
  )
}
