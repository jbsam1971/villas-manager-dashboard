import { useEffect, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { fetchResidentProfile } from '../lib/residentProfile.ts'
import type { ResidentProfile as Profile } from '../lib/residentProfile.ts'
import { fetchResidentLists } from '../lib/residentRecords.ts'
import type { ResidentRow } from '../lib/residentRecords.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { ResidentProfileCards } from './ResidentRecord.tsx'
import './ResidentRecord.css'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string; code?: string }
  | { status: 'ready'; row: ResidentRow | null; former: boolean; profile: Profile }

const shortDate = (d: Date | null): string => (d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—')

/** A resident's profile by record id. Used for former residents and for active residents who are not in a room yet. */
export function ResidentProfile({ id }: { id?: string }) {
  const recordId = id ? decodeURIComponent(id) : ''
  const [state, setState] = useState<LoadState>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    Promise.all([fetchResidentLists(), fetchResidentProfile(recordId)])
      .then(([lists, profile]) => {
        if (cancelled) return
        const active = lists.active.find((r) => r.recordId === recordId) ?? null
        const former = lists.former.find((r) => r.recordId === recordId) ?? null
        setState({ status: 'ready', row: active ?? former, former: !active && !!former, profile })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setState({ status: 'error', message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })
      })
    return () => {
      cancelled = true
    }
  }, [recordId])

  if (state.status === 'loading') {
    return (
      <div class="resident-record-page">
        <h2>Resident</h2>
        <p>Loading resident…</p>
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div class="resident-record-page">
        <h2>Resident</h2>
        {state.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="resident-record-error">Could not load resident data: {state.message}</p>}
      </div>
    )
  }
  const { row, former, profile } = state
  if (!row) {
    return (
      <div class="resident-record-page">
        <h2>Resident not found</h2>
        <p class="resident-record-not-found">We couldn't find a resident matching this link, or the link is out of date.</p>
        <Link class="resident-record-back-link" href="/residents">
          Back to Active Residents
        </Link>
      </div>
    )
  }

  return (
    <div class="resident-record-page">
      <Link class="resident-record-back-link" href={former ? '/residents/former' : '/residents'}>
        ‹ {former ? 'Former Residents' : 'Active Residents'}
      </Link>
      <div class="resident-record-card resident-record-header-card">
        <h2 class="resident-record-name">{row.name}</h2>
        <p class="resident-record-meta">
          <span>{former ? 'Former resident' : row.room ?? 'No room assigned yet'}</span>
          {row.admitted && <span> · Moved in {shortDate(row.admitted)}</span>}
        </p>
      </div>
      <ResidentProfileCards profile={profile} />
    </div>
  )
}
