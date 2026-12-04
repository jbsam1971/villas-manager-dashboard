import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { Link, route } from 'preact-router'
import { setFlash } from '../lib/flash.ts'
import { fetchRooms } from '../lib/rooms.ts'
import type { Room } from '../lib/rooms.ts'
import { fetchRoomLog } from '../lib/roomHistory.ts'
import type { RoomLogRow } from '../lib/roomHistory.ts'
import { bedsText, isoToPlatformDate, MAX_BEDS, OUT_OF_COUNT_REASONS, parseRate, rateText, toIso, validateBackInCount, validateBeds, validateEffectiveDay, validateOutOfCount, validateRate } from '../lib/roomRules.ts'
import type { OutOfCount } from '../lib/roomRules.ts'
import { changeBeds, changeMarketRate, LogFailedError, putBackInCount, RoomChangedError, takeOutOfCount } from '../lib/roomWrite.ts'
import { bedRanges, mismatch, outOfCountRanges, rangeDays, rateRanges } from '../lib/roomTimeline.ts'
import type { Range } from '../lib/roomTimeline.ts'
import { dateText } from '../lib/reports/format.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './staff.css'
import './rooms.css'

type LoadState = { status: 'loading' } | { status: 'error'; message: string; code?: string } | { status: 'ready'; room: Room | null }
type Action = 'rate' | 'beds' | 'out' | 'back' | null

/** One stretch of days a value applied: "$4,200.00 a month", "Jul 1, 2026 to Oct 14, 2026", who set it. */
function RangeList({ ranges, show, today }: { ranges: Array<Range<number | null>>; show: (v: number | null) => string; today: string }) {
  return (
    <div>
      {[...ranges].reverse().map((r, i) => {
        const days = rangeDays(r.from, r.to, today)
        return (
          <div key={i} class="room-range-row">
            <span class="staff-name">{show(r.value)}</span>
            <span>
              {r.from ? dateText(r.from) : 'Before records began'} to {r.to ? dateText(r.to) : 'now'}
              {days !== null && <span class="staff-sub"> · {days} {days === 1 ? 'day' : 'days'}</span>}
            </span>
            <span class="staff-sub">
              {[r.changedBy, r.note].filter(Boolean).join(' · ')}
            </span>
          </div>
        )
      })}
    </div>
  )
}

const Dash = ({ value }: { value: string | null }) => <>{value && value.trim() !== '' ? value : '—'}</>

function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ComponentChildren }) {
  return (
    <label class="add-field">
      <span class="staff-lbl">{label}</span>
      {children}
      {hint && !error && <span class="staff-sub">{hint}</span>}
      {error && <span class="add-error">{error}</span>}
    </label>
  )
}

