// Executive Dashboard: room revenue. What the community could collect with every room full at market rate, what it is actually
// collecting at the rates it charges, where the difference goes (empty rooms, rooms charged under market), and a 6-month look ahead.

import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { fetchRooms } from '../lib/rooms.ts'
import type { Room } from '../lib/rooms.ts'
import { fetchRateSets, groupByRoom } from '../lib/roomRates.ts'
import type { RateSet } from '../lib/roomRates.ts'
import { forecast, percent, revenueSnapshot, wholeMoney } from '../lib/revenue.ts'
import type { MoneyRoom } from '../lib/revenue.ts'
import { toIso } from '../lib/roomRules.ts'
import { dateText } from '../lib/reports/format.ts'
import './revenuePanel.css'

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; rooms: Room[]; sets: RateSet[] }

export const toMoneyRooms = (rooms: Room[]): MoneyRoom[] =>
  rooms.map((r) => ({ id: r.id, name: r.roomName, counts: r.countsInCensus, occupied: r.residentTopIds.length > 0, market: r.marketRate, expectedBack: r.outOfCountExpectedBack, reason: r.outOfCountReason ?? '' }))

export function RevenuePanel() {
  const [state, setState] = useState<State>({ status: 'loading' })
  const today = useMemo(() => toIso(new Date()), [])

  useEffect(() => {
    let live = true
    Promise.all([fetchRooms(), fetchRateSets()])
      .then(([rooms, sets]) => live && setState({ status: 'ready', rooms, sets }))
      .catch((e: unknown) => live && setState({ status: 'error', message: e instanceof Error ? e.message : String(e) }))
    return () => {
      live = false
    }
  }, [])

  const calc = useMemo(() => {
    if (state.status !== 'ready') return null
    const money = toMoneyRooms(state.rooms)
    const byRoom = groupByRoom(state.sets)
    return { snap: revenueSnapshot(money, byRoom, today), months: forecast(money, byRoom, today, 6) }
  }, [state, today])

  // Market rate of occupied rooms that have no rate charged yet: neither collected nor a known discount.
  const unpriced = calc ? Math.max(0, Math.round((calc.snap.potential - calc.snap.expected - calc.snap.vacancyGap - calc.snap.discountGap) * 100) / 100) : 0

  return (
    <section class="mh-section rv-section" aria-label="Room revenue">
      <div class="mh-section-header">
        <h2 class="mh-section-title">Room revenue</h2>
        <span class="mh-section-note">Monthly, from room market rates and the rates charged</span>
      </div>

      {state.status === 'loading' && <p class="rv-muted">Loading room revenue…</p>}
      {state.status === 'error' && <p class="rv-problem">Could not load room revenue: {state.message}</p>}

      {calc && (
        <>
          <div class="rv-cards">
            <div class="rv-card">
              <span class="rv-label">Could collect</span>
              <span class="rv-value">{wholeMoney(calc.snap.potential)}</span>
              <span class="rv-sub">all {calc.snap.countedRooms} counted rooms full, at market rate</span>
            </div>
            <div class="rv-card rv-card-main">
              <span class="rv-label">Collecting now</span>
              <span class="rv-value">{wholeMoney(calc.snap.expected)}</span>
              <span class="rv-sub">
                {percent(calc.snap.collectedShare)} of what it could collect · {calc.snap.occupiedRooms} of {calc.snap.countedRooms} rooms occupied
              </span>
            </div>
            <div class="rv-card">
              <span class="rv-label">Lost to empty rooms</span>
              <span class="rv-value">{wholeMoney(calc.snap.vacancyGap)}</span>
              <span class="rv-sub">
                {calc.snap.vacantRooms} vacant {calc.snap.vacantRooms === 1 ? 'room' : 'rooms'} at market rate
              </span>
            </div>
            <div class="rv-card">
              <span class="rv-label">Lost to rates under market</span>
              <span class="rv-value">{wholeMoney(calc.snap.discountGap)}</span>
              <span class="rv-sub">occupied rooms charged less than market</span>
            </div>
            <div class="rv-card rv-card-offline">
              <span class="rv-label">Off line rooms</span>
              <span class="rv-value">{wholeMoney(calc.snap.offlineMarket)}</span>
              <span class="rv-sub">
                {calc.snap.offline.length === 0
                  ? 'No rooms are off line. Every room counts.'
                  : `market rate of ${calc.snap.offline.length} ${calc.snap.offline.length === 1 ? 'room' : 'rooms'} not counted above`}
              </span>
              {calc.snap.offline.length > 0 && (
                <ul class="rv-offline-list">
                  {calc.snap.offline.map((o) => (
                    <li key={o.id}>
                      <Link href={`/rooms/${encodeURIComponent(o.id)}`}>Room {o.name}</Link>
                      {' '}
                      {o.market !== null ? wholeMoney(o.market) : 'no market rate'}
                      {o.reason ? ` · ${o.reason}` : ''}
                      {o.expectedBack ? ` · back ${dateText(o.expectedBack)}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {calc.snap.potential > 0 && (
            <div class="rv-bar" role="img" aria-label={`Of ${wholeMoney(calc.snap.potential)} possible, ${wholeMoney(calc.snap.expected)} is collected, ${wholeMoney(calc.snap.discountGap)} is lost to rates under market, ${wholeMoney(calc.snap.vacancyGap)} to empty rooms and ${wholeMoney(unpriced)} has no rate charged entered yet.`}>
              <span class="rv-seg rv-seg-collected" style={{ width: `${(calc.snap.expected / calc.snap.potential) * 100}%` }} title="Collecting" />
              <span class="rv-seg rv-seg-discount" style={{ width: `${(calc.snap.discountGap / calc.snap.potential) * 100}%` }} title="Rates under market" />
              <span class="rv-seg rv-seg-vacant" style={{ width: `${(calc.snap.vacancyGap / calc.snap.potential) * 100}%` }} title="Empty rooms" />
              {unpriced > 0 && <span class="rv-seg rv-seg-unpriced" style={{ width: `${(unpriced / calc.snap.potential) * 100}%` }} title="Rate not entered yet" />}
            </div>
          )}
          {calc.snap.potential > 0 && (
            <p class="rv-legend">
              <span class="rv-key rv-seg-collected" /> Collecting <span class="rv-key rv-seg-discount" /> Rates under market <span class="rv-key rv-seg-vacant" /> Empty rooms
              {unpriced > 0 && (
                <>
                  <span class="rv-key rv-seg-unpriced" /> Rate not entered yet ({wholeMoney(unpriced)} at market)
                </>
              )}
            </p>
          )}

          {(calc.snap.occupiedWithoutCharge > 0 || calc.snap.countedWithoutMarket > 0) && (
            <p class="rv-warn" role="status">
              {calc.snap.occupiedWithoutCharge > 0 && (
                <>
                  {calc.snap.occupiedWithoutCharge} occupied {calc.snap.occupiedWithoutCharge === 1 ? 'room has' : 'rooms have'} no rate charged entered yet, so {calc.snap.occupiedWithoutCharge === 1 ? 'it adds' : 'they add'} nothing to “Collecting now”.{' '}
                </>
              )}
              {calc.snap.countedWithoutMarket > 0 && (
                <>
                  {calc.snap.countedWithoutMarket} counted {calc.snap.countedWithoutMarket === 1 ? 'room has' : 'rooms have'} no market rate, so {calc.snap.countedWithoutMarket === 1 ? 'it adds' : 'they add'} nothing to “Could collect”.{' '}
                </>
              )}
              Set them on each room’s page under <Link href="/rooms">Rooms</Link>.
            </p>
          )}

          <div class="rv-grid">
            <div class="mh-panel rv-panel">
              <h3 class="mh-panel-title">Next 6 months</h3>
              <table class="rv-table">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th>Rooms occupied</th>
                    <th>Expected</th>
                    <th>Could collect</th>
                    <th>Gap</th>
                  </tr>
                </thead>
                <tbody>
                  {calc.months.map((m) => (
                    <tr key={m.day}>
                      <td>{m.label}</td>
                      <td>
                        {m.occupiedRooms} of {m.countedRooms}
                      </td>
                      <td>{wholeMoney(m.expected)}</td>
                      <td>{wholeMoney(m.potential)}</td>
                      <td>{wholeMoney(m.gap)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p class="rv-note">
                The forecast keeps today’s occupancy. It includes rate changes already planned (a rate charged with a future start date) and rooms due back in the count. It does not guess at move-ins or move-outs.
              </p>
            </div>

            <div class="mh-panel rv-panel">
              <h3 class="mh-panel-title">Rooms charged under market</h3>
              {calc.snap.lines.filter((l) => (l.discount ?? 0) > 0).length === 0 ? (
                <p class="rv-muted">No occupied room is charged less than its market rate.</p>
              ) : (
                <table class="rv-table">
                  <thead>
                    <tr>
                      <th>Room</th>
                      <th>Market</th>
                      <th>Charged</th>
                      <th>Under by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...calc.snap.lines]
                      .filter((l) => (l.discount ?? 0) > 0)
                      .sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0))
                      .slice(0, 8)
                      .map((l) => (
                        <tr key={l.id}>
                          <td>
                            <Link href={`/rooms/${encodeURIComponent(l.id)}`}>{l.name}</Link>
                          </td>
                          <td>{wholeMoney(l.market ?? 0)}</td>
                          <td>{wholeMoney(l.charged ?? 0)}</td>
                          <td>{wholeMoney(l.discount ?? 0)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
