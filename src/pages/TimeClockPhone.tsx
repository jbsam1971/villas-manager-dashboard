import { useEffect, useMemo, useState } from 'preact/hooks'
import { fetchEmployeeDetail } from '../lib/staff.ts'
import { addDays } from '../lib/scheduling/calc.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { SignOffDialog } from '../components/SignOffDialog.tsx'
import { canSign, hasDrifted, ledgerBalance } from '../lib/timekeeping/approvals.ts'
import type { LedgerRow } from '../lib/timekeeping/approvals.ts'
import { saveSignature } from '../lib/timekeeping/approvalsData.ts'
import { computePeriod, fetchTimekeepingData, nowMinutes } from '../lib/timekeeping/data.ts'
import type { TimekeepingData } from '../lib/timekeeping/data.ts'
import { deviceFor, fetchClockSetup, queuedToWrite, recordPunch, submitFixRequest } from '../lib/timekeeping/clock.ts'
import type { ClockSetup } from '../lib/timekeeping/clock.ts'
import { clockText, parseClockInput } from '../lib/timekeeping/display.ts'
import { dateOfMinute, minuteOfDate } from '../lib/timekeeping/engine.ts'
import { checkPunch, clockStatus, availableActions, FakeFaceMatch, serverTimeForQueued, statusLine, syncQueue, validateFixRequest } from '../lib/timekeeping/punchrules.ts'
import type { LocationResult, PhotoResult, PunchCheck, QueuedPunch } from '../lib/timekeeping/punchrules.ts'
import type { Punch, PunchType } from '../lib/timekeeping/types.ts'
import './staff.css'
import './timeclock.css'

const QUEUE_KEY = 'villas.timeclock.queue'
const face = new FakeFaceMatch()