/** One room: its details, change the market rate, add or remove beds, take it out of (or back into) the census count, and its history. */
export function RoomRecord({ id }: { id?: string }) {
  const roomId = id ? decodeURIComponent(id) : ''
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [history, setHistory] = useState<RoomLogRow[] | null>(null)
  const [historyProblem, setHistoryProblem] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [action, setAction] = useState<Action>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  // The form inputs. Dates are "2026-12-04" (what a date box gives).
  const today = toIso(new Date())
  const [rate, setRate] = useState('')
  const [beds, setBeds] = useState('')
  const [effective, setEffective] = useState(today)
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [since, setSince] = useState(today)
  const [expected, setExpected] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    let cancelled = false
    fetchRooms()
      .then((rooms) => !cancelled && setState({ status: 'ready', room: rooms.find((r) => r.id === roomId) ?? null }))
      .catch((err: unknown) => {
        if (cancelled) return
        setState({ status: 'error', message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })
      })
    fetchRoomLog(roomId)
      .then((rows) => {
        if (cancelled) return
        setHistory(rows)
        setHistoryProblem(null)
      })
      .catch((e: unknown) => !cancelled && setHistoryProblem(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
    }
  }, [roomId, reload])

  if (state.status === 'loading') {
    return (
      <div class="staff-page">
        <h1>Room</h1>
        <p class="staff-muted">Loading room…</p>
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div class="staff-page">
        <h1>Room</h1>
        {state.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load this room: {state.message}</p>}
      </div>
    )
  }
  const room = state.room
  if (!room) {
    return (
      <div class="staff-page">
        <h1>Room not found</h1>
        <p class="staff-muted">
          We couldn't find a room matching this link. <Link href="/rooms">Back to Rooms</Link>
        </p>
      </div>
    )
  }

  const open = (a: Exclude<Action, null>) => {
    setAction(a)
    setProblem(null)
    setFieldErrors({})
    setNote('')
    setEffective(today)
    if (a === 'rate') setRate(room.marketRate === null ? '' : String(room.marketRate))
    if (a === 'beds') setBeds(String(room.numberOfBeds ?? ''))
    if (a === 'out') {
      setReason('')
      setSince(today)
      setExpected('')
    }
  }
  const close = () => {
    setAction(null)
    setProblem(null)
    setFieldErrors({})
  }

  /** Runs a save, then refreshes the page and says what happened. */
  const save = async (work: () => Promise<void>, message: string) => {
    setBusy(true)
    setProblem(null)
    try {
      await work()
      // Saved: back to the Rooms list, which shows what happened.
      setFlash(`Room ${room.roomName}: ${message}`)
      route('/rooms')
    } catch (e) {
      if (e instanceof LogFailedError) {
        setAction(null)
        setProblem(e.message)
        setReload((n) => n + 1)
      } else if (e instanceof RoomChangedError) {
        setAction(null)
        setProblem(e.message)
        setReload((n) => n + 1)
      } else {
        const m = e instanceof Error ? e.message : String(e)
        setProblem(/permission|not allowed|access|forbidden/i.test(m) ? `${m} Changing a room needs permission to edit the room setup in BlueStep.` : m)
      }
    } finally {
      setBusy(false)
    }
  }

  const submitRate = (e: Event) => {
    e.preventDefault()
    const err = validateRate(rate)
    const dayErr = validateEffectiveDay(effective, today)
    if (err || dayErr) return setFieldErrors({ ...(err ? { rate: err } : {}), ...(dayErr ? { effective: dayErr } : {}) })
    const next = rate.trim() === '' ? null : parseRate(rate)
    if (next === room.marketRate) return setFieldErrors({ rate: 'That is already the market rate.' })
    setFieldErrors({})
    void save(() => changeMarketRate(room, next, effective, note), `Market rate is now ${rateText(next)}.`)
  }

  const submitBeds = (e: Event) => {
    e.preventDefault()
    const err = validateBeds(beds, room)
    const dayErr = validateEffectiveDay(effective, today)
    if (err || dayErr) return setFieldErrors({ ...(err ? { beds: err } : {}), ...(dayErr ? { effective: dayErr } : {}) })
    const next = Number(beds)
    if (next === room.numberOfBeds) return setFieldErrors({ beds: 'The room already has that many beds.' })
    setFieldErrors({})
    void save(() => changeBeds(room, next, effective, note), `The room now has ${bedsText(next)}.`)
  }

  const submitOut = (e: Event) => {
    e.preventDefault()
    const o: OutOfCount = { reason, since, expectedBack: expected, note }
    const errs = validateOutOfCount(o, room)
    if (!errs.since) {
      const dayErr = validateEffectiveDay(since, today)
      if (dayErr) errs.since = dayErr
    }
    if (Object.keys(errs).length > 0) return setFieldErrors(errs as Record<string, string>)
    setFieldErrors({})
    void save(() => takeOutOfCount(room, o), 'The room is now out of the census and occupancy count.')
  }

  const submitBack = (e: Event) => {
    e.preventDefault()
    const err = validateBackInCount(effective) ?? validateEffectiveDay(effective, today)
    if (err) return setFieldErrors({ effective: err })
    setFieldErrors({})
    void save(() => putBackInCount(room, effective, note), 'The room counts toward census and occupancy again.')
  }

  const err = (k: string) => fieldErrors[k]
  const living = room.residentsInRoomCount ?? room.residentNames.length

  const noteField = (
    <Field label="Note (optional)">
      <textarea value={note} onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)} />
    </Field>
  )
  const dateField = (label: string, value: string, onChange: (v: string) => void, key: string, hint?: string) => (
    <Field label={label} error={err(key)} hint={hint}>
      <input type="date" value={value} onInput={(e) => onChange((e.target as HTMLInputElement).value)} />
    </Field>
  )
  const buttons = (label: string) => (
    <div class="add-actions">
      <button type="submit" class="staff-button staff-button-primary" disabled={busy}>
        {busy ? 'Saving…' : label}
      </button>
      <button type="button" class="staff-button" disabled={busy} onClick={close}>
        Cancel
      </button>
    </div>
  )

  return (
    <div class="staff-page">
      <div class="staff-crumbs">
        <Link href="/rooms">Rooms</Link>
        <span aria-hidden="true">/</span>
        <span>{room.roomName}</span>
      </div>

      <section class="staff-panel" aria-label="Room summary">
        <div class="staff-summary">
          <div class="staff-summary-main">
            <h1>Room {room.roomName}</h1>
            <span class="staff-muted">{[room.classification, bedsText(room.numberOfBeds)].filter(Boolean).join(' · ')}</span>
            <div class="staff-chips">
              {room.countsInCensus ? (
                <span class="staff-chip staff-chip-ok">Counts in census and occupancy</span>
              ) : (
                <span class="staff-chip staff-chip-warn">Not counted{room.outOfCountReason ? `: ${room.outOfCountReason}` : ''}</span>
              )}
              {room.countsInCensus && (room.openBeds ?? 0) > 0 && <span class="staff-chip staff-chip-info">{room.openBeds} open</span>}
            </div>
          </div>
          <div class="room-actions" role="group" aria-label="Change this room">
            <button type="button" class="staff-button" onClick={() => open('rate')}>
              Change market rate
            </button>
            <button type="button" class="staff-button" onClick={() => open('beds')}>
              Add or remove beds
            </button>
            {room.countsInCensus ? (
              <button type="button" class="staff-button" onClick={() => open('out')}>
                Take out of count…
              </button>
            ) : (
              <button type="button" class="staff-button" onClick={() => open('back')}>
                Put back in count…
              </button>
            )}
          </div>
        </div>
        {problem && <p class="staff-error">{problem}</p>}

        {action === 'rate' && (
          <form class="room-form" onSubmit={submitRate} noValidate aria-label="Change market rate">
            <h2>Change market rate</h2>
            <Field label="Market rate per month" error={err('rate')} hint={`Now ${rateText(room.marketRate)}. Leave blank to clear it.`}>
              <input type="text" inputMode="decimal" value={rate} onInput={(e) => setRate((e.target as HTMLInputElement).value)} />
            </Field>
            {dateField('Effective date', effective, setEffective, 'effective', 'Recorded in the room history.')}
            {noteField}
            {buttons('Save market rate')}
          </form>
        )}

        {action === 'beds' && (
          <form class="room-form" onSubmit={submitBeds} noValidate aria-label="Add or remove beds">
            <h2>Add or remove beds</h2>
            <Field
              label="Number of beds"
              error={err('beds')}
              hint={`Now ${bedsText(room.numberOfBeds)}, ${living} ${living === 1 ? 'resident lives' : 'residents live'} here. Up to ${MAX_BEDS}; it cannot go below the people living here.`}
            >
              <input type="text" inputMode="numeric" value={beds} onInput={(e) => setBeds((e.target as HTMLInputElement).value)} />
            </Field>
            {dateField('Effective date', effective, setEffective, 'effective', 'Recorded in the room history.')}
            {noteField}
            {buttons('Save beds')}
          </form>
        )}

        {action === 'out' && (
          <form class="room-form" onSubmit={submitOut} noValidate aria-label="Take room out of the count">
            <h2>Take this room out of the count</h2>
            <p class="staff-muted">The room stays on file, but census, occupancy and revenue reports stop counting its beds and market rate.</p>
            {err('room') && <p class="staff-error">{err('room')}</p>}
            <Field label="Why is it not being counted? *" error={err('reason')}>
              <select value={reason} onChange={(e) => setReason((e.target as HTMLSelectElement).value)}>
                <option value="">Choose a reason</option>
                {OUT_OF_COUNT_REASONS.map((r) => (
                  <option key={r.id} value={r.name}>
                    {r.name}
                  </option>
                ))}
              </select>
            </Field>
            {dateField('Not counted since *', since, setSince, 'since')}
            {dateField('Expected back in count', expected, setExpected, 'expectedBack', 'Leave blank if you do not know.')}
            {noteField}
            {buttons('Take out of count')}
          </form>
        )}

        {action === 'back' && (
          <form class="room-form" onSubmit={submitBack} noValidate aria-label="Put room back in the count">
            <h2>Put this room back in the count</h2>
            <p class="staff-muted">
              It will count again in census, occupancy and revenue reports.
              {room.outOfCountSince ? ` It has been out of the count since ${isoToPlatformDate(room.outOfCountSince)}.` : ''}
            </p>
            {dateField('Counted again from *', effective, setEffective, 'effective')}
            {noteField}
            {buttons('Put back in count')}
          </form>
        )}
      </section>

      <div class="staff-grid">
        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Room details</h2>
          </div>
          <dl class="staff-kv">
            <dt>Care type</dt>
            <dd><Dash value={room.classification} /></dd>
            <dt>Beds</dt>
            <dd>{room.numberOfBeds ?? '—'}</dd>
            <dt>Residents now</dt>
            <dd>{room.residentNames.length ? room.residentNames.join(', ') : 'Vacant'}</dd>
            <dt>Open beds</dt>
            <dd>{room.countsInCensus ? (room.openBeds ?? '—') : 'Not counted'}</dd>
            <dt>Market rate</dt>
            <dd>{room.marketRate !== null ? `${rateText(room.marketRate)} a month` : 'Not set'}</dd>
            <dt>Notes</dt>
            <dd><Dash value={room.notes} /></dd>
          </dl>
        </section>
        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Census and occupancy</h2>
          </div>
          <dl class="staff-kv">
            <dt>Counts?</dt>
            <dd>{room.countsInCensus ? 'Yes' : 'No'}</dd>
            {!room.countsInCensus && (
              <>
                <dt>Reason</dt>
                <dd><Dash value={room.outOfCountReason} /></dd>
                <dt>Not counted since</dt>
                <dd><Dash value={room.outOfCountSince ? isoToPlatformDate(room.outOfCountSince) : null} /></dd>
                <dt>Expected back</dt>
                <dd><Dash value={room.outOfCountExpectedBack ? isoToPlatformDate(room.outOfCountExpectedBack) : null} /></dd>
              </>
            )}
          </dl>
        </section>
      </div>

      <section class="staff-panel" aria-label="Room history">
        <div class="staff-panel-head">
          <h2>History</h2>
          <Link href="/reports/community/room-rate-history">Market rate history for all rooms</Link>
        </div>
        {history && history.length > 0 && (
          <div class="room-ranges">
            <h3>Market rate over time</h3>
            <RangeList ranges={rateRanges(history)} show={(v) => (v === null ? 'No rate set' : `${rateText(v)} a month`)} today={today} />
            {mismatch(rateRanges(history), room.marketRate) && (
              <p class="staff-sub room-range-warn">
                This room shows {rateText(room.marketRate)} now, but the last change recorded here set {rateText(mismatch(rateRanges(history), room.marketRate)!.last)}. It was probably changed in BlueStep itself, so that change is not in this history.
              </p>
            )}
            {bedRanges(history).length > 0 && (
              <>
                <h3>Beds over time</h3>
                <RangeList ranges={bedRanges(history)} show={(v) => bedsText(v)} today={today} />
              </>
            )}
            {outOfCountRanges(history).length > 0 && (
              <>
                <h3>Time out of the census count</h3>
                <div>
                  {[...outOfCountRanges(history)].reverse().map((r, i) => (
                    <div key={i} class="room-range-row">
                      <span class="staff-name">{r.detail || 'Out of count'}</span>
                      <span>
                        {dateText(r.from)} to {r.to ? dateText(r.to) : 'now'}
                      </span>
                      <span class="staff-sub">{[r.changedBy, r.note].filter(Boolean).join(' · ')}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
            <h3>Every change</h3>
          </div>
        )}
        {historyProblem && <p class="staff-error">Could not load the history: {historyProblem}</p>}
        {!historyProblem && history === null && <p class="staff-muted">Loading history…</p>}
        {history && history.length === 0 && <p class="staff-muted">No changes recorded yet. Changes made on this page are listed here.</p>}
        {history?.map((h) => (
          <div key={h.id} class="room-history-row">
            <span>
              <span class="staff-name">{h.changeType || 'Change'}</span>
              <br />
              <span class="staff-sub">{h.changedAt}</span>
            </span>
            <span>
              {h.effective ? `Effective ${h.effective}` : ''}
              <br />
              <span class="staff-sub">{h.changedBy}</span>
            </span>
            <span>
              {h.oldValue || h.newValue ? `${h.oldValue || '—'} → ${h.newValue || '—'}` : ''}
              {h.note && (
                <>
                  <br />
                  <span class="staff-sub">{h.note}</span>
                </>
              )}
            </span>
          </div>
        ))}
      </section>
    </div>
  )
}
