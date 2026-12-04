// The record of one huddle: what was on screen that morning (saved when the huddle is finished), what was said, and the action
// items raised and closed that day. Pure rules are tested in tests/huddleRecord.test.ts; loading is at the bottom.

import { fetchAllPages } from './formRows.ts'
import { dateFilter } from './entries/entryLogic.ts'
import type { FormEntryDataItem } from './formData.ts'
import { ACTION_FIELD, LOG_FIELD, ACTION_FORM, LOG_FORM, parseItem, parseLog } from './huddle.ts'
import type { ActionItem, HuddleLog } from './huddle.ts'
import { DEMO_UNIT_ID } from './rooms.ts'

// ------------------------------------------------------------------ the snapshot

export interface SnapshotShift {
  shift: string
  time: string
  scheduled: number
  required: number
  status: string
}

export interface SnapshotMedGroup {
  resident: string
  room: string
  what: string
  count: number
  medications: string[]
}

export interface SnapshotOffline {
  room: string
  reason: string
  expectedBack: string
}

export interface SnapshotItem {
  item: string
  owner: string
  due: string
  raised: string
}

/** Every part is null when that information had not loaded at the moment the huddle was finished: it is then shown as "not saved", never guessed. */
export interface HuddleSnapshot {
  v: 1
  carried: SnapshotItem[] | null
  meds: { day: string; doses: number; given: number; followUp: number; groups: SnapshotMedGroup[] } | null
  watch: Array<{ name: string; room: string; signals: string[] }> | null
  staffing: { shifts: SnapshotShift[]; callOffs: number; certsExpiring: number } | null
  census: { occupied: number; counted: number; openBeds: number; offline: SnapshotOffline[] } | null
}

const MAX_LIST = 30

/** Trims the lists so the saved text stays small. */
export function buildSnapshot(s: Omit<HuddleSnapshot, 'v'>): HuddleSnapshot {
  return {
    v: 1,
    carried: s.carried ? s.carried.slice(0, MAX_LIST) : null,
    meds: s.meds ? { ...s.meds, groups: s.meds.groups.slice(0, MAX_LIST) } : null,
    watch: s.watch ? s.watch.slice(0, MAX_LIST) : null,
    staffing: s.staffing,
    census: s.census ? { ...s.census, offline: s.census.offline.slice(0, MAX_LIST) } : null,
  }
}

export const snapshotText = (s: HuddleSnapshot): string => JSON.stringify(s)

const isArr = (v: unknown): v is unknown[] => Array.isArray(v)
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Reads the saved text back. Anything that is not a snapshot (blank, damaged, from a later version) is null, never an error. */
export function parseSnapshot(text: string): HuddleSnapshot | null {
  if (!text.trim()) return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObj(raw) || raw.v !== 1) return null
  const part = <T>(v: unknown, ok: (x: unknown) => boolean): T | null => (v !== null && v !== undefined && ok(v) ? (v as T) : null)
  return {
    v: 1,
    carried: part(raw.carried, isArr),
    meds: part(raw.meds, (x) => isObj(x) && isArr((x as Record<string, unknown>).groups)),
    watch: part(raw.watch, isArr),
    staffing: part(raw.staffing, (x) => isObj(x) && isArr((x as Record<string, unknown>).shifts)),
    census: part(raw.census, (x) => isObj(x) && isArr((x as Record<string, unknown>).offline)),
  }
}

// ------------------------------------------------------------------ the day's action items

export interface DayItems {
  /** Raised at this huddle. */
  raised: ActionItem[]
  /** Closed on this day, though raised earlier. */
  closedEarlier: ActionItem[]
}

/** Splits the items touched on `day`. Items raised that day are listed once, even if they were also closed that day. */
export function dayItems(items: ActionItem[], day: string): DayItems {
  const byName = (a: ActionItem, b: ActionItem) => a.item.localeCompare(b.item)
  return {
    raised: items.filter((a) => a.raised === day).sort(byName),
    closedEarlier: items.filter((a) => a.done && a.doneOn === day && a.raised !== day).sort(byName),
  }
}

/** "9:12AM" out of "12/04/2026 9:12AM". */
export const timeOfDay = (platformDateTime: string): string => platformDateTime.replace(/^\S+\s/, '')

/** A huddle is locked once it has been finished. */
export const isFinished = (l: HuddleLog | undefined): boolean => !!l?.finishedAt

/** Every word typed must appear somewhere in the huddle's text. */
export function logMatches(l: HuddleLog, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = `${l.date} ${l.ledBy} ${l.attendees} ${l.staffInput} ${l.notes}`.toLowerCase()
  return words.every((w) => hay.includes(w))
}

// ------------------------------------------------------------------ loading

interface Row {
  formEntry: { id: string; rowVersion: number; data: FormEntryDataItem[] }
}

const QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int, $filter: [QueryFilterInput!]) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100, filter: $filter) {
      totalSize
      rows { formEntry { id rowVersion data(fields: $fields) { name value valueAsString } } }
    }
  }
`

/** The huddles held from one day to another (inclusive): only those are read from the platform. */
export async function fetchLogsBetween(from: string, to: string): Promise<HuddleLog[]> {
  const rows = await fetchAllPages<Row>(QUERY, { formId: LOG_FORM, unitId: DEMO_UNIT_ID, fields: Object.values(LOG_FIELD), filter: dateFilter(LOG_FIELD.date, from, to) })
  return rows.map((r) => parseLog(r.formEntry)).filter((l) => l.date)
}

/** The huddle held on one day (the one with the most written, if two were saved at once). */
export async function fetchLogForDay(day: string): Promise<HuddleLog | undefined> {
  const logs = await fetchLogsBetween(day, day)
  const size = (l: HuddleLog) => l.ledBy.length + l.attendees.length + l.staffInput.length + l.notes.length + l.snapshot.length
  return logs.sort((a, b) => size(b) - size(a))[0]
}

/** The action items raised on a day and those closed on it. */
export async function fetchDayItems(day: string): Promise<DayItems> {
  const fields = Object.values(ACTION_FIELD)
  const [raised, closed] = await Promise.all([
    fetchAllPages<Row>(QUERY, { formId: ACTION_FORM, unitId: DEMO_UNIT_ID, fields, filter: dateFilter(ACTION_FIELD.raised, day, day) }),
    fetchAllPages<Row>(QUERY, { formId: ACTION_FORM, unitId: DEMO_UNIT_ID, fields, filter: dateFilter(ACTION_FIELD.doneOn, day, day) }),
  ])
  const seen = new Map<string, ActionItem>()
  for (const r of [...raised, ...closed]) {
    const a = parseItem(r.formEntry)
    if (a.item) seen.set(a.id, a)
  }
  return dayItems([...seen.values()], day)
}
