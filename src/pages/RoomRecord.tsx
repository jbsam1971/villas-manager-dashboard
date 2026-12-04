import { useEffect, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { EntryPanel } from '../components/EntryPanel.tsx'
import { RoomEditForm } from '../components/RoomEditForm.tsx'
import { RoomRateCharged } from '../components/RoomRateCharged.tsx'
import { sourceByKey } from '../lib/entries/sources.ts'
import { fetchRooms } from '../lib/rooms.ts'
import type { Room } from '../lib/rooms.ts'
import { fetchRoomLog } from '../lib/roomHistory.ts'
import type { RoomLogRow } from '../lib/roomHistory.ts'
import { fetchRateSets } from '../lib/roomRates.ts'
import type { RateSet } from '../lib/roomRates.ts'
import { bedsText, isoToPlatformDate, rateText, toIso } from '../lib/roomRules.ts'
import { bedRanges, mismatch, outOfCountRanges, rangeDays, rateRanges } from '../lib/roomTimeline.ts'
import type { Range } from '../lib/roomTimeline.ts'
import { dateText } from '../lib/reports/format.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './staff.css'
import './rooms.css'

type LoadState = { status: 'loading' } | { status: 'error'; message: string; code?: string } | { status: 'ready'; room: Room | null }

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

/** One room: one simple form to change it, its details, the market rate against the rate charged, and its history. */
export function RoomRecord({ id }: { id?: string }) {
  const roomId = id ? decodeURIComponent(id) : ''
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [history, setHistory] = useState<RoomLogRow[] | null>(null)
  const [historyProblem, setHistoryProblem] = useState<string | null>(null)
  const [rateSets, setRateSets] = useState<RateSet[] | null>(null)
  const [rateProblem, setRateProblem] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const today = toIso(new Date())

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
    fetchRateSets()
      .then((all) => {
        if (cancelled) return
        setRateSets(all)
        setRateProblem(null)
      })
      .catch((e: unknown) => !cancelled && setRateProblem(e instanceof Error ? e.message : String(e)))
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
        </div>
      </section>

      <RoomEditForm key={room.version} room={room} today={today} sets={rateSets} onRefresh={() => setReload((n) => n + 1)} />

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

      <RoomRateCharged room={room} today={today} sets={rateSets} problem={rateProblem} />

      <section class="staff-panel" aria-label="Room history">
        <div class="staff-panel-head">
          <h2>History</h2>
          <span>
            <Link href="/reports/community/room-rate-history">Market rate history for all rooms</Link>
          </span>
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
          </div>
        )}
        {historyProblem && <p class="staff-error">Could not load the history: {historyProblem}</p>}
        {!historyProblem && history === null && <p class="staff-muted">Loading history…</p>}
        {history && history.length === 0 && <p class="staff-muted">No changes recorded yet. Changes made on this page are listed here.</p>}
      </section>

      <EntryPanel
        source={sourceByKey('room-changes')!}
        title={`Room ${room.roomName} history`}
        where={(e) => e.fields.find((f) => f.label === 'Room Entry ID')?.text === room.id}
      />
    </div>
  )
}
