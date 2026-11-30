import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { isEligibleForShift, rankCandidates } from '../lib/scheduling/candidates.ts'
import type { CandidateContext, OfferTier } from '../lib/scheduling/candidates.ts'
import { handleReply, offersExhausted, planOffers, sendOffers } from '../lib/scheduling/offers.ts'
import type { MessageEntry, Offer, OfferDeps, ReplyOutcome } from '../lib/scheduling/offers.ts'
import { FakeProvider, clockLabel, isQuietHours, shiftLabel } from '../lib/scheduling/sms.ts'
import type { Shift } from '../lib/scheduling/types.ts'
import type { ScheduleData } from '../lib/scheduleData.ts'
import { fetchOffers, liveDeps, simulatedPhones } from '../lib/scheduleWrite.ts'
import { formatMoney } from '../lib/formData.ts'
import { GqlError } from '../lib/gql.ts'

const TIER_LABEL: Record<OfferTier, string> = { no_ot: 'No overtime', ot: 'Overtime', agency: 'Agency' }
const TIER_TONE: Record<OfferTier, string> = { no_ot: 'ok', ot: 'warn', agency: 'info' }

/** Minutes since 1970 on the local wall clock (the same scale the schedule math uses). */
function localNowMinutes(): number {
  const d = new Date()
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 60_000) + d.getHours() * 60 + d.getMinutes()
}

function describe(outcome: ReplyOutcome, name: string): string {
  switch (outcome.kind) {
    case 'filled':
      return `${name} replied YES and has the shift. ${outcome.notified.length} other${outcome.notified.length === 1 ? '' : 's'} told it is filled.`
    case 'lost':
      return `${name} replied YES, but the shift was already filled. ${name} was told so.`
    case 'not_eligible':
      return `${name} replied YES, but could not be given the shift: ${outcome.message}`
    case 'declined':
      return outcome.exhausted ? `${name} replied NO. Everyone asked has now answered, so the shift is open again. Ask the next group.` : `${name} replied NO.`
    case 'opt_out':
      return `${name} replied STOP and will not get any more texts.`
    case 'opt_in':
      return `${name} replied START and can be texted again.`
    case 'help':
      return `${name} replied HELP and was sent the help text.`
    case 'no_offer':
      return `${name} had no offer for this shift.`
    default:
      return `${name}'s reply was not understood, so nothing changed.`
  }
}

function errorText(err: unknown): string {
  if (err instanceof GqlError) return err.message
  return err instanceof Error ? err.message : String(err)
}

interface Props {
  data: ScheduleData
  shift: Shift
  onClose: () => void
  /** Reload the schedule after a change so the grid, totals and alerts follow. */
  onChanged: () => void
}

