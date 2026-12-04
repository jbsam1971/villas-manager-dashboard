// The rate the community actually charges for each room (Setup: Room Rates), next to the market rate kept on the room itself.
//
// Each row says "from this day, this room is charged this much per month". The rate in effect on a day is the latest row on or
// before it. A row can be dated in the future (a planned increase), which is what lets the forecast show it.

import { fetchAllPages } from './formRows.ts'
import { getField, parseMoneyOrNull } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { createRow, platformDateTime } from './scheduleWrite.ts'
import { isoToPlatformDate, parseRate, platformDateToIso, platformMoney } from './roomRules.ts'
import { isRealIso } from './entries/entryLogic.ts'

export const RATE_FORM = '1000001__FID_roomRates'

export const RATE_FIELD = {
  room: '1000101___4760400',
  roomEntryId: '1000101___4760401',
  rate: '1000101___4760402',
  effective: '1000101___4760403',
  changedAt: '1000101___4760404',
  changedBy: '1000101___4760405',
  note: '1000101___4760406',
}

/** One "from this day the room is charged this much" row. */
export interface RateSet {
  id: string
  roomEntryId: string
  roomName: string
  /** Dollars a month; null when the row has no usable amount. */
  rate: number | null
  /** The day it starts ("2026-12-04"). */
  day: string
  /** When it was typed in ("12/04/2026 9:00AM") and as milliseconds (0 when unreadable). */
  changedAt: string
  recordedMs: number
  changedBy: string
  note: string
}

/** The latest row on or before `day`, or null when the room had no rate yet. Of two rows on one day the later one wins. */
export function rateInEffect(sets: RateSet[], day: string): RateSet | null {
  let best: RateSet | null = null
  for (const s of sets) {
    if (!s.day || s.rate === null || s.day > day) continue
    if (!best || s.day > best.day || (s.day === best.day && s.recordedMs > best.recordedMs)) best = s
  }
  return best
}

/** Rows grouped by room entry id. */
export function groupByRoom(sets: RateSet[]): Map<string, RateSet[]> {
  const m = new Map<string, RateSet[]>()
  for (const s of sets) m.set(s.roomEntryId, [...(m.get(s.roomEntryId) ?? []), s])
  return m
}

// ------------------------------------------------------------------ checking what was typed

/** The monthly amount charged, a real amount in dollars. Returns an error message or null. */
export function validateCharged(input: string): string | null {
  return parseRate(input) === null ? 'Enter the monthly amount the community charges for this room, for example 2,500.' : null
}

/** The day the rate starts: a real date. A future date is allowed (a planned increase). */
export function validateStartDay(iso: string): string | null {
  return isRealIso(iso) ? null : 'Choose the day this rate starts.'
}

export function rateValues(room: { name: string; id: string }, rate: string, day: string, note: string, changedBy: string, now: Date): Record<string, unknown> {
  const n = parseRate(rate)
  if (n === null) throw new Error('Not a valid rate.')
  const v: Record<string, unknown> = {
    [RATE_FIELD.room]: room.name,
    [RATE_FIELD.roomEntryId]: room.id,
    [RATE_FIELD.rate]: platformMoney(n),
    [RATE_FIELD.effective]: isoToPlatformDate(day),
    [RATE_FIELD.changedAt]: platformDateTime(now),
    [RATE_FIELD.changedBy]: changedBy,
  }
  if (note.trim()) v[RATE_FIELD.note] = note.trim()
  return v
}

// ------------------------------------------------------------------ platform calls

interface Result {
  formEntry: { id: string; data: FormEntryDataItem[] }
}

const QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { id data(fields: $fields) { name value valueAsString } } }
    }
  }
`

const str = (d: FormEntryDataItem[], label: string): string => getField(d, label)?.valueAsString?.trim() ?? ''

export function parseRateSet(id: string, d: FormEntryDataItem[]): RateSet {
  const changedAt = str(d, 'Changed At')
  const t = Date.parse(changedAt.replace(/(\d)(AM|PM)$/i, '$1 $2'))
  return {
    id,
    roomEntryId: str(d, 'Room Entry ID'),
    roomName: str(d, 'Room'),
    rate: parseMoneyOrNull(getField(d, 'Rate Charged')?.valueAsString),
    day: platformDateToIso(str(d, 'Effective Date')),
    changedAt,
    recordedMs: Number.isNaN(t) ? 0 : t,
    changedBy: str(d, 'Changed By'),
    note: str(d, 'Note'),
  }
}

/** Every rate row for every room (a small form: one row per rate change). */
export async function fetchRateSets(): Promise<RateSet[]> {
  const rows = await fetchAllPages<Result>(QUERY, { formId: RATE_FORM, unitId: DEMO_UNIT_ID, fields: Object.values(RATE_FIELD) })
  return rows.map((r) => parseRateSet(r.formEntry.id, r.formEntry.data))
}

/** Saves "from this day, this room is charged this much". */
export async function saveRate(room: { name: string; id: string }, rate: string, day: string, note: string, changedBy: string): Promise<void> {
  await createRow(RATE_FORM, rateValues(room, rate, day, note, changedBy, new Date()))
}
