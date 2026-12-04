import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { EntryPanel } from '../components/EntryPanel.tsx'
import { fetchRateSets, groupByRoom, rateInEffect } from '../lib/roomRates.ts'
import type { RateSet } from '../lib/roomRates.ts'
import { sourceByKey } from '../lib/entries/sources.ts'
import { fetchRooms } from '../lib/rooms.ts'
import { takeFlash } from '../lib/flash.ts'
import type { Room } from '../lib/rooms.ts'
import { GqlError } from '../lib/gql.ts'
import { bedsText, isoToPlatformDate, rateText, toIso } from '../lib/roomRules.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './staff.css'
import './rooms.css'

type LoadState = { status: 'loading' } | { status: 'error'; message: string; code?: string } | { status: 'ready'; rooms: Room[] }

/** Rooms: every room with its beds, who is in it, market rate, and whether it counts toward census and occupancy. */
export function Rooms() {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [query, setQuery] = useState('')
  const [show, setShow] = useState('all')
  // A message left by the page that sent you here ("Room 201 was added"), shown once.
  const [notice] = useState(() => takeFlash())
  // The rate actually charged per room (read after the rooms, so a problem here never hides the room list).
  const [rateSets, setRateSets] = useState<RateSet[]>([])

  useEffect(() => {
    let cancelled = false
    fetchRooms()
      .then((rooms) => !cancelled && setState({ status: 'ready', rooms }))
      .catch((err: unknown) => {
        if (cancelled) return
        setState({ status: 'error', message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })
      })
    fetchRateSets()
      .then((s) => !cancelled && setRateSets(s))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])
  const chargedByRoom = useMemo(() => groupByRoom(rateSets), [rateSets])
  const chargedNow = (id: string): number | null => rateInEffect(chargedByRoom.get(id) ?? [], toIso(new Date()))?.rate ?? null

  const rooms = state.status === 'ready' ? state.rooms : []
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rooms.filter((r) => {
      if (show === 'counted' && !r.countsInCensus) return false
      if (show === 'not-counted' && r.countsInCensus) return false
      if (show === 'open' && !((r.openBeds ?? 0) > 0 && r.countsInCensus)) return false
      return !q || `${r.roomName} ${r.classification ?? ''} ${r.residentNames.join(' ')}`.toLowerCase().includes(q)
    })
  }, [rooms, query, show])

  if (state.status === 'loading') {
    return (
      <div class="staff-page">
        <h1>Rooms</h1>
        <p class="staff-muted">Loading rooms…</p>
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div class="staff-page">
        <h1>Rooms</h1>
        {state.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load rooms: {state.message}</p>}
      </div>
    )
  }

  const counted = rooms.filter((r) => r.countsInCensus)
  const totalBeds = counted.reduce((s, r) => s + (r.numberOfBeds ?? 0), 0)
  const potential = counted.reduce((s, r) => s + (r.marketRate ?? 0), 0)
  const withRate = counted.filter((r) => r.marketRate !== null).length

  return (
    <div class="staff-page">
      <div class="staff-panel-head">
        <h1>Rooms</h1>
        <span class="staff-count">
          {visible.length} of {rooms.length} shown
        </span>
      </div>

      {notice && (
        <p class="staff-note" role="status">
          ✓ {notice}
        </p>
      )}

      <div class="staff-cards">
        <div class="staff-card">
          <span class="staff-lbl">Rooms counted</span>
          <span class="staff-card-value">{counted.length}</span>
          <span class="staff-sub">{rooms.length - counted.length > 0 ? `${rooms.length - counted.length} not counted` : 'every room counts'}</span>
        </div>
        <div class="staff-card">
          <span class="staff-lbl">Beds counted</span>
          <span class="staff-card-value">{totalBeds}</span>
          <span class="staff-sub">in census and occupancy</span>
        </div>
        <div class="staff-card">
          <span class="staff-lbl">Potential monthly revenue</span>
          <span class="staff-card-value">{potential > 0 ? rateText(potential) : '—'}</span>
          <span class="staff-sub">{withRate < counted.length ? `${counted.length - withRate} counted ${counted.length - withRate === 1 ? 'room has' : 'rooms have'} no market rate` : 'at market rate'}</span>
        </div>
      </div>

      <div class="staff-toolbar">
        <input type="search" placeholder="Search room, care type or resident" aria-label="Search rooms" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
        <select aria-label="Show" value={show} onChange={(e) => setShow((e.target as HTMLSelectElement).value)}>
          <option value="all">All rooms</option>
          <option value="counted">Counted rooms</option>
          <option value="not-counted">Not counted</option>
          <option value="open">Rooms with an open bed</option>
        </select>
        <Link href="/rooms/new" class="staff-button staff-button-primary">
          Add New Room
        </Link>
      </div>

      <section class="staff-panel" aria-label="Room list">
        <div class="staff-rows-wrap">
          <div class="staff-table">
            <div class="staff-row staff-row-head staff-cols-rooms">
              <span>Room</span>
              <span>Care type</span>
              <span>Beds</span>
              <span>Open</span>
              <span>Who is in it</span>
              <span>Market rate</span>
              <span>Rate charged</span>
              <span>Counts?</span>
            </div>
            {visible.length === 0 && <p class="staff-muted">{rooms.length === 0 ? 'No rooms yet. Use Add New Room to add the first one.' : 'No rooms match.'}</p>}
            {visible.map((r) => (
              <Link key={r.id} class="staff-row staff-cols-rooms" href={`/rooms/${encodeURIComponent(r.id)}`}>
                <span class="staff-name">{r.roomName}</span>
                <span>{r.classification ?? '—'}</span>
                <span>{r.numberOfBeds ?? '—'}</span>
                <span>{r.countsInCensus ? (r.openBeds ?? '—') : '—'}</span>
                <span>{r.residentNames.length ? r.residentNames.join(', ') : <span class="staff-sub">Vacant</span>}</span>
                <span>{r.marketRate !== null ? rateText(r.marketRate) : <span class="staff-sub">not set</span>}</span>
                <span>{chargedNow(r.id) !== null ? rateText(chargedNow(r.id)!) : <span class="staff-sub">not set</span>}</span>
                <span>
                  {r.countsInCensus ? (
                    <span class="staff-chip staff-chip-ok">Counts</span>
                  ) : (
                    <span class="staff-chip staff-chip-warn" title={r.outOfCountReason ?? undefined}>
                      Not counted
                      {r.outOfCountSince ? ` since ${isoToPlatformDate(r.outOfCountSince)}` : ''}
                    </span>
                  )}
                </span>
              </Link>
            ))}
          </div>
        </div>
        <p class="staff-note">
          Rooms that count feed census, occupancy and revenue reporting ({bedsText(totalBeds)} counted today). Open a room to change its market rate or beds, or to take it out of the count.
        </p>
      </section>

      <EntryPanel source={sourceByKey('room-changes')!} title="Room history (all rooms)" />
    </div>
  )
}
