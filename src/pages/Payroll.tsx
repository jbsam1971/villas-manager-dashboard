import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { PayrollSetup } from '../components/PayrollSetup.tsx'
import { ApiSetup } from '../components/ApiSetup.tsx'
import { GqlError } from '../lib/gql.ts'
import { formatMoney } from '../lib/formData.ts'
import { computePeriod, fetchTimekeepingData, nowMinutes } from '../lib/timekeeping/data.ts'
import type { PeriodRow, TimekeepingData } from '../lib/timekeeping/data.ts'
import { CODE_LABEL } from '../lib/timekeeping/display.ts'
import { minuteToPlatform } from '../lib/timekeeping/format.ts'
import { buildRows, buildSnapshot, cardsFromSnapshot, formatDate, nextVersion, reconcile, renderFile, sha256Hex, validateExport } from '../lib/timekeeping/payroll.ts'
import type { ExportCard, PayrollAdjustment, Problem } from '../lib/timekeeping/payroll.ts'
import { acknowledgeExport, createAdjustment, fetchAdjustments, fetchExportCards, fetchExports, fetchPayrollSetup, parseSnapshot, saveAgencyLines, saveExport } from '../lib/timekeeping/payrollData.ts'
import type { PayrollSetup as SetupData, SavedExport } from '../lib/timekeeping/payrollData.ts'
import { buildSummaryPdf, summaryLines } from '../lib/timekeeping/payrollSummary.ts'
import { PAY_CODES } from '../lib/timekeeping/types.ts'
import type { PayCode } from '../lib/timekeeping/types.ts'
import './staff.css'
import './schedule.css'
import './timecards.css'
import './payroll.css'

const MANAGER = 'Manager'