const TYPE_LABEL: Record<PunchType, string> = { in: 'Clock in', out: 'Clock out', break_start: 'Start break', break_end: 'End break' }
const TYPE_NOUN: Record<PunchType, string> = { in: 'clock-in', out: 'clock-out', break_start: 'break start', break_end: 'break end' }

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function shortDate(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${Number(m)}/${Number(d)}`
}

function loadQueue(): QueuedPunch[] {
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY)
    return raw ? (JSON.parse(raw) as QueuedPunch[]) : []
  } catch {
    return []
  }
}

function saveQueue(q: QueuedPunch[]): void {
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(q))
  } catch {
    // Storage can be blocked (private window); the queue then only lives until the page closes.
  }
}

interface Sim {
  location: 'inside' | 'outside' | 'blocked' | 'real'
  photo: 'match' | 'mismatch' | 'blocked' | 'camera'
  online: boolean
  device: 'registered' | 'unregistered'
  /** "6:05 AM" or blank for the real time. */
  clock: string
  /** How many minutes the phone's own clock is ahead of the server's (offline demo). */
  skew: number
}

const DEFAULT_SIM: Sim = { location: 'inside', photo: 'match', online: true, device: 'registered', clock: '', skew: 0 }

interface Outcome {
  tone: 'ok' | 'refused' | 'queued' | 'info'
  title: string
  lines: string[]
  warnings: string[]
  checks: PunchCheck[]
}

async function resolveLocation(sim: Sim, home: { lat: number; lng: number } | null): Promise<LocationResult> {
  const base = home ?? { lat: 0, lng: 0 }
  if (sim.location === 'blocked') return { kind: 'unavailable' }
  if (sim.location === 'inside') return { kind: 'point', point: { lat: base.lat + 0.0001, lng: base.lng + 0.0001 } }
  if (sim.location === 'outside') return { kind: 'point', point: { lat: base.lat + 0.01, lng: base.lng } }
  if (!('geolocation' in navigator)) return { kind: 'unavailable' }
  return new Promise<LocationResult>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ kind: 'point', point: { lat: p.coords.latitude, lng: p.coords.longitude } }),
      () => resolve({ kind: 'unavailable' }),
      { enableHighAccuracy: true, timeout: 8000 },
    )
  })
}

/** Opens the camera for a moment to take a frame. The picture is never kept or sent; it only proves the camera works. */
async function takeFrame(): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } })
  try {
    const video = document.createElement('video')
    video.muted = true
    video.srcObject = stream
    await video.play()
    await new Promise((r) => setTimeout(r, 400))
  } finally {
    stream.getTracks().forEach((t) => t.stop())
  }
}

async function resolvePhoto(sim: Sim, employeeId: string, required: boolean): Promise<PhotoResult> {
  if (!required) return { kind: 'none' }
  if (sim.photo === 'blocked') return { kind: 'unavailable' }
  if (sim.photo === 'camera') {
    try {
      await takeFrame()
    } catch {
      return { kind: 'unavailable' }
    }
  }
  return { kind: 'score', score: await face.score(employeeId, { simulate: sim.photo === 'mismatch' ? 'mismatch' : 'match' }) }
}

/**
 * Staff phone · time clock (design: "Staff phone · time clock"). Clock in and out, start and end a break, with the rules
 * checked on the spot and a plain reason when a punch is refused. Without a connection punches wait on the phone and are
 * sent later. "Fix a punch" asks the supervisor for a correction. The "Testing tools" box stands in for what a real phone
 * provides (its location, camera, connection and clock) so every case can be tried from a desktop.
 */
export function TimeClockPhone() {
  const [tk, setTk] = useState<TimekeepingData | null>(null)
  const [setup, setSetup] = useState<ClockSetup | null>(null)
  const [selected, setSelected] = useState('')
  const [credential, setCredential] = useState<string | null>(null)
  const [error, setError] = useState<{ message: string; code?: string } | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [tick, setTick] = useState(0)
  const [sim, setSim] = useState<Sim>(DEFAULT_SIM)
  const patch = (p: Partial<Sim>) => setSim((cur) => ({ ...cur, ...p }))
  const [queue, setQueue] = useState<QueuedPunch[]>(loadQueue)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [fix, setFix] = useState<{ prefill?: { date: string; type: PunchType; time: string } } | null>(null)
  const [confirming, setConfirming] = useState(false)

  const fail = (err: unknown) => setError({ message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 20_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchTimekeepingData(), fetchClockSetup()])
      .then(([data, s]) => {
        if (cancelled) return
        setTk(data)
        setSetup(s)
        setSelected((cur) => cur || data.schedule.employees.find((e) => e.status === 'Active' && !e.agencyRate)?.id || data.schedule.employees[0]?.id || '')
      })
      .catch((e: unknown) => !cancelled && fail(e))
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  const employee = tk?.schedule.employees.find((e) => e.id === selected) ?? null

  useEffect(() => {
    if (!employee) return
    let cancelled = false
    setCredential(null)
    fetchEmployeeDetail(employee.recordId)
      .then((d) => {
        if (cancelled || !d) return
        const alert = d.attention.find((a) => a.tone === 'high' && /expire|not on file/i.test(a.title))
        setCredential(alert?.title ?? null)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [employee?.recordId])

  const today = localToday()
  const parsedClock = sim.clock.trim() ? parseClockInput(sim.clock) : null
  const now = parsedClock !== null ? minuteOfDate(today, parsedClock) : nowMinutes()
  void tick

  const myQueue = queue.filter((q) => q.employeeId === selected)
  const punches: Punch[] = useMemo(() => {
    if (!tk) return []
    const queued: Punch[] = myQueue.map((q) => ({ id: `queued-${q.localId}`, employeeId: q.employeeId, type: q.type, at: q.deviceTime - sim.skew }))
    return [...tk.effectivePunches.filter((p) => p.employeeId === selected), ...queued]
  }, [tk, queue, selected, sim.skew])
  const status = clockStatus(punches, selected, now, setup?.policy.maxShiftHours ?? 16)

  if (error) {
    return (
      <div class="clock-phone">
        <div class="clock-body">{error.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load the time clock: {error.message}</p>}</div>
      </div>
    )
  }
  if (!tk || !setup || !employee) {
    return (
      <div class="clock-phone">
        <div class="clock-body">
          <p class="staff-muted">Loading the time clock…</p>
        </div>
      </div>
    )
  }

  const firstName = employee.name.split(' ')[0]
  const hour = Math.floor((((now % 1440) + 1440) % 1440) / 60)
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const todayShift = tk.schedule.shifts
    .filter((s) => s.employeeId === selected && s.date === today && s.status !== 'cancelled' && s.status !== 'open')
    .sort((a, b) => a.startMin - b.startMin)[0]
  const { device, name: deviceName } = deviceFor(setup, 'phone', sim.device === 'unregistered' ? false : undefined)

  async function punch(type: PunchType) {
    if (!tk || !setup || !employee) return
    setBusy(type)
    setOutcome(null)
    try {
      const needsPlace = type === 'in' || type === 'out'
      const location = needsPlace ? await resolveLocation(sim, setup.policy.location) : ({ kind: 'unavailable' } as LocationResult)
      const photo = needsPlace ? await resolvePhoto(sim, employee.id, setup.policy.photoRequired) : ({ kind: 'none' } as PhotoResult)
      const decision = checkPunch({ type, at: now, employeeId: employee.id, status, shifts: tk.schedule.shifts, policy: setup.policy, device, location, photo })
      if (!decision.allowed) {
        setOutcome({ tone: 'refused', title: `${TYPE_LABEL[type]} was not recorded`, lines: decision.reasons, warnings: [], checks: decision.checks })
        return
      }
      const point = location.kind === 'point' ? location.point : null
      const score = photo.kind === 'score' ? photo.score : null
      if (!sim.online) {
        const q: QueuedPunch = {
          localId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          employeeId: employee.id,
          employeeName: employee.name,
          type,
          deviceTime: now + sim.skew,
          shiftId: decision.shiftId,
          lat: point?.lat ?? null,
          lng: point?.lng ?? null,
          inside: decision.inside,
          photoScore: score,
        }
        const next = [...queue, q]
        setQueue(next)
        saveQueue(next)
        setOutcome({ tone: 'queued', title: `${TYPE_LABEL[type]} saved on this phone`, lines: [`Recorded at ${clockText(now + sim.skew)} by this phone's clock. It is sent when you're back online.`], warnings: decision.warnings, checks: decision.checks })
        return
      }
      await recordPunch({ employeeId: employee.id, employeeName: employee.name, type, at: now, deviceTime: now + sim.skew, deviceName, lat: point?.lat ?? null, lng: point?.lng ?? null, inside: decision.inside, photoScore: score, shiftId: decision.shiftId, offline: false })
      setOutcome({ tone: 'ok', title: `${TYPE_LABEL[type]} recorded at ${clockText(now)}`, lines: [], warnings: decision.warnings, checks: decision.checks })
      setReloadKey((n) => n + 1)
    } catch (e) {
      setOutcome({ tone: 'refused', title: 'Something went wrong', lines: [e instanceof Error ? e.message : String(e), 'Nothing was recorded. Try again.'], warnings: [], checks: [] })
    } finally {
      setBusy(null)
    }
  }

  async function sendQueued() {
    if (!setup) return
    setBusy('sync')
    setOutcome(null)
    let current = queue
    const result = await syncQueue(queue, async (q) => {
      const serverAt = serverTimeForQueued(q.deviceTime, now + sim.skew, now)
      await recordPunch(queuedToWrite(q, serverAt, deviceName))
      current = current.filter((x) => x.localId !== q.localId)
      setQueue(current)
      saveQueue(current)
    })
    setBusy(null)
    if (result.failed.length > 0) setOutcome({ tone: 'refused', title: 'Some punches are still waiting', lines: [`${result.failed[0].message}. ${result.remaining.length} still on this phone; they will be tried again.`], warnings: [], checks: [] })
    else setOutcome({ tone: 'ok', title: `${result.sent.length} saved punch${result.sent.length === 1 ? '' : 'es'} sent`, lines: sim.skew !== 0 ? [`This phone's clock was ${Math.abs(sim.skew)} minutes ${sim.skew > 0 ? 'ahead' : 'behind'}. The times were corrected${Math.abs(sim.skew) > (tk?.settings.offlineGapMin ?? 10) ? ', and a gap that large is flagged for your supervisor.' : '.'}`] : [], warnings: [], checks: [] })
    setReloadKey((n) => n + 1)
  }

  // ---- what to show under the clock
  const card = computePeriod(tk, addDays(today, -14), today, now).cards.find((c) => c.employeeId === selected)
  const periodStart = tk.periods.find((p) => today >= p.start && today <= p.end)
  const periodCard = periodStart ? computePeriod(tk, periodStart.start, periodStart.end, now).cards.find((c) => c.employeeId === selected) : undefined
  const pendingFixes = tk.adjustments.filter((a) => a.employeeId === selected && a.status === 'pending')
  const missed = (card?.exceptions ?? [])
    .filter((e) => (e.type === 'missed_out' || e.type === 'missed_in') && e.status === 'open')
    .filter((e) => !pendingFixes.some((a) => a.newTime !== null && (dateOfMinute(a.newTime) === e.date || dateOfMinute(a.newTime) === addDays(e.date, 1))))
  const mine = tk.adjustments.filter((a) => a.employeeId === selected && a.via === 'employee').sort((a, b) => (b.requestedAt ?? 0) - (a.requestedAt ?? 0)).slice(0, 4)
  const ledger: LedgerRow[] = tk.balances.map((b) => ({ employeeId: b.employeeId, type: b.type, entry: b.entry, hours: b.hours, periodId: b.periodId }))
  const pto = ledgerBalance(ledger, selected, 'pto')
  const sick = ledgerBalance(ledger, selected, 'sick')

  // The timecard to confirm: the latest pay period that has ended and has this person on it.
  const endedPeriod = [...tk.periods].filter((p) => p.end < today).pop()
  const endedCard = endedPeriod ? computePeriod(tk, endedPeriod.start, endedPeriod.end).cards.find((c) => c.employeeId === selected) : undefined
  const endedSaved = endedPeriod ? tk.savedTimecards.find((t) => t.periodId === endedPeriod.id && t.employeeId === selected) : undefined
  const endedStatus = endedSaved && endedCard && hasDrifted(endedSaved, endedCard) && endedSaved.status !== 'exported' ? 'open' : (endedSaved?.status ?? 'open')
  const confirmVerdict =
    endedPeriod && endedCard
      ? canSign('confirm', { status: endedStatus, blocking: endedCard.blocking + pendingFixes.length, isAgency: endedCard.isAgency, periodEnded: true, periodState: endedPeriod.status })
      : null

  const actions = availableActions(status.state)

  return (
    <div class="clock-phone">
      <div class="clock-head">
        <span class="staff-lbl">Time clock</span>
        <h1>
          {greeting}, {firstName}
        </h1>
        <span class="clock-sub">
          {todayShift ? `Today: ${clockText(todayShift.startMin)} – ${clockText(todayShift.endMin)}` : 'No shift scheduled today'}
          {employee.position ? ` · ${employee.position}` : ''}
        </span>
        <select aria-label="Viewing as" value={selected} onChange={(ev) => { setSelected((ev.target as HTMLSelectElement).value); setOutcome(null) }}>
          {tk.schedule.employees
            .filter((e) => e.status === 'Active')
            .map((x) => (
              <option key={x.id} value={x.id}>
                Viewing as {x.name}
              </option>
            ))}
        </select>
      </div>

      <div class="clock-body">
        {!sim.online && <p class="clock-offline">No connection. Punches are saved on this phone and sent when you're back online.</p>}
        {myQueue.length > 0 && (
          <section class="clock-queue">
            <b>
              {myQueue.length} punch{myQueue.length === 1 ? '' : 'es'} waiting to be sent
            </b>
            <span>{myQueue.map((q) => `${TYPE_NOUN[q.type]} ${clockText(q.deviceTime)}`).join(' · ')}</span>
            <button type="button" class="staff-button" disabled={!sim.online || busy !== null} onClick={sendQueued}>
              {busy === 'sync' ? 'Sending…' : 'Send now'}
            </button>
          </section>
        )}

        <section class="staff-panel clock-card">
          <div class="clock-time" aria-live="off">
            {clockText(now)}
          </div>
          <p class="clock-status" data-state={status.state}>
            {statusLine(status, now)}
          </p>
          <div class="clock-actions">
            {actions.map((t) => (
              <button key={t} type="button" class={`staff-button${t === 'in' || t === 'out' || t === 'break_end' ? ' staff-button-primary' : ''}`} disabled={busy !== null} onClick={() => punch(t)}>
                {busy === t ? 'Checking…' : TYPE_LABEL[t]}
              </button>
            ))}
            <button type="button" class="staff-button" onClick={() => setFix({})}>
              Fix a punch
            </button>
          </div>
        </section>

        {outcome && (
          <section class={`clock-outcome clock-outcome-${outcome.tone}`} role="status">
            <b>{outcome.title}</b>
            {outcome.lines.map((l) => (
              <span key={l}>{l}</span>
            ))}
            {outcome.checks.length > 0 && (
              <ul class="clock-checks">
                {outcome.checks.map((c) => (
                  <li key={c.label} class={c.ok ? 'ok' : 'no'}>
                    <span aria-hidden="true">{c.ok ? '✓' : '✕'}</span>
                    {c.label}
                  </li>
                ))}
              </ul>
            )}
            {outcome.warnings.map((w) => (
              <span key={w} class="clock-warn">
                {w}
              </span>
            ))}
          </section>
        )}

        {missed.map((e) => (
          <section key={e.key} class="clock-alert">
            <b>
              {e.type === 'missed_out' ? 'Missed clock-out' : 'Missed clock-in'} {shortDate(e.date)}
            </b>
            <span>Tell us when you {e.type === 'missed_out' ? 'left' : 'started'} so your timecard can be approved. Your supervisor will confirm it.</span>
            <button
              type="button"
              class="staff-button"
              onClick={() => {
                const s = tk.schedule.shifts.find((x) => x.id === e.shiftId)
                setFix({ prefill: { date: e.date, type: e.type === 'missed_out' ? 'out' : 'in', time: s ? clockText(e.type === 'missed_out' ? s.endMin : s.startMin) : '' } })
              }}
            >
              {e.type === 'missed_out' ? 'Tell us when you left' : 'Tell us when you started'}
            </button>
          </section>
        ))}

        {fix && (
          <FixPunch
            key={JSON.stringify(fix.prefill ?? {})}
            employeeId={employee.id}
            employeeName={employee.name}
            punches={punches.filter((p) => !p.id.startsWith('queued-') && now - p.at <= 21 * 1440)}
            now={now}
            today={today}
            maxShiftHours={tk.settings.maxShiftHours}
            prefill={fix.prefill}
            onCancel={() => setFix(null)}
            onSent={() => {
              setFix(null)
              setOutcome({ tone: 'info', title: 'Sent to your supervisor', lines: ["Your timecard isn't changed until they approve it."], warnings: [], checks: [] })
              setReloadKey((n) => n + 1)
            }}
          />
        )}

        {mine.length > 0 && (
          <section class="staff-panel clock-lines">
            <b>Your fix requests</b>
            {mine.map((a) => (
              <span key={a.id} class="clock-line">
                <span>
                  {a.kind === 'add' ? 'Add' : 'Change'} {a.newType ? TYPE_NOUN[a.newType] : 'punch'} · {a.newTime !== null ? `${shortDate(dateOfMinute(a.newTime))} ${clockText(a.newTime)}` : ''}
                </span>
                <b class={`clock-req clock-req-${a.status}`}>{a.status === 'pending' ? 'Waiting' : a.status === 'approved' ? 'Approved' : 'Denied'}</b>
              </span>
            ))}
          </section>
        )}

        {endedPeriod && endedCard && !endedCard.isAgency && (
          <section class="staff-panel clock-lines">
            <b>
              Your timecard · {shortDate(endedPeriod.start)} – {shortDate(endedPeriod.end)}
            </b>
            <span class="clock-line">
              <span>Hours</span>
              <b>{endedCard.paidHours.toFixed(2)} h</b>
            </span>
            {endedStatus === 'open' ? (
              <>
                {confirmVerdict && !confirmVerdict.ok && <span class="staff-note">{confirmVerdict.reason}</span>}
                <button type="button" class="staff-button staff-button-primary" disabled={!confirmVerdict?.ok} onClick={() => setConfirming(true)}>
                  Confirm my timecard
                </button>
              </>
            ) : (
              <span class="staff-note">
                {endedStatus === 'employee_confirmed' ? 'You confirmed it. It is waiting for your supervisor.' : endedStatus === 'supervisor_approved' ? 'Your supervisor approved it. It is waiting for the director.' : 'Approved.'}
              </span>
            )}
          </section>
        )}

        <section class="staff-panel clock-lines">
          <b>This pay period</b>
          <span class="clock-line">
            <span>Hours worked</span>
            <b>{periodCard ? `${periodCard.paidHours.toFixed(2)} h` : '0.00 h'}</b>
          </span>
          <span class="clock-line">
            <span>PTO balance</span>
            <b>{`${pto.toFixed(2)} h`}</b>
          </span>
          <span class="clock-line">
            <span>Sick time balance</span>
            <b>{`${sick.toFixed(2)} h`}</b>
          </span>
          {credential && (
            <span class="clock-line" style="color: var(--db-status-error-ink); font-weight: 600">
              <span>{credential}</span>
            </span>
          )}
        </section>

        {confirming && endedPeriod && endedCard && (
          <SignOffDialog
            title="Confirm your timecard"
            summary={[`${employee.name} · ${shortDate(endedPeriod.start)} – ${shortDate(endedPeriod.end)} · ${endedCard.paidHours.toFixed(2)} h`]}
            signer={{ id: employee.id, name: employee.name, role: 'Employee' }}
            confirmLabel="Confirm"
            onSigned={async (record) => {
              await saveSignature({ key: { employeeId: employee.id, employeeName: employee.name, periodId: endedPeriod.id, periodStart: endedPeriod.start }, saved: endedSaved, card: endedCard, step: 'confirm', signature: record })
              setConfirming(false)
              setOutcome({ tone: 'ok', title: 'Timecard confirmed', lines: [`Signature ${record.signatureId}. Your supervisor will review it next.`], warnings: [], checks: [] })
              setReloadKey((n) => n + 1)
            }}
            onCancel={() => setConfirming(false)}
          />
        )}

        <details class="staff-panel clock-sim">
          <summary>Testing tools (stand in for a real phone)</summary>
          <p class="staff-note">A real phone supplies its own location, camera, connection and clock. These switches let each case be tried from a computer.</p>
          <label>
            Where am I
            <select value={sim.location} onChange={(e) => patch({ location: (e.target as HTMLSelectElement).value as Sim['location'] })}>
              <option value="inside">Inside the building</option>
              <option value="outside">Far from the building (about 3,600 ft)</option>
              <option value="blocked">Location blocked</option>
              <option value="real">Use this device's real location</option>
            </select>
          </label>
          <label>
            Photo
            <select value={sim.photo} onChange={(e) => patch({ photo: (e.target as HTMLSelectElement).value as Sim['photo'] })}>
              <option value="match">Matches my badge</option>
              <option value="mismatch">Doesn't match</option>
              <option value="blocked">Camera blocked</option>
              <option value="camera">Use this device's camera (picture is not kept)</option>
            </select>
          </label>
          <label>
            Connection
            <select value={sim.online ? 'on' : 'off'} onChange={(e) => patch({ online: (e.target as HTMLSelectElement).value === 'on' })}>
              <option value="on">Online</option>
              <option value="off">Offline</option>
            </select>
          </label>
          <label>
            This device
            <select value={sim.device} onChange={(e) => patch({ device: (e.target as HTMLSelectElement).value as Sim['device'] })}>
              <option value="registered">Set up for the time clock</option>
              <option value="unregistered">Not set up</option>
            </select>
          </label>
          <label>
            Pretend the time is
            <input type="text" placeholder="real time" value={sim.clock} onInput={(e) => patch({ clock: (e.target as HTMLInputElement).value })} />
            {sim.clock.trim() && parsedClock === null && <span class="clock-bad">Type a time like 5:40 AM</span>}
          </label>
          <label>
            This phone's own clock is off by (minutes)
            <input type="number" value={sim.skew} onInput={(e) => patch({ skew: Number((e.target as HTMLInputElement).value) || 0 })} />
          </label>
          <p class="staff-note">Rules in force: clock in no more than {setup.policy.earlyToleranceMin} minutes early; late after {setup.policy.lateToleranceMin} minutes; within {setup.policy.radiusFeet} ft of the building; photo {setup.policy.photoRequired ? 'required' : 'not required'}. Device: {deviceName}.</p>
        </details>
      </div>
    </div>
  )
}

