// On a room's page: the market rate (what the room could collect) next to the rate actually charged, how the charged rate has
// changed over time, a form to set a new one, and the list of past entries with a date range.

import { useEffect, useState } from 'preact/hooks'
import { EntryPanel } from './EntryPanel.tsx'
import { currentUserName } from '../lib/currentUser.ts'
import { sourceByKey } from '../lib/entries/sources.ts'
import { fetchRateSets, rateInEffect, saveRate, validateCharged, validateStartDay } from '../lib/roomRates.ts'
import type { RateSet } from '../lib/roomRates.ts'
import { rangesFromSets } from '../lib/roomTimeline.ts'
import { dateText } from '../lib/reports/format.ts'
import '../pages/staff.css'
import '../pages/rooms.css'

const money = (n: number): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function RoomRateCharged({ room, today }: { room: { id: string; roomName: string; marketRate: number | null }; today: string }) {
  const [sets, setSets] = useState<RateSet[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState('')
  const [start, setStart] = useState(today)
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [flash, setFlash] = useState('')

  useEffect(() => {
    let live = true
    fetchRateSets()
      .then((all) => live && (setSets(all.filter((s) => s.roomEntryId === room.id)), setProblem(null)))
      .catch((e: unknown) => live && setProblem(e instanceof Error ? e.message : String(e)))
    return () => {
      live = false
    }
  }, [room.id, tick])

  const now = sets ? rateInEffect(sets, today) : null
  const charged = now?.rate ?? null
  const gap = room.marketRate !== null && charged !== null ? room.marketRate - charged : null
  const ranges = sets ? rangesFromSets(sets.filter((s) => s.rate !== null && s.day).map((s) => ({ day: s.day, order: s.recordedMs, value: s.rate as number, changedBy: s.changedBy, recorded: s.changedAt, note: s.note }))) : []

  const submit = async (ev: Event) => {
    ev.preventDefault()
    const found: Record<string, string> = {}
    const a = validateCharged(amount)
    const d = validateStartDay(start)
    if (a) found.amount = a
    if (d) found.start = d
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    try {
      await saveRate({ name: room.roomName, id: room.id }, amount, start, note, (await currentUserName()) ?? '')
      setOpen(false)
      setAmount('')
      setNote('')
      setStart(today)
      setFlash(start > today ? `Saved. The new rate starts on ${dateText(start)}.` : 'Saved. The rate charged was updated.')
      setTick((t) => t + 1)
    } catch (e) {
      setErrors({ form: e instanceof Error ? e.message : 'The rate could not be saved.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <section class="staff-panel" aria-label="Market rate and rate charged">
        <div class="staff-panel-head">
          <h2>Market rate and rate charged</h2>
          <button type="button" class="staff-button staff-button-primary" onClick={() => (setFlash(''), setOpen((o) => !o))}>
            {open ? 'Cancel' : 'Set the rate charged'}
          </button>
        </div>
        <div class="staff-cards">
          <div class="staff-card">
            <span class="staff-lbl">Market rate</span>
            <span class="staff-card-value">{room.marketRate !== null ? money(room.marketRate) : '—'}</span>
            <span class="staff-sub">what the room could collect a month</span>
          </div>
          <div class="staff-card">
            <span class="staff-lbl">Rate charged now</span>
            <span class="staff-card-value">{charged !== null ? money(charged) : sets ? '—' : '…'}</span>
            <span class="staff-sub">{charged !== null ? 'what the community charges a month' : sets ? 'not entered yet' : 'loading'}</span>
          </div>
          <div class="staff-card">
            <span class="staff-lbl">Difference</span>
            <span class="staff-card-value">{gap === null ? '—' : gap === 0 ? '$0.00' : `${gap > 0 ? '-' : '+'}${money(Math.abs(gap))}`}</span>
            <span class="staff-sub">{gap === null ? 'needs both rates' : gap > 0 ? 'charged below market' : gap < 0 ? 'charged above market' : 'charged at market'}</span>
          </div>
        </div>

        {flash && (
          <p class="pe-flash" role="status">
            {flash}
          </p>
        )}

        {open && (
          <form class="room-form" onSubmit={submit} noValidate aria-label="Set the rate charged">
            <h2>Set the rate charged</h2>
            <label class="add-field">
              <span class="staff-lbl">Rate charged per month</span>
              <input type="text" inputMode="decimal" placeholder="2,500" value={amount} onInput={(e) => setAmount((e.target as HTMLInputElement).value)} />
              {errors.amount && <span class="add-error">{errors.amount}</span>}
            </label>
            <label class="add-field">
              <span class="staff-lbl">Starts on</span>
              <input type="date" value={start} onInput={(e) => setStart((e.target as HTMLInputElement).value)} />
              <span class="staff-sub">A later date plans an increase: it shows in the forecast and takes over on that day.</span>
              {errors.start && <span class="add-error">{errors.start}</span>}
            </label>
            <label class="add-field">
              <span class="staff-lbl">Note (optional)</span>
              <input type="text" value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} />
            </label>
            {errors.form && (
              <p class="staff-error" role="alert">
                {errors.form}
              </p>
            )}
            <button type="submit" class="staff-button staff-button-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save rate'}
            </button>
          </form>
        )}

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
        {sets && ranges.length === 0 && <p class="staff-muted">No rate charged has been entered for this room yet.</p>}
      </section>

      <EntryPanel key={tick} source={sourceByKey('room-rates')!} title="Rate charged: past entries" where={(e) => e.fields.find((f) => f.label === 'Room Entry ID')?.text === room.id} />
    </>
  )
}
