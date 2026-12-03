import { useEffect, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { fetchProviderLists, setProviderActive } from '../lib/providerRecords.ts'
import type { ProviderRow } from '../lib/providerRecords.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './staff.css'

type LoadState = { status: 'loading' } | { status: 'error'; message: string; code?: string } | { status: 'ready'; provider: ProviderRow | null }

const Dash = ({ value }: { value: string | null }) => <>{value && value.trim() !== '' ? value : '—'}</>

/** One provider: details, and Mark as former / Reactivate. Needs the permission to edit provider records. */
export function ProviderRecord({ id }: { id?: string }) {
  const recordId = id ? decodeURIComponent(id) : ''
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [reload, setReload] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchProviderLists()
      .then((lists) => !cancelled && setState({ status: 'ready', provider: [...lists.active, ...lists.former].find((p) => p.recordId === recordId) ?? null }))
      .catch((err: unknown) => {
        if (cancelled) return
        setState({ status: 'error', message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })
      })
    return () => {
      cancelled = true
    }
  }, [recordId, reload])

  if (state.status === 'loading') {
    return (
      <div class="staff-page">
        <h1>Provider</h1>
        <p class="staff-muted">Loading provider…</p>
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div class="staff-page">
        <h1>Provider</h1>
        {state.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load this provider: {state.message}</p>}
      </div>
    )
  }
  const p = state.provider
  if (!p) {
    return (
      <div class="staff-page">
        <h1>Provider not found</h1>
        <p class="staff-muted">
          We couldn't find a provider matching this link. <Link href="/providers">Back to Active Providers</Link>
        </p>
      </div>
    )
  }

  const change = async (active: boolean) => {
    setBusy(true)
    setProblem(null)
    try {
      await setProviderActive(p, active)
      setConfirm(false)
      setReload((n) => n + 1)
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      setProblem(/permission|not allowed|access|forbidden/i.test(m) ? `${m} Changing a provider needs permission to edit provider records.` : m)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div class="staff-page">
      <div class="staff-crumbs">
        <Link href={p.active ? '/providers' : '/providers/former'}>{p.active ? 'Active Providers' : 'Former Providers'}</Link>
        <span aria-hidden="true">/</span>
        <span>{p.name}</span>
      </div>

      <section class="staff-panel" aria-label="Provider summary">
        <div class="staff-summary">
          <div class="staff-summary-main">
            <h1>{p.name}</h1>
            <span class="staff-muted">{[p.type, p.organization].filter(Boolean).join(' · ') || 'No type recorded'}</span>
            <div class="staff-chips">
              <span class={`staff-chip ${p.active ? 'staff-chip-ok' : 'staff-chip'}`}>{p.active ? 'Active' : 'Former provider'}</span>
            </div>
          </div>
          <div class="staff-chips" style="align-content: flex-start; align-items: flex-start">
            {!confirm ? (
              <button type="button" class="staff-button" onClick={() => setConfirm(true)}>
                {p.active ? 'Mark as former…' : 'Reactivate…'}
              </button>
            ) : (
              <div class="sch-actions" role="group" aria-label="Confirm status change">
                <span>{p.active ? `Mark ${p.name} as a former provider? They move to Former Providers and keep their record.` : `Make ${p.name} an active provider again?`}</span>
                <button type="button" class="staff-button staff-button-primary" disabled={busy} onClick={() => void change(!p.active)}>
                  {p.active ? 'Yes, mark as former' : 'Yes, reactivate'}
                </button>
                <button type="button" class="staff-button" disabled={busy} onClick={() => setConfirm(false)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>
        {problem && <p class="staff-error">{problem}</p>}
      </section>

      <div class="staff-grid">
        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Contact</h2>
          </div>
          <dl class="staff-kv">
            <dt>Practice</dt>
            <dd><Dash value={p.organization} /></dd>
            <dt>Phone</dt>
            <dd><Dash value={p.workPhone} /></dd>
            <dt>Cell</dt>
            <dd><Dash value={p.cellPhone} /></dd>
            <dt>Fax</dt>
            <dd><Dash value={p.fax} /></dd>
            <dt>Email</dt>
            <dd><Dash value={p.email} /></dd>
            <dt>Address</dt>
            <dd><Dash value={p.address} /></dd>
          </dl>
        </section>
        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Provider details</h2>
          </div>
          <dl class="staff-kv">
            <dt>Type</dt>
            <dd><Dash value={p.type} /></dd>
            <dt>NPI number</dt>
            <dd><Dash value={p.npi} /></dd>
            <dt>DEA number</dt>
            <dd><Dash value={p.dea} /></dd>
            <dt>Status</dt>
            <dd>{p.active ? 'Active' : 'Former provider'}</dd>
          </dl>
        </section>
      </div>
    </div>
  )
}