interface FixProps {
  employeeId: string
  employeeName: string
  punches: Punch[]
  now: number
  today: string
  maxShiftHours: number
  prefill?: { date: string; type: PunchType; time: string }
  onCancel: () => void
  onSent: () => void
}

function FixPunch({ employeeId, employeeName, punches, now, today, maxShiftHours, prefill, onCancel, onSent }: FixProps) {
  const recent = [...punches].sort((a, b) => b.at - a.at).slice(0, 12)
  const [mode, setMode] = useState<'add' | 'change'>('add')
  const [type, setType] = useState<PunchType>(prefill?.type ?? 'out')
  const [date, setDate] = useState(prefill?.date ?? today)
  const [time, setTime] = useState(prefill?.time ?? '')
  const [punchId, setPunchId] = useState(recent[0]?.id ?? '')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    const minute = parseClockInput(time)
    if (minute === null) return setError('Type the time like 2:05 PM.')
    const newTime = minuteOfDate(date, minute)
    const target = mode === 'change' ? recent.find((p) => p.id === punchId) : undefined
    const check = validateFixRequest({ kind: mode, punchType: target?.type ?? type, punchId: target?.id ?? null, oldTime: target?.at ?? null, newTime, reason, now, maxShiftHours })
    if (!check.ok) return setError(check.error)
    setBusy(true)
    try {
      await submitFixRequest({
        employeeId,
        employeeName,
        kind: mode,
        punchType: target?.type ?? type,
        punchId: target?.id ?? null,
        oldValue: target ? `${shortDate(dateOfMinute(target.at))} ${clockText(target.at)}` : null,
        newTime,
        reason: reason.trim(),
        now,
      })
      onSent()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <section class="staff-panel clock-fix">
      <b>Fix a punch</b>
      <div class="clock-seg" role="group" aria-label="What happened">
        <button type="button" class={mode === 'add' ? 'on' : ''} onClick={() => setMode('add')}>
          I missed a punch
        </button>
        <button type="button" class={mode === 'change' ? 'on' : ''} onClick={() => setMode('change')} disabled={recent.length === 0}>
          A punch has the wrong time
        </button>
      </div>
      {mode === 'add' ? (
        <label>
          Which punch
          <select value={type} onChange={(e) => setType((e.target as HTMLSelectElement).value as PunchType)}>
            {(Object.keys(TYPE_NOUN) as PunchType[]).map((t) => (
              <option key={t} value={t}>
                {TYPE_NOUN[t][0].toUpperCase() + TYPE_NOUN[t].slice(1)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <label>
          Which punch
          <select value={punchId} onChange={(e) => setPunchId((e.target as HTMLSelectElement).value)}>
            {recent.map((p) => (
              <option key={p.id} value={p.id}>
                {shortDate(dateOfMinute(p.at))} {clockText(p.at)} · {TYPE_NOUN[p.type]}
              </option>
            ))}
          </select>
        </label>
      )}
      <div class="clock-two">
        <label>
          Day
          <input type="date" value={date} max={today} onInput={(e) => setDate((e.target as HTMLInputElement).value)} />
        </label>
        <label>
          {mode === 'change' ? 'Correct time' : 'Time it happened'}
          <input type="text" placeholder="2:05 PM" value={time} onInput={(e) => setTime((e.target as HTMLInputElement).value)} />
        </label>
      </div>
      <label>
        Why
        <input type="text" placeholder="Forgot to clock out" value={reason} onInput={(e) => setReason((e.target as HTMLInputElement).value)} />
      </label>
      {error && <p class="clock-bad">{error}</p>}
      <div class="clock-two">
        <button type="button" class="staff-button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" class="staff-button staff-button-primary" onClick={submit} disabled={busy}>
          {busy ? 'Sending…' : 'Send to supervisor'}
        </button>
      </div>
      <p class="staff-note">Your supervisor reviews it. The original punch is never erased; an approved fix is added beside it.</p>
    </section>
  )
}
