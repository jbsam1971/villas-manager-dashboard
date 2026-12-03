import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { fetchResidentLists } from '../lib/residentRecords.ts'
import type { ResidentLists, ResidentRow } from '../lib/residentRecords.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './Residents.css'

type LoadState = { status: 'loading' } | { status: 'error'; message: string; code?: string } | { status: 'ready'; lists: ResidentLists }

const shortDate = (d: Date | null): string => (d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—')

/** Active Residents (living here now) or Former Residents (discharged). Each person opens their record. */
export function Residents({ view = 'active' }: { view?: 'active' | 'former' }) {
  const former = view === 'former'
  const title = former ? 'Former Residents' : 'Active Residents'
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [query, setQuery] = useState('')

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    fetchResidentLists()
      .then((lists) => !cancelled && setState({ status: 'ready', lists }))
      .catch((err: unknown) => {
        if (cancelled) return
        setState({ status: 'error', message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })
      })
    return () => {
      cancelled = true
    }
  }, [])

  const all: ResidentRow[] = state.status === 'ready' ? (former ? state.lists.former : state.lists.active) : []
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? all.filter((r) => `${r.name} ${r.room ?? ''}`.toLowerCase().includes(q)) : all
  }, [all, query])

  if (state.status === 'loading') {
    return (
      <div class="residents-page">
        <h2>{title}</h2>
        <p>Loading residents…</p>
      </div>
    )
  }

  if (state.status === 'error') {
    return (
      <div class="residents-page">
        <h2>{title}</h2>
        {state.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="residents-error">Could not load resident data: {state.message}</p>}
      </div>
    )
  }

  return (
    <div class="residents-page">
      <div class="residents-head">
        <h2>{title}</h2>
        <span class="residents-count">{query.trim() ? `${shown.length} of ${all.length} shown` : `${all.length} ${all.length === 1 ? 'resident' : 'residents'}`}</span>
      </div>
      {all.length > 0 && <input class="residents-search" type="search" placeholder="Search by name or room" aria-label="Search residents" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />}

      {all.length === 0 ? (
        <p>{former ? 'No former residents yet. When a resident is discharged in BlueStep, they appear here with their record.' : 'No active residents yet. Use Add New Resident to add the first one.'}</p>
      ) : shown.length === 0 ? (
        <p>No residents match.</p>
      ) : (
        <div class="residents-card">
          {shown.map((r) => (
            <Link key={r.id} class="residents-row" href={!former && r.billingId ? `/residents/${r.billingId}` : `/residents/profile/${encodeURIComponent(r.recordId)}${former ? '?from=former' : ''}`}>
              <span class="residents-row-main">
                <span class="residents-row-name">{r.name}</span>
                <span class="residents-row-room">
                  {former ? `Moved in ${shortDate(r.admitted)}${r.lastAdmission && r.admitted && r.lastAdmission.getTime() !== r.admitted.getTime() ? ` · last admission ${shortDate(r.lastAdmission)}` : ''}` : `${r.room ?? 'No room assigned yet'}${r.admitted ? ` · moved in ${shortDate(r.admitted)}` : ''}`}
                </span>
              </span>
              <span class="residents-row-chevron" aria-hidden="true">
                ›
              </span>
            </Link>
          ))}
        </div>
      )}
      {former && all.length > 0 && <p class="residents-note">Former residents keep their full record. Discharges are recorded in BlueStep.</p>}
      {!former && state.lists.roomOnly.length > 0 && (
        <p class="residents-note">
          Also listed in a room but not an active resident: {state.lists.roomOnly.map((p) => `${p.name} (room ${p.room})`).join(', ')}. Check their records in BlueStep.
        </p>
      )}
    </div>
  )
}
