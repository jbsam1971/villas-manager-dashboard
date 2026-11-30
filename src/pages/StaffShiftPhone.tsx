import { useEffect, useMemo, useState } from 'preact/hooks'
import { fetchScheduleData } from '../lib/scheduleData.ts'
import type { ScheduleData } from '../lib/scheduleData.ts'
import { rankCandidates } from '../lib/scheduling/candidates.ts'
import { handleReply } from '../lib/scheduling/offers.ts'
import type { MessageEntry, Offer } from '../lib/scheduling/offers.ts'
import { FakeProvider, shiftLabel } from '../lib/scheduling/sms.ts'
import { fetchMessages, fetchOffers, fetchOffersFor, liveDeps, simulatedPhones } from '../lib/scheduleWrite.ts'
import { formatMoney } from '../lib/formData.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './staff.css'
import './schedule.css'

const TIER_LABEL = { no_ot: 'No overtime', ot: 'Overtime', agency: 'Agency' } as const

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * Staff phone · open shift text (design: "Staff phone · open shift text"). Shows the text thread a staff
 * member sees and the same offer in the app, with Claim / Pass. Texts are simulated; claiming runs the same
 * first-YES-wins step the manager screen uses. "Viewing as" stands in for the staff sign-in.
 */
export function StaffShiftPhone() {
  const [data, setData] = useState<ScheduleData | null>(null)
  const [selected, setSelected] = useState('')
  const [offers, setOffers] = useState<Offer[]>([])
  const [messages, setMessages] = useState<MessageEntry[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<{ message: string; code?: string } | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const provider = useMemo(() => new FakeProvider(), [])
  const optedOut = useMemo(() => new Set<string>(), [])

  const fail = (err: unknown) => setError({ message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })

  useEffect(() => {
    let cancelled = false
    fetchScheduleData()
      .then((d) => {
        if (cancelled) return
        setData(d)
        setSelected((s) => s || d.employees.find((e) => e.smsOptIn)?.id || d.employees[0]?.id || '')
      })
      .catch((e: unknown) => !cancelled && fail(e))
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  useEffect(() => {
    if (!selected) return
    let cancelled = false
    Promise.all([fetchOffersFor(selected), fetchMessages(selected)])
      .then(([o, m]) => {
        if (cancelled) return
        setOffers(o)
        setMessages(m)
      })
      .catch((e: unknown) => !cancelled && fail(e))
    return () => {
      cancelled = true
    }
  }, [selected, reloadKey])

  if (error) {
    return (
      <div class="clock-phone">
        <div class="clock-body">{error.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load your shifts: {error.message}</p>}</div>
      </div>
    )
  }
  if (!data) {
    return (
      <div class="clock-phone">
        <div class="clock-body">
          <p class="staff-muted">Loading…</p>
        </div>
      </div>
    )
  }

  const me = data.employees.find((e) => e.id === selected)
  const phones = simulatedPhones(data.employees.map((e) => e.id))
  const nameOf = (id: string) => data.employees.find((e) => e.id === id)?.name ?? id
  const today = localToday()

  // Offers still waiting for an answer, on shifts that are still open.
  const waiting = offers
    .filter((o) => o.response === null)
    .map((o) => ({ offer: o, shift: data.shifts.find((s) => s.id === o.shiftId) }))
    .filter((x): x is { offer: Offer; shift: NonNullable<typeof x.shift> } => !!x.shift && x.shift.employeeId === null && (x.shift.status === 'open' || x.shift.status === 'offered'))

  const answer = async (offer: Offer, text: 'YES' | 'NO') => {
    setBusy(true)
    setNotice(null)
    try {
      const deps = liveDeps({ provider, community: data.communityName, phoneOf: (id) => phones[id] ?? null, nameOf, optedOut })
      const all = await fetchOffers(offer.shiftId)
      const outcome = await handleReply(deps, offer.shiftId, all, offer.employeeId, text)
      setNotice(
        outcome.kind === 'filled'
          ? 'You are confirmed. It is on your schedule.'
          : outcome.kind === 'lost'
            ? 'Sorry, that shift was already filled.'
            : outcome.kind === 'not_eligible'
              ? `That shift cannot be given to you: ${outcome.message}`
              : outcome.kind === 'declined'
                ? 'Thanks, we will ask someone else.'
                : 'Nothing changed.',
      )
      setReloadKey((k) => k + 1)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const stamp = (iso: string) => {
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) || d.getFullYear() < 2000 ? '' : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  }

  return (
    <div class="clock-phone">
      <div class="clock-head">
        <span class="staff-lbl">Simulation · text and app</span>
        <h1>{data.communityName} Scheduling</h1>
        <span style="font-size: 14px; color: #c6d4e6">Text message · {me ? me.name : 'pick a person'}</span>
        <select aria-label="Viewing as" value={selected} onChange={(ev) => setSelected((ev.target as HTMLSelectElement).value)}>
          {data.employees.map((x) => (
            <option key={x.id} value={x.id}>
              Viewing as {x.name}
            </option>
          ))}
        </select>
      </div>

      <div class="clock-body">
        {notice && <p class="staff-attn staff-attn-info">{notice}</p>}

        <div class="sph-thread" aria-label="Text messages">
          {messages.length === 0 && <span class="staff-muted" style="align-self: center">No texts yet. Send an offer from the schedule screen to see one here.</span>}
          {messages.map((m, i) => (
            <div key={i}>
              {(i === 0 || stamp(m.at) !== stamp(messages[i - 1].at)) && stamp(m.at) && <span class="sph-stamp">{stamp(m.at)}</span>}
              <div class={`sph-bubble sph-bubble-${m.direction}`}>{m.text}</div>
            </div>
          ))}
        </div>

        {waiting.length > 0 && <span class="sph-stamp">Same offer in the app</span>}
        {waiting.map(({ offer, shift }) => {
          const candidate = rankCandidates(data.employees, shift, {
            shifts: data.shifts,
            differentials: data.differentials,
            availability: data.availability,
            timeOff: data.timeOff,
            hrEligibility: data.hrEligibility,
            pickupsThisMonth: data.pickupsThisMonth,
            settings: data.settings,
          }).find((c) => c.employee.id === offer.employeeId)
          return (
            <section key={offer.id} class="staff-panel sph-card" aria-label="Open shift offer">
              <span class="sph-card-top">
                <span class="staff-lbl" style="color: var(--db-status-error-ink)">
                  Open shift{shift.date === today ? ' · today' : ''}
                </span>
                {candidate && <span class={`staff-chip staff-chip-${candidate.tier === 'no_ot' ? 'ok' : 'warn'}`}>{TIER_LABEL[candidate.tier]}</span>}
              </span>
              <b class="sph-card-title">{shiftLabel(shift)}</b>
              {data.ratesAvailable && candidate && (
                <span class="clock-line">
                  <span>Your pay for this shift</span>
                  <b>{formatMoney(candidate.cost.total)}</b>
                </span>
              )}
              <div class="sph-actions">
                <button type="button" class="staff-button staff-button-primary" disabled={busy} onClick={() => answer(offer, 'YES')}>
                  Claim shift
                </button>
                <button type="button" class="staff-button" disabled={busy} onClick={() => answer(offer, 'NO')}>
                  Pass
                </button>
              </div>
            </section>
          )
        })}
        {waiting.length === 0 && messages.length > 0 && <span class="staff-muted" style="align-self: center">No open shifts waiting for you.</span>}
        <p class="staff-note" style="margin: 0">Simulation: no real texts are sent, and "Viewing as" stands in for the staff sign-in.</p>
      </div>
    </div>
  )
}
