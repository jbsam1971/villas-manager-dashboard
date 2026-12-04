// The one simple form on a room's page: market rate, rate charged, beds, and whether the room counts. One Save button.
// Only what was changed is saved; the date and a note are tucked away (the date is today unless changed).

import { useState } from 'preact/hooks'
import { Link, route } from 'preact-router'
import { currentUserName } from '../lib/currentUser.ts'
import { setFlash } from '../lib/flash.ts'
import { applyRoomEdit, planRoomEdit, PartialSaveError } from '../lib/roomEdit.ts'
import type { RoomEditInputs } from '../lib/roomEdit.ts'
import { rateInEffect } from '../lib/roomRates.ts'
import type { RateSet } from '../lib/roomRates.ts'
import { MAX_BEDS, OUT_OF_COUNT_REASONS, rateText } from '../lib/roomRules.ts'
import type { Room } from '../lib/rooms.ts'
import '../pages/staff.css'
import '../pages/rooms.css'

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

export function RoomEditForm({ room, today, sets, onRefresh }: { room: Room; today: string; sets: RateSet[] | null; onRefresh: () => void }) {
  const chargedNow = sets ? (rateInEffect(sets.filter((s) => s.roomEntryId === room.id), today)?.rate ?? null) : null
  const [v, setV] = useState<RoomEditInputs>({
    marketRate: room.marketRate === null ? '' : String(room.marketRate),
    charged: '',
    beds: String(room.numberOfBeds ?? ''),
    counts: room.countsInCensus,
    reason: '',
    expectedBack: '',
    effective: today,
    note: '',
  })
  const [more, setMore] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const set = <K extends keyof RoomEditInputs>(k: K, value: RoomEditInputs[K]) => setV((o) => ({ ...o, [k]: value }))
  const text = (k: keyof RoomEditInputs) => (e: Event) => set(k, (e.target as HTMLInputElement).value as never)
  const living = room.residentsInRoomCount ?? room.residentNames.length

  const submit = async (ev: Event) => {
    ev.preventDefault()
    setProblem(null)
    const plan = planRoomEdit(room, chargedNow, v, today)
    setErrors(plan.errors)
    if (plan.errors.effective) setMore(true)
    if (Object.keys(plan.errors).length > 0) return
    if (plan.steps.length === 0) return setProblem('Nothing has been changed yet. Type a new amount, then press Save, or use Back to Rooms.')
    setBusy(true)
    try {
      const done = await applyRoomEdit(room, plan.steps, v, (await currentUserName()) ?? '')
      setFlash(`Room ${room.roomName}: ${cap(done.join('; '))}.`)
      route('/rooms')
      // Belt and braces: if the page somehow did not move on, take the browser there.
      setTimeout(() => {
        if (location.pathname !== '/rooms') location.assign('/rooms')
      }, 1500)
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
      if (e instanceof PartialSaveError) onRefresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <section class="staff-panel" aria-label="Edit this room">
      <div class="staff-panel-head">
        <h2>Edit this room</h2>
        <span class="staff-sub">Change what you need and press Save. Anything you leave alone stays as it is.</span>
      </div>
      <form class="room-form room-edit" onSubmit={submit} noValidate aria-label="Edit this room">
        <div class="room-edit-grid">
          <label class="add-field">
            <span class="staff-lbl">Market rate per month</span>
            <input type="text" inputMode="decimal" value={v.marketRate} onInput={text('marketRate')} />
            <span class="staff-sub">What the room could collect. Blank clears it.</span>
            {errors.marketRate && <span class="add-error">{errors.marketRate}</span>}
          </label>
          <label class="add-field">
            <span class="staff-lbl">Rate charged per month</span>
            <input type="text" inputMode="decimal" placeholder={chargedNow !== null ? String(chargedNow) : 'Not entered yet'} value={v.charged} onInput={text('charged')} />
            <span class="staff-sub">What the community actually charges. Now {chargedNow !== null ? rateText(chargedNow) : 'not entered'}.</span>
            {errors.charged && <span class="add-error">{errors.charged}</span>}
          </label>
          <label class="add-field">
            <span class="staff-lbl">Number of beds</span>
            <input type="text" inputMode="numeric" value={v.beds} onInput={text('beds')} />
            <span class="staff-sub">
              {living} {living === 1 ? 'resident lives' : 'residents live'} here. Up to {MAX_BEDS}.
            </span>
            {errors.beds && <span class="add-error">{errors.beds}</span>}
          </label>
          <label class="add-field">
            <span class="staff-lbl">Counts toward census and occupancy?</span>
            <select value={v.counts ? 'yes' : 'no'} onChange={(e) => set('counts', (e.target as HTMLSelectElement).value === 'yes')}>
              <option value="yes">Yes, it counts</option>
              <option value="no">No, leave it out of the count</option>
            </select>
            {errors.counts && <span class="add-error">{errors.counts}</span>}
          </label>
        </div>

        {room.countsInCensus && !v.counts && (
          <div class="room-edit-grid">
            <label class="add-field">
              <span class="staff-lbl">Why is it not counted? *</span>
              <select value={v.reason} onChange={(e) => set('reason', (e.target as HTMLSelectElement).value)}>
                <option value="">Choose a reason</option>
                {OUT_OF_COUNT_REASONS.map((r) => (
                  <option key={r.id} value={r.name}>
                    {r.name}
                  </option>
                ))}
              </select>
              {errors.reason && <span class="add-error">{errors.reason}</span>}
            </label>
            <label class="add-field">
              <span class="staff-lbl">Expected back in count</span>
              <input type="date" value={v.expectedBack} onInput={text('expectedBack')} />
              <span class="staff-sub">Leave blank if you do not know.</span>
              {errors.expectedBack && <span class="add-error">{errors.expectedBack}</span>}
            </label>
          </div>
        )}

        <div class="room-more">
          <button type="button" class="room-more-toggle" aria-expanded={more} onClick={() => setMore((m) => !m)}>
            {more ? 'Hide' : 'Change the date or add a note'}
          </button>
          {more && (
            <div class="room-edit-grid">
              <label class="add-field">
                <span class="staff-lbl">Date this takes effect</span>
                <input type="date" value={v.effective} onInput={text('effective')} />
                <span class="staff-sub">Today unless you change it. Only a new rate charged can start in the future.</span>
                {errors.effective && <span class="add-error">{errors.effective}</span>}
              </label>
              <label class="add-field">
                <span class="staff-lbl">Note (optional)</span>
                <input type="text" value={v.note} onInput={text('note')} />
              </label>
            </div>
          )}
        </div>

        {problem && (
          <p class="staff-error" role="alert">
            {problem}
          </p>
        )}
        <div class="add-actions">
          <button type="submit" class="staff-button staff-button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          <Link class="staff-button" href="/rooms">
            Back to Rooms
          </Link>
        </div>
      </form>
    </section>
  )
}