export function FillShiftPanel({ data, shift, onClose, onChanged }: Props) {
  const provider = useMemo(() => new FakeProvider(), [])
  const optedOut = useRef(new Set<string>())
  const [offers, setOffers] = useState<Offer[]>([])
  const [messages, setMessages] = useState<MessageEntry[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // A different shift was chosen: start from what is already saved for it.
  useEffect(() => {
    let cancelled = false
    setOffers([])
    setMessages([])
    setNotice(null)
    setError(null)
    fetchOffers(shift.id)
      .then((o) => {
        if (!cancelled) setOffers(o)
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(errorText(e))
      })
    return () => {
      cancelled = true
    }
  }, [shift.id])

  const nameOf = (id: string) => data.employees.find((e) => e.id === id)?.name ?? id
  // Staff records hold no mobile number yet, so the simulation gives each person a made-up 555 number.
  const phones = useMemo(() => simulatedPhones(data.employees.map((e) => e.id)), [data.employees])

  const ctx: CandidateContext = useMemo(
    () => ({
      shifts: data.shifts,
      differentials: data.differentials,
      availability: data.availability,
      timeOff: data.timeOff,
      hrEligibility: data.hrEligibility,
      pickupsThisMonth: data.pickupsThisMonth,
      settings: data.settings,
    }),
    [data],
  )
  const ranked = useMemo(() => rankCandidates(data.employees, shift, ctx), [data, shift, ctx])
  const notEligible = useMemo(
    () =>
      data.employees
        .filter((e) => !ranked.some((c) => c.employee.id === e.id))
        .map((e) => ({ employee: e, reasons: isEligibleForShift(e, shift, ctx).reasons }))
        .filter((x) => x.reasons.length > 0 && !x.reasons.every((r) => r === 'Not qualified for this position'))
        .sort((a, b) => a.employee.name.localeCompare(b.employee.name)),
    [data, ranked, shift, ctx],
  )

  const nowMin = localNowMinutes()
  const lastTier = offers.length > 0 ? offers[offers.length - 1].tier : null
  const done = shift.status === 'filled' || shift.employeeId !== null
  const exhausted = offersExhausted(offers)
  const plan = planOffers(ranked, shift, nowMin, { urgentHours: data.texting.urgentHours, afterTier: exhausted ? lastTier : null })
  const pendingOffers = offers.some((o) => o.response === null)
  const now = new Date()
  const quiet = isQuietHours(now.getHours() * 60 + now.getMinutes(), data.texting.quietStartMin, data.texting.quietEndMin)

  const makeDeps = (): OfferDeps => {
    const base = liveDeps({ provider, community: data.communityName, phoneOf: (id) => phones[id] ?? null, nameOf, optedOut: optedOut.current })
    return { ...base, logMessage: async (m) => { setMessages((prev) => [...prev, m]); await base.logMessage(m) } }
  }

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const send = () =>
    run(async () => {
      const made = await sendOffers(makeDeps(), shift, plan.recipients, plan.tier, { quiet, urgent: plan.urgent, existing: offers })
      setOffers((prev) => [...prev, ...made])
      setNotice(`Sent ${made.length} offer${made.length === 1 ? '' : 's'}${plan.urgent ? ' to everyone eligible (the shift starts soon)' : ` to the ${plan.tier === 'all' ? '' : TIER_LABEL[plan.tier as OfferTier].toLowerCase() + ' group'}`}. Nothing real was texted: this is a simulation.`)
      onChanged()
    })

  const reply = (offer: Offer, text: string) =>
    run(async () => {
      const deps = makeDeps()
      const outcome = await handleReply(deps, shift.id, offers, offer.employeeId, text, {
        validate: (employeeId, live) => {
          const e = data.employees.find((x) => x.id === employeeId)
          if (!e) return 'Unknown person'
          const check = isEligibleForShift(e, live, { ...ctx, shifts: data.shifts })
          return check.eligible ? null : check.reasons.join('; ')
        },
      })
      setOffers([...offers])
      setNotice(describe(outcome, offer.employeeName))
      if (outcome.kind === 'filled' || outcome.kind === 'declined') onChanged()
    })

  const delivery: Record<Offer['delivery'], string> = { sent: 'Text sent', failed: 'Text failed', held: 'Held (quiet hours)', app: 'App only' }
  const response = (o: Offer) => (o.response === 'yes' ? (shift.employeeId && shift.employeeId !== o.employeeId ? 'Yes (too late)' : 'Yes') : o.response === 'no' ? 'No' : o.response === 'no_reply' ? 'No reply' : 'Waiting')

  return (
    <section class="staff-panel sch-fill" aria-label="Fill open shift">
      <div class="staff-panel-head">
        <div>
          <h2>Fill open shift</h2>
          <span class="staff-muted">{shiftLabel(shift)}</span>
        </div>
        <button type="button" class="staff-button" onClick={onClose}>
          Close
        </button>
      </div>

      <p class="staff-note sch-sim">
        <b>Simulation.</b> No real texts are sent. Offers, replies and the message log are saved to this sandbox so the whole flow can be tried end to end. Real texting starts once BlueStep connects the texting account.
      </p>

      {done && <p class="staff-attn staff-attn-info">This shift is filled by {data.meta[shift.id]?.employeeName ?? nameOf(shift.employeeId ?? '')}.</p>}
      {notice && <p class="staff-attn staff-attn-info">{notice}</p>}
      {error && <p class="staff-error">{error}</p>}

      <h3 class="sch-sub">Who can take it ({ranked.length})</h3>
      {ranked.length === 0 ? (
        <p class="staff-muted">Nobody is eligible. Check availability, credentials and rest rules below.</p>
      ) : (
        <div class="sch-table-wrap">
          <table class="staff-table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Group</th>
                <th>Hours this week</th>
                <th>Cost of this shift</th>
                <th>How they are asked</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((c, i) => (
                <tr key={c.employee.id}>
                  <td>
                    <b>{i + 1}. {c.employee.name}</b>
                    <div class="staff-sub">{c.pickupsThisMonth} pickup{c.pickupsThisMonth === 1 ? '' : 's'} this month</div>
                  </td>
                  <td>
                    <span class={`staff-chip staff-chip-${TIER_TONE[c.tier]}`}>{TIER_LABEL[c.tier]}</span>
                  </td>
                  <td>
                    {c.hoursBefore} → {c.hoursAfter} h
                    {c.causesOvertime && <div class="staff-sub">Causes overtime</div>}
                  </td>
                  <td>
                    {formatMoney(c.cost.total)}
                    <div class="staff-sub">{c.cost.hours} h</div>
                  </td>
                  <td>{c.channel === 'sms' ? 'Text' : 'App'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {notEligible.length > 0 && (
        <details class="sch-why">
          <summary>Why {notEligible.length} {notEligible.length === 1 ? 'person' : 'people'} can't take it</summary>
          <ul>
            {notEligible.map((x) => (
              <li key={x.employee.id}>
                <b>{x.employee.name}:</b> {x.reasons.join('; ')}
              </li>
            ))}
          </ul>
        </details>
      )}

      {!done && (
        <div class="sch-actions">
          {plan.recipients.length > 0 ? (
            <button type="button" class="staff-button staff-button-primary" disabled={busy || (pendingOffers && !exhausted)} onClick={send}>
              {plan.urgent ? `Ask everyone eligible now (${plan.recipients.length})` : `Ask the ${TIER_LABEL[plan.tier as OfferTier].toLowerCase()} group (${plan.recipients.length})`}
            </button>
          ) : (
            <span class="staff-muted">{offers.length > 0 ? 'No one left to ask.' : 'No one to ask.'}</span>
          )}
          {plan.urgent && <span class="staff-chip staff-chip-high">Starts within {data.texting.urgentHours} hours: skips the tiers</span>}
          {quiet && !plan.urgent && <span class="staff-chip staff-chip-warn">Quiet hours: texts are held until {clockLabel(data.texting.quietEndMin)}</span>}
        </div>
      )}

      {offers.length > 0 && (
        <>
          <h3 class="sch-sub">Offers sent</h3>
          <div class="sch-table-wrap">
            <table class="staff-table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Group</th>
                  <th>Delivery</th>
                  <th>Answer</th>
                  <th>Try a reply (simulation)</th>
                </tr>
              </thead>
              <tbody>
                {offers.map((o) => (
                  <tr key={o.id}>
                    <td>{o.employeeName}</td>
                    <td>{TIER_LABEL[o.tier]}</td>
                    <td>{delivery[o.delivery]}</td>
                    <td>
                      <span class={`staff-chip staff-chip-${o.response === 'yes' && (!shift.employeeId || shift.employeeId === o.employeeId) ? 'ok' : o.response === null ? 'info' : 'warn'}`}>{response(o)}</span>
                    </td>
                    <td>
                      <div class="sch-reply">
                        <button type="button" class="staff-button" disabled={busy || done} onClick={() => reply(o, 'YES')}>
                          YES
                        </button>
                        <button type="button" class="staff-button" disabled={busy || done || o.response !== null} onClick={() => reply(o, 'NO')}>
                          NO
                        </button>
                        <button type="button" class="staff-button" disabled={busy} onClick={() => reply(o, 'STOP')}>
                          STOP
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {messages.length > 0 && (
        <>
          <h3 class="sch-sub">Messages this session</h3>
          <ul class="sch-thread">
            {messages.map((m, i) => (
              <li key={i} class={`sch-msg sch-msg-${m.direction}`}>
                <span class="staff-sub">
                  {m.direction === 'out' ? 'To' : 'From'} {m.employeeName} · {m.phone}
                </span>
                <span>{m.text}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
