// One simple "Edit this room" form: market rate, rate charged, beds and whether the room counts, saved together.
//
// planRoomEdit() works out what actually changed and checks it (pure, tested in tests/roomEdit.test.ts); applyRoomEdit() saves the
// changes one after another. Only boxes that differ from what the room has now are saved, so touching nothing saves nothing.

import { fetchRooms } from './rooms.ts'
import type { Room } from './rooms.ts'
import { saveRate, validateCharged, validateStartDay } from './roomRates.ts'
import { bedsText, parseRate, rateText, validateBeds, validateEffectiveDay, validateOutOfCount, validateRate } from './roomRules.ts'
import type { OutOfCount } from './roomRules.ts'
import { changeBeds, changeMarketRate, putBackInCount, takeOutOfCount } from './roomWrite.ts'

export interface RoomEditInputs {
  marketRate: string
  charged: string
  beds: string
  counts: boolean
  /** Only used when the room is being taken out of the count. */
  reason: string
  expectedBack: string
  /** The day the changes take effect ("2026-12-04") and an optional note for the history. */
  effective: string
  note: string
}

export type Step = { kind: 'market'; rate: number | null } | { kind: 'charged'; rate: number } | { kind: 'beds'; beds: number } | { kind: 'out' } | { kind: 'back' }

export interface Plan {
  errors: Record<string, string>
  steps: Step[]
}

type RoomForEdit = Pick<Room, 'marketRate' | 'numberOfBeds' | 'countsInCensus' | 'residentsInRoomCount'>

/** What has to be saved, and what is wrong with the form. `chargedNow` is the rate in force today (null when none entered). */
export function planRoomEdit(room: RoomForEdit, chargedNow: number | null, i: RoomEditInputs, today: string): Plan {
  const errors: Record<string, string> = {}
  const steps: Step[] = []

  const marketErr = validateRate(i.marketRate)
  if (marketErr) errors.marketRate = marketErr
  else {
    const next = i.marketRate.trim() === '' ? null : parseRate(i.marketRate)
    if (next !== room.marketRate) steps.push({ kind: 'market', rate: next })
  }

  if (i.charged.trim() !== '') {
    const chargedErr = validateCharged(i.charged)
    if (chargedErr) errors.charged = chargedErr
    else {
      const next = parseRate(i.charged) as number
      if (next !== chargedNow) steps.push({ kind: 'charged', rate: next })
    }
  }

  const bedsErr = validateBeds(i.beds, room)
  if (bedsErr) errors.beds = bedsErr
  else if (Number(i.beds) !== room.numberOfBeds) steps.push({ kind: 'beds', beds: Number(i.beds) })

  if (room.countsInCensus && !i.counts) {
    const o: OutOfCount = { reason: i.reason, since: i.effective, expectedBack: i.expectedBack, note: i.note }
    const e = validateOutOfCount(o, room)
    if (e.room) errors.counts = e.room
    if (e.reason) errors.reason = e.reason
    if (e.expectedBack) errors.expectedBack = e.expectedBack
    if (!e.room && !e.reason && !e.expectedBack) steps.push({ kind: 'out' })
  } else if (!room.countsInCensus && i.counts) {
    steps.push({ kind: 'back' })
  }

  // The date applies to everything saved. Only a planned rate charged may start later than today.
  const dayErr = steps.some((s) => s.kind !== 'charged') ? validateEffectiveDay(i.effective, today) : validateStartDay(i.effective)
  if (dayErr) errors.effective = dayErr

  return { errors, steps }
}

/** One plain sentence about a saved step. */
export function stepText(s: Step): string {
  switch (s.kind) {
    case 'market':
      return `market rate is now ${rateText(s.rate)}`
    case 'charged':
      return `rate charged is now ${rateText(s.rate)}`
    case 'beds':
      return `the room now has ${bedsText(s.beds)}`
    case 'out':
      return 'the room is out of the census and occupancy count'
    case 'back':
      return 'the room counts toward census and occupancy again'
  }
}

/** Some steps were saved before one failed. */
export class PartialSaveError extends Error {
  done: string[]
  constructor(done: string[], cause: unknown) {
    super(
      `${done.length > 0 ? `Saved: ${done.join('; ')}. Then something went wrong: ` : ''}${cause instanceof Error ? cause.message : String(cause)}${done.length > 0 ? ' The page has been refreshed; check what is shown and save the rest again.' : ''}`,
    )
    this.done = done
  }
}

/** Saves the steps in order. Each change to the room itself checks the room's version, so the room is read again between them. */
export async function applyRoomEdit(room: Room, steps: Step[], i: RoomEditInputs, changedBy: string): Promise<string[]> {
  const done: string[] = []
  let current = room
  let touchedRoom = false
  try {
    for (const s of steps) {
      if (s.kind === 'charged') {
        await saveRate({ name: room.roomName, id: room.id }, String(s.rate), i.effective, i.note, changedBy)
      } else {
        if (touchedRoom) current = (await fetchRooms()).find((r) => r.id === room.id) ?? current
        if (s.kind === 'market') await changeMarketRate(current, s.rate, i.effective, i.note)
        else if (s.kind === 'beds') await changeBeds(current, s.beds, i.effective, i.note)
        else if (s.kind === 'out') await takeOutOfCount(current, { reason: i.reason, since: i.effective, expectedBack: i.expectedBack, note: i.note })
        else await putBackInCount(current, i.effective, i.note)
        touchedRoom = true
      }
      done.push(stepText(s))
    }
  } catch (e) {
    throw new PartialSaveError(done, e)
  }
  return done
}
