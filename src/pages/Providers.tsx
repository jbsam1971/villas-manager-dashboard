import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { fetchProviderLists } from '../lib/providerRecords.ts'
import type { ProviderLists, ProviderRow } from '../lib/providerRecords.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './Residents.css'

type LoadState = { status: 'loading' } | { status: 'error'; message: string; code?: string } | { status: 'ready'; lists: ProviderLists }

/** Active Providers or Former Providers. Each provider opens their page. */
export function Providers({ view = 'active' }: { view?: 'active' | 'former' }) {
  const former = view === 'former'
  const title = former ? 'Former Providers' : 'Active Providers'
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [query, setQuery] = useState('')

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    fetchProviderLists()
      .then((lists) => !cancelled && setState({ status: 'ready', lists }))
      .catch((err: unknown) => {
        if (cancelled) return
        setState({ status: 'error', message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })
      })
    return () => {
      cancelled = true
    }
  }, [])

  const all: ProviderRow[] = state.status === 'ready' ? (former ? state.lists.former : state.lists.active) : []
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? all.filter((p) => `${p.name} ${p.type ?? ''} ${p.organization ?? ''}`.toLowerCase().includes(q)) : all
  }, [all, query])

  if (state.status === 'loading') {
    return (
      <div class="residents-page">
        <h2>{title}</h2>
        <p>Loading providers…</p>
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div class="residents-page">
        <h2>{title}</h2>
        {state.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="residents-error">Could not load providers: {state.message}</p>}
      </div>
    )
  }

  return (
    <div class="residents-page">
      <div class="residents-head">
        <h2>{title}</h2>
        <span class="residents-count">{query.trim() ? `${shown.length} of ${all.length} shown` : `${all.length} ${all.length === 1 ? 'provider' : 'providers'}`}</span>
      </div>
      {all.length > 0 && <input class="residents-search" type="search" placeholder="Search by name, type or practice" aria-label="Search providers" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />}

      {all.length === 0 ? (
        <p>{former ? 'No former providers. A provider you mark as former on their page appears here, with their record kept.' : 'No active providers yet. Use Add New Provider to add the first one.'}</p>
      ) : shown.length === 0 ? (
        <p>No providers match.</p>
      ) : (
        <div class="residents-card">
          {shown.map((p) => (
            <Link key={p.id} class="residents-row" href={`/providers/${encodeURIComponent(p.recordId)}${former ? '?from=former' : ''}`}>
              <span class="residents-row-main">
                <span class="residents-row-name">{p.name}</span>
                <span class="residents-row-room">{[p.type, p.organization, p.workPhone].filter(Boolean).join(' · ') || 'No details recorded'}</span>
              </span>
              <span class="residents-row-chevron" aria-hidden="true">
                ›
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