type Tab = 'send' | 'history' | 'adjustments' | 'setup' | 'api'

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function shortDate(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${Number(m)}/${Number(d)}`
}

function periodLabel(p: { start: string; end: string }): string {
  return `${shortDate(p.start)} – ${shortDate(p.end)}, ${p.end.slice(0, 4)}`
}

function download(name: string, data: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/** Payroll: send approved hours to payroll, the history of what was sent, corrections after sending, and the setup. */
export function Payroll() {
  const [tk, setTk] = useState<TimekeepingData | null>(null)
  const [setup, setSetup] = useState<SetupData | null>(null)
  const [exports, setExports] = useState<SavedExport[]>([])
  const [adjustments, setAdjustments] = useState<PayrollAdjustment[]>([])
  const [error, setError] = useState<{ message: string; code?: string } | null>(null)
  const [tab, setTab] = useState<Tab>('send')
  const [periodId, setPeriodId] = useState<string>('')
  const [cards, setCards] = useState<ExportCard[] | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('')
  const [shown, setShown] = useState<string | null>(null)
  const today = localToday()

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchTimekeepingData(), fetchPayrollSetup(), fetchExports()])
      .then(async ([d, s, e]) => {
        const adj = await fetchAdjustments(d.periods)
        if (cancelled) return
        setTk(d)
        setSetup(s)
        setExports(e)
        setAdjustments(adj)
        setPeriodId((cur) => {
          if (cur) return cur
          const fromUrl = new URLSearchParams(window.location.search).get('period')
          if (fromUrl && d.periods.some((p) => p.id === fromUrl)) return fromUrl
          const ended = [...d.periods].filter((p) => p.end < today)
          return (ended.length > 0 ? ended[ended.length - 1] : d.periods[0])?.id ?? ''
        })
      })
      .catch((e: unknown) => !cancelled && setError({ message: e instanceof Error ? e.message : String(e), code: e instanceof GqlError ? e.code : undefined }))
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  const period: PeriodRow | undefined = tk?.periods.find((p) => p.id === periodId)

  useEffect(() => {
    if (!tk || !period) return
    let cancelled = false
    setCards(null)
    fetchExportCards(period.id, tk.schedule.employees)
      .then((c) => !cancelled && setCards(c))
      .catch((e: unknown) => !cancelled && setError({ message: e instanceof Error ? e.message : String(e), code: e instanceof GqlError ? e.code : undefined }))
    return () => {
      cancelled = true
    }
  }, [tk, periodId, reloadKey])

  const live = useMemo(() => (tk && period ? computePeriod(tk, period.start, period.end) : null), [tk, periodId])

  if (error) {
    return (
      <div class="staff-page">
        <h1>Payroll</h1>
        {error.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load payroll: {error.message}</p>}
      </div>
    )
  }
  if (!tk || !setup) {
    return (
      <div class="staff-page">
        <h1>Payroll</h1>
        <p class="staff-muted">Loading payroll…</p>
      </div>
    )
  }

  const profileRow = setup.profiles.find((p) => p.active) ?? setup.profiles[0]
  const payrollIds: Record<string, string | null> = Object.fromEntries(tk.schedule.employees.map((e) => [e.id, e.payrollId]))
  const periodExports = exports.filter((e) => e.periodId === periodId)
  const latest = periodExports[periodExports.length - 1]
  const waiting = adjustments.filter((a) => a.exportId === null && a.targetPeriodId === periodId)
  const expected = (live?.cards ?? []).filter((c) => !c.isAgency).map((c) => ({ id: c.employeeId, name: live!.employees.find((e) => e.id === c.employeeId)?.name ?? c.employeeId }))
  const problems: Problem[] =
    period && profileRow && cards
      ? validateExport({ period: { id: period.id, start: period.start, end: period.end, status: period.status }, today, expectedEmployeeIds: expected, cards, codeMap: setup.codeMap, profile: profileRow.profile, adjustments: waiting, payrollIds })
      : []
  const approved = cards ? expected.filter((e) => cards.some((c) => c.employeeId === e.id && (c.status === 'director_approved' || c.status === 'exported'))).length : 0
  const agencyFor = () =>
    (live?.cards ?? [])
      .filter((c) => c.isAgency && c.agencyLines.length > 0)
      .map((c) => ({ name: live!.employees.find((e) => e.id === c.employeeId)?.name ?? c.employeeId, hours: c.agencyLines.reduce((s, l) => s + l.hours, 0), amount: c.agencyLines.reduce((s, l) => s + l.amount, 0) }))

  const fail = (e: unknown) => setNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) })

  /** Builds the files for a saved export (the file text is the stored one; the summary is rebuilt from the frozen snapshot). */
  const summaryFor = (e: SavedExport) => {
    const snap = parseSnapshot(e.snapshot)
    if (!snap || !setup) return null
    const rows = buildRows(snap, { granularity: 'per_employee' }, setup.codeMap)
    const meta = { version: e.exportVersion, reason: e.reason, fileName: e.fileName, checksum: e.checksum, sentBy: e.sentBy, sentAt: e.sentAt !== null ? minuteToPlatform(e.sentAt) : '', delivery: e.delivery || 'Download', agency: agencyFor() }
    return { snap, rows, meta }
  }

  const downloadCsv = async (e: SavedExport) => {
    const sum = await sha256Hex(e.contents)
    if (sum !== e.checksum) setNotice({ tone: 'error', text: 'Warning: the saved file no longer matches its checksum. Do not send it; re-export from the snapshot instead.' })
    download(e.fileName, e.contents, 'text/csv')
  }
  const downloadPdf = (e: SavedExport) => {
    const s = summaryFor(e)
    if (!s) return fail(new Error('The saved snapshot could not be read.'))
    download(e.fileName.replace(/\.[a-z]+$/i, '') + '_summary.pdf', buildSummaryPdf(s.snap, s.rows, s.meta) as unknown as BlobPart, 'application/pdf')
  }

  const sendNow = async () => {
    if (!period || !profileRow || !cards) return
    setBusy(true)
    setNotice(null)
    try {
      const snapshot = buildSnapshot({ community: tk?.schedule.communityName ?? 'Your community', period: { id: period.id, start: period.start, end: period.end, status: period.status }, takenAt: nowMinutes(), cards, adjustments: waiting, payrollIds })
      const version = nextVersion(periodExports.map((e) => e.exportVersion))
      const file = renderFile(snapshot, profileRow.profile, setup.codeMap, version)
      const off = reconcile(snapshot, file.rows)
      if (off.length > 0) throw new Error(off.map((p) => p.message).join(' '))
      const checksum = await sha256Hex(file.contents)
      const saved = tk.savedTimecards.filter((t) => t.periodId === period.id)
      await saveExport({
        period,
        exportVersion: version,
        reason: '',
        fileName: file.fileName,
        checksum,
        rows: file.totals.rows,
        totalHours: file.totals.hours,
        totalAmount: file.totals.amount,
        by: MANAGER,
        delivery: 'download',
        snapshot,
        contents: file.contents,
        markSent: true,
        adjustmentIds: snapshot.adjustments.map((a) => a.id),
        timecardRows: saved.map((t) => ({ id: t.id, version: t.version })),
      })
      const agency = (live?.cards ?? []).filter((c) => c.isAgency).flatMap((c) => c.agencyLines.map((l) => ({ ...l, employeeName: live!.employees.find((e) => e.id === c.employeeId)?.name ?? c.employeeId, agency: 'Agency' })))
      if (agency.length > 0) await saveAgencyLines(period.id, agency, MANAGER)
      setNotice({ tone: 'ok', text: `Payroll file created: ${file.fileName}, ${file.totals.rows} rows, ${file.totals.hours} hours, ${formatMoney(file.totals.amount)}. The timecards are now locked as sent.` })
      setReloadKey((n) => n + 1)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const resend = async () => {
    if (!period || !profileRow || !latest) return
    setBusy(true)
    setNotice(null)
    try {
      const snapshot = parseSnapshot(latest.snapshot)
      if (!snapshot) throw new Error('The saved snapshot could not be read.')
      const found = validateExport({ period: { id: period.id, start: period.start, end: period.end, status: period.status }, today, expectedEmployeeIds: [], cards: cardsFromSnapshot(snapshot), codeMap: setup.codeMap, profile: profileRow.profile, adjustments: [], payrollIds, resend: true })
      if (found.length > 0) throw new Error(found.map((p) => p.message).join(' '))
      const version = nextVersion(periodExports.map((e) => e.exportVersion))
      const file = renderFile(snapshot, profileRow.profile, setup.codeMap, version)
      const off = reconcile(snapshot, file.rows)
      if (off.length > 0) throw new Error(off.map((p) => p.message).join(' '))
      await saveExport({
        period,
        exportVersion: version,
        reason: reason.trim(),
        fileName: file.fileName,
        checksum: await sha256Hex(file.contents),
        rows: file.totals.rows,
        totalHours: file.totals.hours,
        totalAmount: file.totals.amount,
        by: MANAGER,
        delivery: 'download',
        snapshot,
        contents: file.contents,
        markSent: false,
        adjustmentIds: [],
        timecardRows: [],
      })
      setReason('')
      setNotice({ tone: 'ok', text: `Version ${version} created from the saved snapshot. The money is unchanged.` })
      setReloadKey((n) => n + 1)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const ack = async (e: SavedExport) => {
    try {
      await acknowledgeExport(e)
      setReloadKey((n) => n + 1)
    } catch (err) {
      fail(err)
    }
  }

  // ---- what to show
  const okLine = (ok: boolean, text: string, detail?: string[]) => (
    <li class={ok ? 'pay-ok' : 'pay-no'}>
      <span aria-hidden="true">{ok ? '✓' : '✕'}</span>
      <span>
        {text}
        {detail && detail.length > 0 && (
          <ul class="pay-detail">
            {detail.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        )}
      </span>
    </li>
  )
  const by = (kind: Problem['kind']) => problems.filter((p) => p.kind === kind).map((p) => p.message)
  const sentState = period?.status === 'exported' || latest !== undefined

  const preview = (() => {
    if (!profileRow || !cards || problems.length > 0 || sentState) return null
    const snapshot = buildSnapshot({ community: tk?.schedule.communityName ?? 'Your community', period: { id: period!.id, start: period!.start, end: period!.end, status: period!.status }, takenAt: 0, cards, adjustments: waiting, payrollIds })
    return renderFile(snapshot, profileRow.profile, setup.codeMap, nextVersion(periodExports.map((e) => e.exportVersion)))
  })()

  const shownExport = exports.find((e) => e.id === shown) ?? latest
  const shownSummary = shownExport ? summaryFor(shownExport) : null

  return (
    <div class="staff-page sch-page">
      <div class="staff-panel-head">
        <div>
          <span class="staff-lbl">Payroll · care staff · test data</span>
          <h1>Payroll export</h1>
          <span class="staff-muted">Approved hours go out as a file. Nothing here is built from live punches: it comes from the timecards as they were when signed.</span>
        </div>
        <Link href="/timecards" class="staff-button">
          Back to Timecards
        </Link>
      </div>

      <div class="sch-seg" role="tablist" aria-label="Payroll sections">
        {(
          [
            ['send', 'Send to payroll'],
            ['history', 'History'],
            ['adjustments', 'Adjustments'],
            ['setup', 'Setup'],
            ['api', 'API and webhooks'],
          ] as Array<[Tab, string]>
        ).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} class={`sch-seg-btn${tab === key ? ' sch-seg-on' : ''}`} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>

      {notice && (
        <p class={`tc-notice tc-notice-${notice.tone}`} role="status">
          {notice.text}
        </p>
      )}

      {tab !== 'setup' && tab !== 'history' && tab !== 'api' && (
        <label class="pay-period">
          Pay period
          <select value={periodId} onChange={(e) => { setPeriodId((e.target as HTMLSelectElement).value); setNotice(null); setShown(null) }}>
            {tk.periods.map((p) => (
              <option key={p.id} value={p.id}>
                {periodLabel(p)} ({p.status === 'exported' ? 'sent' : p.status})
              </option>
            ))}
          </select>
        </label>
      )}

      {tab === 'send' && period && profileRow && (
        <section class="staff-panel pay-send">
          <h2>Send approved hours to payroll</h2>
          {!cards ? (
            <p class="staff-muted">Checking the timecards…</p>
          ) : sentState ? (
            <>
              <p class="tc-notice tc-notice-ok">
                This pay period was sent as version {latest?.exportVersion ?? 1}. Its timecards are locked. To send the file again (for example after changing the file layout), create a new version below.
              </p>
              <div class="pay-resend">
                <label>
                  Why send it again?
                  <input type="text" value={reason} placeholder="Payroll asked for a new file" onInput={(e) => setReason((e.target as HTMLInputElement).value)} />
                </label>
                <button type="button" class="staff-button staff-button-primary" disabled={busy || reason.trim().length < 3} onClick={() => void resend()}>
                  {busy ? 'Working…' : 'Create a new version'}
                </button>
              </div>
              <p class="staff-note">A new version is made from the saved snapshot, so the hours and money cannot change. Corrections go in the Adjustments tab and ride in the next period's file.</p>
            </>
          ) : (
            <>
              <p class="staff-muted">Everything below must be green before the file can be created.</p>
              <ul class="pay-checks">
                {okLine(by('period_not_ended').length === 0, `The pay period has ended (${periodLabel(period)})`, by('period_not_ended'))}
                {okLine(approved === expected.length && expected.length > 0, `Every payroll timecard is signed off by the director (${approved} of ${expected.length})`, by('not_approved'))}
                {okLine(by('missing_payroll_id').length === 0, 'Every employee has a payroll ID', by('missing_payroll_id'))}
                {okLine(by('unmapped_code').length === 0, 'Every pay code in use is mapped to a payroll earning code', by('unmapped_code'))}
                {okLine(by('no_columns').length === 0, `The export profile “${profileRow.profile.name}” has columns`, by('no_columns'))}
              </ul>
              {problems.some((p) => p.kind === 'unmapped_code' || p.kind === 'missing_payroll_id' || p.kind === 'no_columns') && (
                <p class="staff-note">
                  Fix pay codes and the file layout in the <button type="button" class="pay-link" onClick={() => setTab('setup')}>Setup</button> tab. Payroll IDs are on each employee's record.
                </p>
              )}
              {waiting.length > 0 && <p class="staff-note">{waiting.length} correction{waiting.length === 1 ? '' : 's'} from an earlier period will be included in this file.</p>}
              {preview && (
                <div class="pay-preview">
                  <b>
                    What will be sent: {preview.totals.rows} rows · {preview.totals.hours} hours · {formatMoney(preview.totals.amount)} · {preview.fileName}
                  </b>
                  <pre>{preview.contents.split('\r\n').slice(0, 9).join('\n')}{preview.totals.rows > 8 ? '\n…' : ''}</pre>
                </div>
              )}
              <div class="pay-delivery">
                <label>
                  How it is delivered
                  <select value="download" disabled>
                    <option value="download">Download the file</option>
                    <option value="sftp">Send to the provider's SFTP (BlueStep turns this on)</option>
                    <option value="email">Expiring email link (BlueStep turns this on)</option>
                  </select>
                </label>
                <button type="button" class="staff-button staff-button-primary" disabled={problems.length > 0 || busy || !preview} onClick={() => void sendNow()}>
                  {busy ? 'Creating…' : 'Create payroll file'}
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {tab === 'send' && shownExport && shownSummary && (
        <section class="staff-panel pay-result">
          <div class="staff-panel-head">
            <div>
              <h2>
                Version {shownExport.exportVersion} · {shownExport.fileName}
              </h2>
              <span class="staff-muted">
                {shownExport.rows} rows · {shownExport.totalHours} hours · {formatMoney(shownExport.totalAmount)} · checksum {shownExport.checksum.slice(0, 12)}…
              </span>
            </div>
            <div class="tc-actions">
              <button type="button" class="staff-button staff-button-primary" onClick={() => void downloadCsv(shownExport)}>
                Download CSV
              </button>
              <button type="button" class="staff-button" onClick={() => downloadPdf(shownExport)}>
                Download summary PDF
              </button>
            </div>
          </div>
          <h3>The file</h3>
          <pre class="pay-file">{shownExport.contents}</pre>
          <h3>The summary PDF</h3>
          <pre class="pay-file">{summaryLines(shownSummary.snap, shownSummary.rows, shownSummary.meta).map((l) => l.text).join('\n')}</pre>
        </section>
      )}

      {tab === 'history' && (
        <section class="staff-panel">
          <h2>Everything sent to payroll</h2>
          {exports.length === 0 ? (
            <p class="staff-muted">Nothing has been sent yet.</p>
          ) : (
            <div class="tc-wrap">
              <table class="pay-table">
                <thead>
                  <tr>
                    <th>Pay period</th>
                    <th>Version</th>
                    <th>Sent</th>
                    <th>By</th>
                    <th>Rows</th>
                    <th>Hours</th>
                    <th>Amount</th>
                    <th>Checksum</th>
                    <th>Payroll received it</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {[...exports].reverse().map((e) => {
                    const p = tk.periods.find((x) => x.id === e.periodId)
                    return (
                      <tr key={e.id}>
                        <td>{p ? periodLabel(p) : e.periodId}</td>
                        <td>
                          v{e.exportVersion}
                          {e.reason ? <span class="staff-sub"> · {e.reason}</span> : null}
                        </td>
                        <td>{e.sentAt !== null ? minuteToPlatform(e.sentAt) : ''}</td>
                        <td>{e.sentBy}</td>
                        <td>{e.rows}</td>
                        <td>{e.totalHours}</td>
                        <td>{formatMoney(e.totalAmount)}</td>
                        <td title={e.checksum}>{e.checksum.slice(0, 10)}…</td>
                        <td>{e.acknowledgedAt !== null ? minuteToPlatform(e.acknowledgedAt) : <button type="button" class="staff-button" onClick={() => void ack(e)}>Mark received</button>}</td>
                        <td class="pay-row-actions">
                          <button type="button" class="staff-button" onClick={() => void downloadCsv(e)}>
                            CSV
                          </button>
                          <button type="button" class="staff-button" onClick={() => downloadPdf(e)}>
                            PDF
                          </button>
                          <button type="button" class="staff-button" onClick={() => { setPeriodId(e.periodId); setShown(e.id); setTab('send') }}>
                            View
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'adjustments' && (
        <AdjustmentsTab tk={tk} adjustments={adjustments} periodId={periodId} onSaved={() => setReloadKey((n) => n + 1)} onError={fail} onNotice={(t) => setNotice({ tone: 'ok', text: t })} />
      )}

      {tab === 'setup' && <PayrollSetup setup={setup} tk={tk} cards={cards} onSaved={() => setReloadKey((n) => n + 1)} onNotice={(n) => setNotice(n)} />}

      {tab === 'api' && <ApiSetup onNotice={(n) => setNotice(n)} />}
    </div>
  )
}

interface AdjProps {
  tk: TimekeepingData
  adjustments: PayrollAdjustment[]
  periodId: string
  onSaved: () => void
  onError: (e: unknown) => void
  onNotice: (text: string) => void
}

/** Corrections found after a period was sent. They are never edited into the sent file: they ride in the next period's file. */
function AdjustmentsTab({ tk, adjustments, onSaved, onError, onNotice }: AdjProps) {
  const sent = tk.periods.filter((p) => p.status === 'exported')
  const [original, setOriginal] = useState(sent[sent.length - 1]?.id ?? '')
  const [employeeId, setEmployeeId] = useState('')
  const [code, setCode] = useState<PayCode>('REG')
  const [hours, setHours] = useState('')
  const [amount, setAmount] = useState('')
  const [why, setWhy] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const orig = tk.periods.find((p) => p.id === original)
  const target = orig ? tk.periods.find((p) => p.start > orig.end && p.status === 'open') : undefined
  const people = tk.schedule.employees.filter((e) => e.employmentType !== 'agency')

  const submit = async () => {
    const h = Number(hours || 0)
    const a = Number(amount || 0)
    if (!orig) return setProblem('Only a pay period that was already sent can have a payroll adjustment. Fix an open period on the timecard instead.')
    if (!target) return setProblem('There is no later open pay period to carry the adjustment.')
    const person = people.find((e) => e.id === employeeId)
    if (!person) return setProblem('Choose who it is for.')
    if (Number.isNaN(h) || Number.isNaN(a) || (h === 0 && a === 0)) return setProblem('Enter the hours or the amount (they can be negative to take money back).')
    if (why.trim().length < 3) return setProblem('Give a reason, in a few words.')
    setBusy(true)
    setProblem(null)
    try {
      await createAdjustment({ employeeId: person.id, employeeName: person.name, originalPeriodId: orig.id, targetPeriodId: target.id, payCode: code, hours: h, amount: a, reason: why.trim(), by: MANAGER })
      setHours('')
      setAmount('')
      setWhy('')
      onNotice(`Adjustment saved for ${person.name}. It will be in the file for ${periodLabel(target)}.`)
      onSaved()
    } catch (e) {
      onError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section class="staff-panel">
      <h2>Payroll adjustments</h2>
      <p class="staff-muted">A correction after a pay period was sent never changes the sent file. It becomes an adjustment line in the next period's file, with the period it belongs to.</p>
      <div class="pay-adj-form">
        <label>
          Sent pay period to correct
          <select value={original} onChange={(e) => setOriginal((e.target as HTMLSelectElement).value)}>
            {sent.length === 0 && <option value="">No pay period has been sent yet</option>}
            {sent.map((p) => (
              <option key={p.id} value={p.id}>
                {periodLabel(p)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Employee
          <select value={employeeId} onChange={(e) => setEmployeeId((e.target as HTMLSelectElement).value)}>
            <option value="">Choose…</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Pay code
          <select value={code} onChange={(e) => setCode((e.target as HTMLSelectElement).value as PayCode)}>
            {PAY_CODES.map((c) => (
              <option key={c} value={c}>
                {CODE_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Hours
          <input type="number" step="0.01" value={hours} onInput={(e) => setHours((e.target as HTMLInputElement).value)} />
        </label>
        <label>
          Amount ($)
          <input type="number" step="0.01" value={amount} onInput={(e) => setAmount((e.target as HTMLInputElement).value)} />
        </label>
        <label class="pay-wide">
          Why
          <input type="text" value={why} placeholder="Break was recorded wrong" onInput={(e) => setWhy((e.target as HTMLInputElement).value)} />
        </label>
        {target && <p class="staff-note pay-wide">It will go into the file for {periodLabel(target)}.</p>}
        {problem && <p class="clock-bad pay-wide">{problem}</p>}
        <button type="button" class="staff-button staff-button-primary" disabled={busy || sent.length === 0} onClick={() => void submit()}>
          {busy ? 'Saving…' : 'Save adjustment'}
        </button>
      </div>

      <h3>All adjustments</h3>
      {adjustments.length === 0 ? (
        <p class="staff-muted">None yet.</p>
      ) : (
        <div class="tc-wrap">
          <table class="pay-table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>For period</th>
                <th>Pay code</th>
                <th>Hours</th>
                <th>Amount</th>
                <th>Reason</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {adjustments.map((a) => (
                <tr key={a.id}>
                  <td>{a.employeeName}</td>
                  <td>{a.originalPeriod ? formatDate(a.originalPeriod, 'MM/DD/YYYY') : ''}</td>
                  <td>{CODE_LABEL[a.payCode]}</td>
                  <td>{a.hours}</td>
                  <td>{formatMoney(a.amount)}</td>
                  <td>{a.reason}</td>
                  <td>{a.exportId ? 'Sent' : 'Waiting for the next file'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
