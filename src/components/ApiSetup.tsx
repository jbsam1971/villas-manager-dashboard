import { useEffect, useMemo, useState } from 'preact/hooks'
import { loadSandboxStore } from '../lib/timekeeping/api/adapters.ts'
import type { SandboxStore } from '../lib/timekeeping/api/adapters.ts'
import { generateCredentials, randomHex } from '../lib/timekeeping/api/auth.ts'
import { handleApiRequest } from '../lib/timekeeping/api/handlers.ts'
import { buildOpenApi } from '../lib/timekeeping/api/openapi.ts'
import { ROUTES } from '../lib/timekeeping/api/routes.ts'
import type { RouteDef } from '../lib/timekeeping/api/routes.ts'
import { ALL_SCOPES, SCOPE_LABEL } from '../lib/timekeeping/api/types.ts'
import type { ApiClient, ApiResponse, AuditEntry, Scope, WebhookEventType, WebhookSubscription } from '../lib/timekeeping/api/types.ts'
import { applyResult, deliverEvent, makeEvent, SIGNATURE_HEADER, verifySignature, WEBHOOK_EVENTS } from '../lib/timekeeping/api/webhooks.ts'
import type { WebhookRequest, WebhookTransport } from '../lib/timekeeping/api/webhooks.ts'
import { fetchApiClients, fetchWebhooks, rotateWebhookSecret, saveApiClient, saveDeliveryResult, saveWebhook, setApiClientActive, setWebhookActive } from '../lib/timekeeping/apiData.ts'
import type { WebhookRow } from '../lib/timekeeping/apiData.ts'
import { fetchExports } from '../lib/timekeeping/payrollData.ts'

interface Props {
  onNotice: (n: { tone: 'ok' | 'error'; text: string }) => void
}

const when = (ms: number | null): string => (ms === null || ms === 0 ? 'never' : new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }))
const eventLabel = (t: WebhookEventType): string => WEBHOOK_EVENTS.find((e) => e.type === t)?.label ?? t
const pretty = (v: unknown): string => JSON.stringify(v, null, 2)

/** A transport that only records what would be sent: the real sender is run by BlueStep on the server. */
class RecordingTransport implements WebhookTransport {
  sent: WebhookRequest[] = []
  async send(request: WebhookRequest): Promise<{ status: number }> {
    this.sent.push(request)
    return { status: 200 }
  }
}

