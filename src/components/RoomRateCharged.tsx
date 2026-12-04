// On a room's page: the market rate (what the room could collect) next to the rate actually charged, how the charged rate has
// changed over time, and the list of past entries with a date range. Changes are made in the "Edit this room" form above.

import { route } from 'preact-router'
import { EntryPanel } from './EntryPanel.tsx'
import { setFlash } from '../lib/flash.ts'
import { sourceByKey } from '../lib/entries/sources.ts'
import { rateInEffect } from '../lib/roomRates.ts'
import type { RateSet } from '../lib/roomRates.ts'
import { rangesFromSets } from '../lib/roomTimeline.ts'
import { dateText } from '../lib/reports/format.ts'
import '../pages/staff.css'
import '../pages/rooms.css'

const money = (n: number): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function RoomRateCharged({ room, today, sets, problem }: { room: { id: string; roomName: string; marketRate: number | null }; today: string; sets: RateSet[] | null; problem: string | null }) {
  const mine = sets ? sets.filter((s) => s.roomEntryId === room.id) : null
  const charged = mine ? (rateInEffect(mine, today)?.rate ?? null) : null
  const gap = room.marketRate !== null && charged !== null ? room.marketRate - charged : null
  const ranges = mine ? rangesFromSets(mine.filter((s) => s.rate !== null && s.day).map((s) => ({ day: s.day, order: s.recordedMs, value: s.rate as number, changedBy: s.changedBy, recorded: s.changedAt, note: s.note }))) : []

  return (
    <>
      <section class="staff-panel" aria-label="Market rate and rate charged">
        <div class="staff-panel-head">
          <h2>Market rate and rate charged</h2>
        </div>
        <div class="staff-cards">
          <div class="staff-card">
            <span class="staff-lbl">Market rate</span>
            <span class="staff-card-value">{room.marketRate !== null ? money(room.marketRate) : '—'}</span>
            <span class="staff-sub">what the room could collect a month</span>
          </div>
          <div class="staff-card">
            <span class="staff-lbl">Rate charged now</span>
            <span class="staff-card-value">{charged !== null ? money(charged) : mine ? '—' : '…'}</span>
            <span class="staff-sub">{charged !== null ? 'what the community charges a month' : mine ? 'not entered yet' : 'loading'}</span>
          </div>
          <div class="staff-card">
            <span class="staff-lbl">Difference</span>
            <span class="staff-card-value">{gap === null ? '—' : gap === 0 ? '$0.00' : `${gap > 0 ? '-' : '+'}${money(Math.abs(gap))}`}</span>
            <span class="staff-sub">{gap === null ? 'needs both rates' : gap > 0 ? 'charged below market' : gap < 0 ? 'charged above market' : 'charged at market'}</span>
          </div>
        </div>

        {problem && <p class="staff-error">Could not load the rate charged: {problem}</p>}
        {ranges.length > 0 && (
          <div class="room-ranges">
            <h3>Rate charged over time</h3>
            <div>
              {[...ranges].reverse().map((r, i) => (
                <div key={i} class="room-range-row">
                  <span class="staff-name">{money(r.value)} a month</span>
                  <span>
                    {r.from && r.from > today
                      ? `Planned: starts ${dateText(r.from)}${r.to ? ` to ${dateText(r.to)}` : ''}`
                      : `${r.from ? dateText(r.from) : ''} to ${r.to ? dateText(r.to) : 'now'}`}
                  </span>
                  <span class="staff-sub">{[r.changedBy, r.note].filter(Boolean).join(' · ')}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {mine && ranges.length === 0 && <p class="staff-muted">No rate charged has been entered for this room yet.</p>}
      </section>

      <EntryPanel
        source={sourceByKey('room-rates')!}
        title="Rate charged: past entries"
        afterSave={(m) => {
          setFlash(`Room ${room.roomName}: ${m}`)
          route('/rooms')
        }}
        where={(e) => e.fields.find((f) => f.label === 'Room Entry ID')?.text === room.id}
      />
    </>
  )
}
