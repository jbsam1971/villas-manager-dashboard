// Morning Huddle action items as a date range report: /huddle/actions
// What is still outstanding, who owns it, and a box to select to mark it done. Done items stay here as the record.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { HuddleRange } from '../components/HuddleRange.tsx'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { rangeLabel } from '../lib/entries/entryLogic.ts'
import { GqlError } from '../lib/gql.ts'
import { fetchActionItems, itemStatus, setItemDone, shortDay, STATUS_TEXT } from '../lib/huddle.ts'
import type { ActionItem } from '../lib/huddle.ts'
import { BLANK_FILTER, inScope, listItems, ownersOf, parseActionsQuery, STATUS_KEYS, statusCounts } from '../lib/huddleActions.ts'
import type { ActionFilter } from '../lib/huddleActions.ts'
import { toIso } from '../lib/roomRules.ts'
import './staff.css'
import './huddle.css'
import './pastEntries.css'

const chipFor = (s: ReturnType<typeof itemStatus>): string => (s === 'overdue' ? 'staff-chip-high' : s === 'today' ? 'staff-chip-warn' : s === 'done' ? 'staff-chip-ok' : 'staff-chip-info')

export function HuddleActions(_props: { path?: string }) {
  const today = useMemo(() => toIso(new Date()), [])
  // A link from the past huddles list can arrive with one huddle's day already chosen.
  const asked = useMemo(() => parseActionsQuery(window.location.search), [])
  const [filter, setFilter] = useState<ActionFilter>({ ...BLANK_FILTER, ...asked })
  const [items, setItems] = useState<ActionItem[] | null>(null)
  const [loadProblem, setLoadProblem] = useState<unknown>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    fetchActionItems()
      .then((all) => live && setItems(all))
      .catch((e: unknown) => live && setLoadProblem(e))
    return () => {
      live = false
    }
  }, [])

  const all = items ?? []
  const scope = useMemo(() => inScope(all, filter), [all, filter.owner, filter.from, filter.to, filter.q])
  const counts = useMemo(() => statusCounts(scope, today), [scope, today])

  // The list keeps its order while items are selected, so a row that was just done does not jump away or vanish from "Outstanding".
  const frozen = useRef<{ key: string; ids: string[] }>({ key: '', ids: [] })
  const key = `${items === null ? 'loading' : 'ready'}|${filter.status}|${filter.owner}|${filter.from}|${filter.to}|${filter.q}`
  if (frozen.current.key !== key) frozen.current = { key, ids: listItems(all, today, filter).map((a) => a.id) }
  const byId = new Map(all.map((a) => [a.id, a]))
  const shown = frozen.current.ids.map((id) => byId.get(id)).filter((a): a is ActionItem => !!a)

  const change = (patch: Partial<ActionFilter>) => setFilter((f) => ({ ...f, ...patch }))

  const toggle = async (a: ActionItem) => {
    setBusyId(a.id)
    setProblem(null)
    try {
      const next = await setItemDone(a, !a.done, today)
      setItems((list) => (list ?? []).map((x) => (x.id === a.id ? next : x)))
    } catch (err) {
      const changed = err instanceof GqlError && err.code === 'CONCURRENT_MODIFICATION'
      setProblem(changed ? 'Someone else changed that item a moment ago. Reload the page to see the latest, then try again.' : err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }

  const statusLabel = STATUS_KEYS.find((s) => s.key === filter.status)?.label.toLowerCase() ?? ''
  const owners = ownersOf(all)

  return (
    <div class="staff-page hd-page">
      <header class="hd-head">
        <div>
          <span class="staff-muted hd-noprint">
            <Link href="/huddle">← Today’s huddle</Link>
          </span>
          <h1>Action items</h1>
          <p class="staff-muted">Everything raised at a morning huddle. Select an item when it is done; it stays here as the record.</p>
        </div>
        <div class="hd-head-actions hd-noprint">
          <button type="button" class="staff-button" onClick={() => window.print()}>
            Print this list
          </button>
        </div>
      </header>

      <section class="staff-panel">
        {loadProblem !== null ? (
          loadProblem instanceof GqlError && loadProblem.code === 'UNAUTHENTICATED' ? (
            <SignInPrompt />
          ) : (
            <p class="staff-error">Could not load the action items: {loadProblem instanceof Error ? loadProblem.message : String(loadProblem)}</p>
          )
        ) : (
          <>
            <div class="pe-controls hd-noprint">
              <div class="pe-presets" role="group" aria-label="Show">
                {STATUS_KEYS.map((s) => (
                  <button key={s.key} type="button" class={`pe-preset${filter.status === s.key ? ' pe-preset-on' : ''}`} aria-pressed={filter.status === s.key} onClick={() => change({ status: s.key })}>
                    {s.label}
                    {items !== null ? ` (${counts[s.key]})` : ''}
                  </button>
                ))}
              </div>
              <HuddleRange label="Raised at the huddle on:" from={filter.from} to={filter.to} today={today} onChange={(from, to) => change({ from, to })} />
              <div class="pe-row">
                <label class="pe-field">
                  <span>Owner</span>
                  <select value={filter.owner} onChange={(e) => change({ owner: (e.target as HTMLSelectElement).value })}>
                    <option value="">Everyone</option>
                    {owners.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </label>
                <label class="pe-field pe-field-grow">
                  <span>Search</span>
                  <input type="search" placeholder="A word from the item or its details…" value={filter.q} onInput={(e) => change({ q: (e.target as HTMLInputElement).value })} />
                </label>
              </div>
            </div>

            {items === null && <p class="staff-muted">Loading action items…</p>}
            {items !== null && (
              <>
                <p class="staff-muted hd-past-count" role="status">
                  {shown.length === 0 ? 'No items' : `${shown.length} ${shown.length === 1 ? 'item' : 'items'}`} · {statusLabel} · {rangeLabel(filter.from, filter.to)}
                  {filter.owner ? ` · ${filter.owner}` : ''}
                  {filter.q.trim() ? ` · matching “${filter.q.trim()}”` : ''}
                </p>
                {problem && <p class="staff-error">{problem}</p>}
                {shown.length === 0 && filter.status === 'outstanding' && all.length > 0 && counts.outstanding === 0 && <p class="staff-muted">Nothing is outstanding here. Every item is done.</p>}
                {shown.length > 0 && (
                  <div class="hd-table-wrap">
                  <table class="hd-table hd-act-table">
                    <thead>
                      <tr>
                        <th scope="col" class="hd-act-check">
                          Done
                        </th>
                        <th scope="col">Action item</th>
                        <th scope="col">Owner</th>
                        <th scope="col">Due</th>
                        <th scope="col">Status</th>
                        <th scope="col">Raised at</th>
                        <th scope="col">Done on</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((a) => {
                        const s = itemStatus(a, today)
                        return (
                          <tr key={a.id} class={a.done ? 'hd-act-done' : undefined}>
                            <td class="hd-act-check">
                              <input type="checkbox" checked={a.done} disabled={busyId === a.id} onChange={() => toggle(a)} aria-label={`${a.item}: mark ${a.done ? 'not done' : 'done'}`} />
                            </td>
                            <td>
                              <span class="hd-act-text">{a.item}</span>
                              {a.details && <span class="hd-item-details">{a.details}</span>}
                            </td>
                            <td>{a.owner || '—'}</td>
                            <td>{a.due ? shortDay(a.due) : '—'}</td>
                            <td>
                              <span class={`staff-chip ${chipFor(s)}`}>{STATUS_TEXT[s]}</span>
                            </td>
                            <td>{a.raised ? <Link href={`/huddle/day/${a.raised}`}>{shortDay(a.raised)}</Link> : '—'}</td>
                            <td>{a.doneOn ? shortDay(a.doneOn) : '—'}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </section>
    </div>
  )
}