/** API and webhooks: who may connect, where events are sent, the published description, and a way to try it on real data. */
export function ApiSetup({ onNotice }: Props) {
  const [clients, setClients] = useState<ApiClient[] | null>(null)
  const [webhooks, setWebhooks] = useState<WebhookRow[] | null>(null)
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState(false)
  /** A secret just made: shown once, then gone. */
  const [fresh, setFresh] = useState<{ kind: 'client' | 'webhook'; name: string; id: string; secret: string } | null>(null)
  /** Webhook secrets made in this visit (the platform keeps only the last four characters). */
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [testResult, setTestResult] = useState<{ name: string; request: WebhookRequest; verified: string; status: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchApiClients(), fetchWebhooks()])
      .then(([c, w]) => {
        if (cancelled) return
        setClients(c)
        setWebhooks(w)
      })
      .catch((e: unknown) => !cancelled && onNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) }))
    return () => {
      cancelled = true
    }
  }, [reload])

  const fail = (e: unknown) => onNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) })

  // ---- clients
  const [cName, setCName] = useState('')
  const [cScopes, setCScopes] = useState<Scope[]>(['payroll:read', 'timecards:read', 'employees:read', 'adjustments:read'])
  const [cRate, setCRate] = useState('60')

  const createClient = async () => {
    const rate = Number(cRate)
    if (cName.trim().length < 2) return onNotice({ tone: 'error', text: 'Give the connection a name, for example the payroll company.' })
    if (cScopes.length === 0) return onNotice({ tone: 'error', text: 'Choose at least one thing it may do.' })
    if (!Number.isInteger(rate) || rate < 1 || rate > 6000) return onNotice({ tone: 'error', text: 'Requests per minute must be a whole number from 1 to 6000.' })
    setBusy(true)
    try {
      const creds = await generateCredentials()
      await saveApiClient({ name: cName.trim(), clientId: creds.clientId, secretHash: creds.secretHash, scopes: cScopes, rateLimitPerMinute: rate })
      setFresh({ kind: 'client', name: cName.trim(), id: creds.clientId, secret: creds.secret })
      setCName('')
      setReload((n) => n + 1)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const toggleClient = async (c: ApiClient) => {
    setBusy(true)
    try {
      await setApiClientActive(c, !c.active)
      setReload((n) => n + 1)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  // ---- webhooks
  const [wName, setWName] = useState('')
  const [wUrl, setWUrl] = useState('https://')
  const [wEvents, setWEvents] = useState<WebhookEventType[]>(['pay_period.exported'])

  const createWebhook = async () => {
    if (wName.trim().length < 2) return onNotice({ tone: 'error', text: 'Give the webhook a name.' })
    if (!/^https:\/\/[^\s/]+\.[^\s/]+/.test(wUrl.trim())) return onNotice({ tone: 'error', text: 'The address must start with https:// and be a full web address.' })
    if (wEvents.length === 0) return onNotice({ tone: 'error', text: 'Choose at least one event.' })
    setBusy(true)
    try {
      const secret = `whsec_${randomHex(24)}`
      await saveWebhook({ name: wName.trim(), url: wUrl.trim(), events: wEvents, secret })
      setFresh({ kind: 'webhook', name: wName.trim(), id: wUrl.trim(), secret })
      setSecrets((s) => ({ ...s, [wUrl.trim()]: secret }))
      setWName('')
      setReload((n) => n + 1)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const toggleWebhook = async (w: WebhookRow) => {
    setBusy(true)
    try {
      await setWebhookActive(w, !w.active)
      setReload((n) => n + 1)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const newSecret = async (w: WebhookRow) => {
    setBusy(true)
    try {
      const secret = `whsec_${randomHex(24)}`
      await rotateWebhookSecret(w, secret)
      setSecrets((s) => ({ ...s, [w.url]: secret }))
      setFresh({ kind: 'webhook', name: w.name, id: w.url, secret })
      setReload((n) => n + 1)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  /** Signs a sample "pay period exported" event and hands it to a transport that just records it. */
  const sendTest = async (w: WebhookRow) => {
    const secret = secrets[w.url]
    if (!secret) return onNotice({ tone: 'error', text: 'The shared secret is only shown when it is made. Press "New secret" first, then send the test.' })
    setBusy(true)
    try {
      const latest = (await fetchExports()).slice(-1)[0]
      const data = latest
        ? { period_id: latest.periodId, version: latest.exportVersion, file_name: latest.fileName, checksum: latest.checksum, rows: latest.rows, total_amount: latest.totalAmount }
        : { period_id: 'sample', version: 1, file_name: 'payroll_sample_v1.csv', checksum: '0'.repeat(64), rows: 32, total_amount: 13601.8 }
      const now = Date.now()
      const sub: WebhookSubscription = { id: w.id, communityId: w.communityId, name: w.name, url: w.url, events: w.events, secret, active: w.active, consecutiveFailures: w.consecutiveFailures, lastDeliveryAt: w.lastDeliveryAt, lastStatus: w.lastStatus }
      const transport = new RecordingTransport()
      const delivery = await deliverEvent(sub, makeEvent('pay_period.exported', w.communityId, { ...data, test: true }, now), transport, now)
      const request = transport.sent[0]
      const check = await verifySignature(secret, request.body, request.headers[SIGNATURE_HEADER], now)
      const updated = applyResult(sub, delivery)
      await saveDeliveryResult(w, { at: now, status: `Test event recorded (not sent to the internet)`, failures: updated.consecutiveFailures, active: updated.active })
      setTestResult({ name: w.name, request, verified: check.ok ? 'The receiver can verify this signature with the shared secret.' : `Signature check failed: ${check.reason}`, status: delivery.status })
      setReload((n) => n + 1)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  // ---- spec
  const spec = useMemo(() => buildOpenApi(), [])
  const specText = useMemo(() => pretty(spec), [spec])
  const [specUrl, setSpecUrl] = useState<string | null>(null)
  const [showSpec, setShowSpec] = useState(false)
  useEffect(() => () => specUrl && URL.revokeObjectURL(specUrl), [specUrl])

  return (
    <>
      <section class="staff-panel">
        <h2>Connect other systems</h2>
        <p class="staff-muted">
          A payroll company or another program can read approved payroll, timecards, employees and adjustments through a secure web address (the API), and tell us a payroll file was imported. Each connection has its own key, can only see this community, is slowed down if it asks too often, and every call is written to a log.
        </p>
        <p class="staff-note">BlueStep hosts the web address itself. Until it is turned on, use the tester below: it runs the same code on your real sandbox data.</p>
      </section>

      {fresh && (
        <section class="staff-panel api-secret" role="alert">
          <h3>{fresh.kind === 'client' ? `Keys for ${fresh.name}` : `Shared secret for ${fresh.name}`}</h3>
          <p>Copy {fresh.kind === 'client' ? 'the secret' : 'it'} now. <b>It is shown only this once</b> and cannot be looked up later (only a scrambled copy is kept).</p>
          {fresh.kind === 'client' && (
            <p>
              Client ID: <code>{fresh.id}</code>
            </p>
          )}
          <p>
            {fresh.kind === 'client' ? 'Client secret' : 'Signing secret'}: <code>{fresh.secret}</code>
          </p>
          <button type="button" class="staff-button" onClick={() => setFresh(null)}>
            I have saved it
          </button>
        </section>
      )}

      <section class="staff-panel">
        <h2>Who can connect</h2>
        {!clients ? (
          <p class="staff-muted">Loading…</p>
        ) : clients.length === 0 ? (
          <p class="staff-muted">No connections yet.</p>
        ) : (
          <div class="tc-wrap">
            <table class="pay-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Client ID</th>
                  <th>May do</th>
                  <th>Per minute</th>
                  <th>Last used</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {clients.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>
                      <code>{c.clientId}</code>
                    </td>
                    <td>{c.scopes.map((s) => SCOPE_LABEL[s].split(' (')[0]).join('; ')}</td>
                    <td>{c.rateLimitPerMinute}</td>
                    <td>{when(c.lastUsedAt)}</td>
                    <td>{c.active ? 'On' : 'Off'}</td>
                    <td>
                      <button type="button" class="staff-button" disabled={busy} onClick={() => void toggleClient(c)}>
                        {c.active ? 'Turn off' : 'Turn on'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <h3>Add a connection</h3>
        <div class="pay-adj-form">
          <label>
            Name
            <input type="text" value={cName} placeholder="Payroll company" onInput={(e) => setCName((e.target as HTMLInputElement).value)} />
          </label>
          <label>
            Requests allowed per minute
            <input type="number" min={1} max={6000} value={cRate} onInput={(e) => setCRate((e.target as HTMLInputElement).value)} />
          </label>
          <fieldset class="pay-wide api-checks">
            <legend>What it may do</legend>
            {ALL_SCOPES.map((s) => (
              <label key={s} class="pay-check">
                <input type="checkbox" checked={cScopes.includes(s)} onChange={(e) => setCScopes((cur) => ((e.target as HTMLInputElement).checked ? [...cur, s] : cur.filter((x) => x !== s)))} />
                {SCOPE_LABEL[s]}
              </label>
            ))}
          </fieldset>
          <button type="button" class="staff-button staff-button-primary" disabled={busy} onClick={() => void createClient()}>
            Create connection
          </button>
        </div>
      </section>

      <section class="staff-panel">
        <h2>Webhooks: tell another system when something happens</h2>
        <p class="staff-muted">Each message is signed with a shared secret so the receiver knows it is really from here. If the receiver does not answer, it is tried again after 1 minute, 5 minutes, 30 minutes, 2 hours and 6 hours, then dropped. After 10 failures in a row the webhook is switched off.</p>
        {!webhooks ? (
          <p class="staff-muted">Loading…</p>
        ) : webhooks.length === 0 ? (
          <p class="staff-muted">No webhooks yet.</p>
        ) : (
          <div class="tc-wrap">
            <table class="pay-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Address</th>
                  <th>Tells it when</th>
                  <th>Secret ends</th>
                  <th>Last delivery</th>
                  <th>Failures in a row</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {webhooks.map((w) => (
                  <tr key={w.id}>
                    <td>{w.name}</td>
                    <td>{w.url}</td>
                    <td>{w.events.map(eventLabel).join('; ')}</td>
                    <td>{w.secretHint ? `…${w.secretHint}` : ''}</td>
                    <td>
                      {when(w.lastDeliveryAt)}
                      {w.lastStatus ? <span class="staff-sub"> · {w.lastStatus}</span> : null}
                    </td>
                    <td>{w.consecutiveFailures}</td>
                    <td>{w.active ? 'On' : 'Off'}</td>
                    <td class="pay-row-actions">
                      <button type="button" class="staff-button" disabled={busy} onClick={() => void sendTest(w)}>
                        Send test event
                      </button>
                      <button type="button" class="staff-button" disabled={busy} onClick={() => void newSecret(w)}>
                        New secret
                      </button>
                      <button type="button" class="staff-button" disabled={busy} onClick={() => void toggleWebhook(w)}>
                        {w.active ? 'Turn off' : 'Turn on'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {testResult && (
          <div class="pay-preview">
            <b>
              Test event for {testResult.name}: {testResult.status}. Nothing was sent to the internet; this is what would be sent.
            </b>
            <span>{testResult.verified}</span>
            <pre>{`Headers\n${Object.entries(testResult.request.headers).map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nBody\n${pretty(JSON.parse(testResult.request.body))}`}</pre>
          </div>
        )}
        <h3>Add a webhook</h3>
        <div class="pay-adj-form">
          <label>
            Name
            <input type="text" value={wName} placeholder="Payroll company" onInput={(e) => setWName((e.target as HTMLInputElement).value)} />
          </label>
          <label>
            Address to send to
            <input type="text" value={wUrl} onInput={(e) => setWUrl((e.target as HTMLInputElement).value)} />
          </label>
          <fieldset class="pay-wide api-checks">
            <legend>Tell it when</legend>
            {WEBHOOK_EVENTS.map((e) => (
              <label key={e.type} class="pay-check">
                <input type="checkbox" checked={wEvents.includes(e.type)} onChange={(ev) => setWEvents((cur) => ((ev.target as HTMLInputElement).checked ? [...cur, e.type] : cur.filter((x) => x !== e.type)))} />
                {e.label}
              </label>
            ))}
          </fieldset>
          <button type="button" class="staff-button staff-button-primary" disabled={busy} onClick={() => void createWebhook()}>
            Add webhook
          </button>
        </div>
      </section>

      <section class="staff-panel">
        <div class="staff-panel-head">
          <h2>The published description (OpenAPI)</h2>
          <div class="tc-actions">
            <button type="button" class="staff-button" onClick={() => setShowSpec((s) => !s)}>
              {showSpec ? 'Hide it' : 'View it'}
            </button>
            {specUrl ? (
              <a class="staff-button" href={specUrl} download="time-attendance-api.openapi.json">
                Save the file
              </a>
            ) : (
              <button type="button" class="staff-button" onClick={() => setSpecUrl(URL.createObjectURL(new Blob([specText], { type: 'application/json' })))}>
                Prepare file to save
              </button>
            )}
          </div>
        </div>
        <p class="staff-muted">Partners get this document. It lists every address, what it needs, what it returns, and how the signed messages work. It is also served at /api/v1/openapi.json.</p>
        {showSpec && <pre class="pay-file">{specText}</pre>}
      </section>

      <Explorer onNotice={onNotice} />
    </>
  )
}

// ---------------------------------------------------------------- the tester

interface Run {
  request: string
  status: number
  headers: Record<string, string>
  body: unknown
}

function Explorer({ onNotice }: Props) {
  const [data, setData] = useState<SandboxStore | null>(null)
  const [loading, setLoading] = useState(false)
  const [routeId, setRouteId] = useState<RouteDef['id']>('listPeriods')
  const [periodId, setPeriodId] = useState('')
  const [query, setQuery] = useState<Record<string, string>>({})
  const [reference, setReference] = useState('')
  const [run, setRun] = useState<Run | null>(null)
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [token, setToken] = useState<string | null>(null)
  const signingKey = useMemo(() => randomHex(24), [])

  const testable = ROUTES.filter((r) => r.id !== 'token')
  const route = ROUTES.find((r) => r.id === routeId)!

  const load = async () => {
    setLoading(true)
    try {
      const loaded = await loadSandboxStore()
      // A temporary client that exists only in this page, so no stored secret is needed.
      const creds = await generateCredentials()
      loaded.store.clients.push({ id: 'explorer', clientId: creds.clientId, name: 'Tester (this page only)', communityId: loaded.communityId, secretHash: creds.secretHash, scopes: ALL_SCOPES, rateLimitPerMinute: 600, active: true, createdAt: Date.now(), lastUsedAt: null })
      const deps = { store: loaded.store, signingKey, now: () => Date.now() }
      const t = await handleApiRequest({ method: 'POST', path: '/api/v1/oauth/token', body: { grant_type: 'client_credentials', client_id: creds.clientId, client_secret: creds.secret } }, deps)
      setToken((t.body as { access_token: string }).access_token)
      setData(loaded)
      setPeriodId(loaded.store.periods[0]?.id ?? '')
      setAudit([...loaded.store.audit])
    } catch (e) {
      onNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setLoading(false)
    }
  }

  const path = route.path.replace('{id}', periodId || '{id}')
  const params = route.query

  const execute = async () => {
    if (!data || !token) return
    const q = Object.fromEntries(Object.entries(query).filter(([k, v]) => v !== '' && route.query.some((p) => p.name === k)))
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
    if (route.idempotent) headers['Idempotency-Key'] = `tester-${Date.now()}`
    const body = route.id === 'acknowledge' ? (reference ? { reference } : {}) : undefined
    const req = { method: route.method, path: `/api/v1${path}`, query: q, headers, body }
    const res: ApiResponse = await handleApiRequest(req, { store: data.store, signingKey, now: () => Date.now() })
    const qs = Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
    setRun({ request: `${route.method} /api/v1${path}${qs ? `?${qs}` : ''}${route.idempotent ? '\nIdempotency-Key: (made up for each press)' : ''}${body ? `\n${pretty(body)}` : ''}`, status: res.status, headers: res.headers, body: res.body })
    setAudit([...data.store.audit])
  }

  return (
    <section class="staff-panel">
      <h2>Try it on your real data</h2>
      <p class="staff-muted">This runs the real API code against a copy of your sandbox data, with a temporary key that exists only on this page. Nothing here changes your actual records: pressing Run on "Confirm a payroll file was imported" only changes the copy.</p>
      {!data ? (
        <button type="button" class="staff-button staff-button-primary" disabled={loading} onClick={() => void load()}>
          {loading ? 'Loading your data…' : 'Load sandbox data'}
        </button>
      ) : (
        <>
          <p class="staff-note">
            Loaded: {data.counts.periods} pay periods, {data.counts.exports} exports, {data.counts.timecards} timecards, {data.counts.employees} employees, {data.counts.adjustments} adjustments.{' '}
            <button type="button" class="pay-link" onClick={() => void load()}>
              Reload
            </button>
          </p>
          <div class="pay-adj-form">
            <label>
              What to ask
              <select value={routeId} onChange={(e) => { setRouteId((e.target as HTMLSelectElement).value as RouteDef['id']); setQuery({}); setRun(null) }}>
                {testable.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.summary} ({r.method} {r.path})
                  </option>
                ))}
              </select>
            </label>
            {route.path.includes('{id}') && (
              <label>
                Pay period
                <select value={periodId} onChange={(e) => setPeriodId((e.target as HTMLSelectElement).value)}>
                  {data.store.periods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.start} to {p.end} ({p.status})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {params.map((q) => (
              <label key={q.name}>
                {q.name}
                <input type="text" value={query[q.name] ?? ''} placeholder={q.description.slice(0, 40)} onInput={(e) => setQuery({ ...query, [q.name]: (e.target as HTMLInputElement).value })} />
              </label>
            ))}
            {route.id === 'acknowledge' && (
              <label>
                Reference (the payroll system's batch id, optional)
                <input type="text" value={reference} onInput={(e) => setReference((e.target as HTMLInputElement).value)} />
              </label>
            )}
            <button type="button" class="staff-button staff-button-primary" onClick={() => void execute()}>
              Run
            </button>
          </div>
          {run && (
            <>
              <h3>What was asked</h3>
              <pre class="pay-file">{run.request}</pre>
              <h3>The answer: {run.status}</h3>
              <pre class="pay-file">{pretty(run.body)}</pre>
              <p class="staff-sub">Rate limit left: {run.headers['X-RateLimit-Remaining'] ?? 'n/a'} of {run.headers['X-RateLimit-Limit'] ?? 'n/a'} this minute.</p>
            </>
          )}
          <h3>Log of this session's calls</h3>
          {audit.length === 0 ? (
            <p class="staff-muted">Nothing yet.</p>
          ) : (
            <div class="tc-wrap">
              <table class="pay-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Who</th>
                    <th>Call</th>
                    <th>Answer</th>
                  </tr>
                </thead>
                <tbody>
                  {[...audit].reverse().map((a) => (
                    <tr key={a.requestId}>
                      <td>{new Date(a.at).toLocaleTimeString('en-US')}</td>
                      <td>{a.clientId ? 'Tester' : 'Nobody'}</td>
                      <td>
                        {a.method} {a.path}
                      </td>
                      <td>{a.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  )
}
