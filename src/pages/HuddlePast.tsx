// Every past huddle in one simple list: /huddle/past
// Each row says whether the huddle was finished and how many of its action items are still open. A row opens that day's whole huddle, read only.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { HuddleRange } from '../components/HuddleRange.tsx'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { presetRange, rangeLabel } from '../lib/entries/entryLogic.ts'
import { GqlError } from '../lib/gql.ts'
import { fetchActionItems, shortDay } from '../lib/huddle.ts'
import type { ActionItem, HuddleLog } from '../lib/huddle.ts'
import { actionsLink, HUDDLE_STATUS_KEYS, huddleHasStatus, huddleStatusCounts, raisedByDay } from '../lib/huddleActions.ts'
import type { HuddleStatusKey } from '../lib/huddleActions.ts'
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
  const [status, setStatus] = useState<HuddleStatusKey>('all')
  const [q, setQ] = useState('')
  const [state, setState] = useState<State>({ kind: 'loading' })
  // The action items only add a count to each row, so if they cannot be read the list still shows.
  const [items, setItems] = useState<ActionItem[] | null>(null)
  const ticket = useRef(0)

  useEffect(() => {
    const mine = ++ticket.current
    setState({ kind: 'loading' })
    fetchLogsBetween(from, to)
      .then((logs) => mine === ticket.current && setState({ kind: 'done', logs }))
      .catch((error: unknown) => mine === ticket.current && setState({ kind: 'error', error }))
  }, [from, to])

  useEffect(() => {
    let live = true
    fetchActionItems()
      .then((all) => live && setItems(all))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  const logs = state.kind === 'done' ? state.logs : []
  const searched = useMemo(() => logs.filter((l) => logMatches(l, q)), [logs, q])
  const counts = useMemo(() => huddleStatusCounts(searched), [searched])
  const shown = useMemo(() => searched.filter((l) => huddleHasStatus(l, status)).sort((a, b) => b.date.localeCompare(a.date)), [searched, status])
  const raised = useMemo(() => raisedByDay(items ?? []), [items])
  const statusLabel = HUDDLE_STATUS_KEYS.find((s) => s.key === status)?.label.toLowerCase() ?? ''

  return (
    <div class="staff-page hd-page">
      <header class="hd-head">
        <div>
          <span class="staff-muted hd-noprint">
            <Link href="/huddle">← Today’s huddle</Link>
          </span>
          <h1>Past huddles</h1>
          <p class="staff-muted">Every huddle held, whether it was finished, and how many of its action items are still open.</p>
        </div>
        <div class="hd-head-actions hd-noprint">
          <button type="button" class="staff-button" onClick={() => window.print()}>
            Print this list
          </button>
        </div>
      </header>

      <section class="staff-panel">
        <div class="pe-controls hd-noprint">
          <div class="pe-presets" role="group" aria-label="Show">
            {HUDDLE_STATUS_KEYS.map((s) => (
              <button key={s.key} type="button" class={`pe-preset${status === s.key ? ' pe-preset-on' : ''}`} aria-pressed={status === s.key} onClick={() => setStatus(s.key)}>
                {s.label}
                {state.kind === 'done' ? ` (${counts[s.key]})` : ''}
              </button>
            ))}
          </div>
          <HuddleRange
            label="Huddle date:"
            from={from}
            to={to}
            today={today}
            onChange={(f, t) => {
              setFrom(f)
              setTo(t)
            }}
          />
          <div class="pe-row">
            <label class="pe-field pe-field-grow">
              <span>Search</span>
              <input type="search" placeholder="A name, a word from the notes…" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
            </label>
          </div>
        </div>

        {state.kind === 'loading' && <p class="staff-muted">Loading past huddles…</p>}
        {state.kind === 'error' &&
          (state.error instanceof GqlError && state.error.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load the huddles: {state.error instanceof Error ? state.error.message : String(state.error)}</p>)}
        {state.kind === 'done' && (
          <>
            <p class="staff-muted hd-past-count" role="status">
              {shown.length === 0 ? 'No huddles' : `${shown.length} ${shown.length === 1 ? 'huddle' : 'huddles'}`} · {statusLabel} · {rangeLabel(from, to)}
              {q.trim() ? ` · matching “${q.trim()}”` : ''}
            </p>
            {shown.length > 0 && (
              <div class="hd-table-wrap">
              <table class="hd-table">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Led by</th>
                    <th scope="col">Status</th>
                    <th scope="col">Action items</th>
                    <th scope="col">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((l) => {
                    const c = raised.get(l.date)
                    return (
                      <tr key={l.id}>
                        <td>
                          <Link href={`/huddle/day/${l.date}`}>{shortDay(l.date)}</Link>
                        </td>
                        <td>{l.ledBy || '—'}</td>
                        <td>{l.finishedAt ? <span class="staff-chip staff-chip-ok">Finished {timeOfDay(l.finishedAt)}</span> : <span class="staff-chip staff-chip-warn">Not finished</span>}</td>
                        <td>
                          {items === null ? (
                            <span class="staff-muted">…</span>
                          ) : !c ? (
                            <span class="staff-muted">None raised</span>
                          ) : c.open === 0 ? (
                            <span class="staff-muted">{c.raised} raised · all done</span>
                          ) : (
                            <Link href={actionsLink(l.date)}>
                              {c.raised} raised · {c.open} still open
                            </Link>
                          )}
                        </td>
                        <td class="staff-muted">{l.notes ? snippet(l.notes) : l.staffInput ? snippet(l.staffInput) : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
