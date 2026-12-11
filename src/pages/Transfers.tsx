// Hospital transfers as a date range report: /transfers
// Every Medical Transfer with its resident (a link to their record), why and where they went, and what happened next:
// returned (a later admission), still out, or did not return. The dashboard and the huddle link here. Rules: lib/transfers.ts.

import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link, route } from 'preact-router'
import { HuddleRange } from '../components/HuddleRange.tsx'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { presetRange, rangeLabel } from '../lib/entries/entryLogic.ts'
import { GqlError } from '../lib/gql.ts'
import { fetchTransfers } from '../lib/transferData.ts'
import { outcomeText, sentText, stillOut, TRANSFER_VIEWS, transfersHref, transfersInRange, transferView } from '../lib/transfers.ts'
import type { Transfer, TransferView } from '../lib/transfers.ts'
import { toIso } from '../lib/roomRules.ts'
import './staff.css'
import './huddle.css'
import './pastEntries.css'

const chip = (tone: string): string => (tone === 'high' ? 'staff-chip-high' : tone === 'med' ? 'staff-chip-warn' : tone === 'done' ? 'staff-chip-ok' : 'staff-chip-info')

function readQuery(search: string, today: string): { view: TransferView; from: string; to: string } {
  const q = new URLSearchParams(search)
  const v = q.get('view')
  const view: TransferView = TRANSFER_VIEWS.some((x) => x.key === v) ? (v as TransferView) : 'all'
  // Arriving with no dates: the last 30 days, except "Still out", which means everyone out now, whenever they went.
  if (!q.has('from') && !q.has('to')) return { view, ...(view === 'out' ? { from: '', to: '' } : presetRange('30d', today)) }
  return { view, from: q.get('from') ?? '', to: q.get('to') ?? '' }
}

export function Transfers(_props: { path?: string }) {
  const today = useMemo(() => toIso(new Date()), [])
  const now = useMemo(() => new Date(), [])
  const [pick, setPick] = useState(() => readQuery(window.location.search, today))
  const [transfers, setTransfers] = useState<Transfer[] | null>(null)
  const [problem, setProblem] = useState<unknown>(null)

  useEffect(() => {
    let live = true
    fetchTransfers()
      .then((list) => live && setTransfers(list))
      .catch((e: unknown) => live && setProblem(e))
    return () => {
      live = false
    }
  }, [])

  const change = (next: Partial<typeof pick>) => {
    const p = { ...pick, ...next }
    setPick(p)
    // "All dates" is kept in the address too, so a reload or a shared link shows the same list.
    const href = transfersHref(p.view, p.from, p.to)
    route(!p.from && !p.to ? `${href}${href.includes('?') ? '&' : '?'}from=&to=` : href, true)
  }

  const scope = useMemo(() => transfersInRange(transfers ?? [], pick.from, pick.to), [transfers, pick.from, pick.to])
  const counts = useMemo(() => ({ all: scope.length, out: stillOut(scope).length, returned: scope.filter((t) => t.outcome === 'returned').length }), [scope])
  const shown = useMemo(() => transferView(scope, pick.view), [scope, pick.view])
  const viewLabel = TRANSFER_VIEWS.find((v) => v.key === pick.view)?.label ?? ''

  return (
    <div class="staff-page hd-page">
      <header class="hd-head">
        <div>
          <span class="staff-muted hd-noprint">
            <Link href="/">← Executive Dashboard</Link>
          </span>
          <h1>Hospital transfers</h1>
          <p class="staff-muted">
            Every resident sent out on a Medical Transfer, newest first. They count as returned once an admission or re-admission is entered for them
            after the transfer. After 30 days with nothing entered, a transfer shows “No return recorded” so someone can check the record.
          </p>
        </div>
        <div class="hd-head-actions hd-noprint">
          <button type="button" class="staff-button" onClick={() => window.print()}>
            Print this list
          </button>
        </div>
      </header>

      <section class="staff-panel">
        {problem !== null ? (
          problem instanceof GqlError && problem.code === 'UNAUTHENTICATED' ? (
            <SignInPrompt />
          ) : (
            <p class="staff-error">Could not load the hospital transfers: {problem instanceof Error ? problem.message : String(problem)}</p>
          )
        ) : (
          <>
            <div class="pe-controls hd-noprint">
              <div class="pe-presets" role="group" aria-label="Show">
                {TRANSFER_VIEWS.map((v) => (
                  <button key={v.key} type="button" class={`pe-preset${pick.view === v.key ? ' pe-preset-on' : ''}`} aria-pressed={pick.view === v.key} onClick={() => change({ view: v.key })}>
                    {v.label}
                    {transfers !== null ? ` (${counts[v.key]})` : ''}
                  </button>
                ))}
              </div>
              <HuddleRange label="Sent out on:" from={pick.from} to={pick.to} today={today} onChange={(from, to) => change({ from, to })} />
            </div>

            {transfers === null && <p class="staff-muted">Loading hospital transfers…</p>}
            {transfers !== null && (
              <>
                <p class="staff-muted hd-past-count" role="status">
                  {shown.length === 0 ? 'No transfers' : `${shown.length} ${shown.length === 1 ? 'transfer' : 'transfers'}`} · {viewLabel.toLowerCase()} · {rangeLabel(pick.from, pick.to)}
                </p>
                {shown.length === 0 && transfers.length > 0 && scope.length === 0 && (
                  <p class="staff-muted">
                    No transfers in these dates.{' '}
                    <button type="button" class="pe-linkish" onClick={() => change({ from: '', to: '' })}>
                      Show all dates
                    </button>
                  </p>
                )}
                {shown.length > 0 && (
                  <div class="hd-table-wrap">
                    <table class="hd-table">
                      <thead>
                        <tr>
                          <th scope="col">Sent out</th>
                          <th scope="col">Resident</th>
                          <th scope="col">Why and where</th>
                          <th scope="col">Where it stands</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((t) => {
                          const s = outcomeText(t, now)
                          return (
                            <tr key={t.move.id}>
                              <td>{sentText(t)}</td>
                              <td>
                                {t.resident ? (
                                  <Link href={t.resident.href}>
                                    {t.resident.name}
                                    {t.resident.room ? ` · ${t.resident.room}` : ''}
                                  </Link>
                                ) : (
                                  <span class="staff-muted">Resident not found</span>
                                )}
                              </td>
                              <td>
                                <span class="hd-act-text">{t.move.reason || 'Reason not recorded'}</span>
                                {t.move.destination && <span class="hd-item-details">{t.move.destination}</span>}
                              </td>
                              <td>
                                <span class={`staff-chip ${chip(s.tone)}`}>{s.text}</span>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                <p class="staff-muted hd-noprint">To record a transfer or a return, open the resident’s record in BlueStep (Discharge/Transfer, then Admissions when they come back).</p>
              </>
            )}
          </>
        )}
      </section>
    </div>
  )
}
