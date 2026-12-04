// Room history as date ranges: what a room's market rate (or bed count) was, from which day to which day.
//
// The Room Change Log holds one row per change, with the day it took effect. Here those rows are turned into ranges
// ("$4,000 from Jan 1 to Jun 30, $4,200 from Jul 1 to now"). A change entered after the fact still lands in the right place,
// because ranges follow the effective day, not the day it was typed in.
// Tested in tests/roomTimeline.test.ts. Only changes made through the dashboard are in the log; a mismatch with what the room
// shows now is reported rather than hidden.

import { platformDateToIso, toIso } from './roomRules.ts'

/** One change-log row, as read from the platform (see roomHistory.ts). */
export interface LogLike {
  id: string
  roomName: string
  roomEntryId: string
  /** When it was recorded ("12/04/2026 9:00AM") and as a time in milliseconds (0 when unreadable). */
  changedAt: string
  recordedMs: number
  /** The day it took effect ("12/04/2026"), or ''. */
  effective: string
  changeType: string
  oldValue: string
  newValue: string
  changedBy: string
  note: string
}

export type Kind = 'added' | 'rate' | 'beds' | 'out' | 'back' | 'other'

const KIND_OF: Record<string, Kind> = {
  'room added': 'added',
  'market rate changed': 'rate',
  'beds changed': 'beds',
  'taken out of count': 'out',
  'put back in count': 'back',
}

export const kindOf = (changeType: string): Kind => KIND_OF[changeType.trim().toLowerCase()] ?? 'other'

/** The day a log row took effect: its effective day, or the day it was recorded when none was given. */
export function effectiveDay(l: Pick<LogLike, 'effective' | 'changedAt'>): string {
  return platformDateToIso(l.effective) || platformDateToIso(l.changedAt)
}

// ------------------------------------------------------------------ reading the log's text

/** "$4,000.00" -> 4000; "not set" or anything else -> null. */
export function rateFromText(s: string): number | null {
  const m = /\$\s*([\d,]+(?:\.\d{1,2})?)/.exec(s)
  if (!m) return null
  const n = Number(m[1].replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

/** "3 beds" or "1 bed, Memory Care, ..." -> 3 / 1; "not set" or anything else -> null. */
export function bedsFromText(s: string): number | null {
  const m = /(\d+)\s+beds?\b/i.exec(s)
  return m ? Number(m[1]) : null
}

// ------------------------------------------------------------------ ranges

export interface Range<V> {
  value: V
  /** First day it applied ("2026-07-01"), or null for "before the history began". */
  from: string | null
  /** Last day it applied, or null for "still the case". */
  to: string | null
  /** Who made the change that started this range, when it was recorded, and the note given. */
  changedBy: string
  recorded: string
  note: string
}

interface ValueEvent<V> {
  day: string
  order: number
  /** What it was before; `hasBefore` is false for a room's first entry (nothing came before it). */
  before: V
  hasBefore: boolean
  after: V
  changedBy: string
  recorded: string
  note: string
}

export function dayBefore(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return toIso(new Date(y, m - 1, d - 1))
}

/** Turns changes into ranges. Two changes on one day leave only the later one; the range that lasted no time is dropped. */
function ranges<V>(events: ValueEvent<V>[]): Range<V>[] {
  const sorted = [...events].sort((a, b) => a.day.localeCompare(b.day) || a.order - b.order)
  const out: Range<V>[] = []
  const first = sorted[0]
  if (first && first.hasBefore) out.push({ value: first.before, from: null, to: dayBefore(first.day), changedBy: '', recorded: '', note: '' })
  sorted.forEach((e, i) => {
    const next = sorted[i + 1]
    if (next && next.day === e.day) return
    out.push({ value: e.after, from: e.day, to: next ? dayBefore(next.day) : null, changedBy: e.changedBy, recorded: e.recorded, note: e.note })
  })
  // The first range has no start when it came from "before": its end was set above; drop it if the change was the first day we know of.
  return out.filter((r) => !(r.from !== null && r.to !== null && r.to < r.from))
}

function toEvent<V>(l: LogLike, before: V, after: V, hasBefore: boolean): ValueEvent<V> {
  return { day: effectiveDay(l), order: l.recordedMs, before, hasBefore, after, changedBy: l.changedBy, recorded: l.changedAt, note: l.note }
}

/** One room's market rate over time, oldest range first. */
export function rateRanges(log: LogLike[]): Range<number | null>[] {
  const events: ValueEvent<number | null>[] = []
  for (const l of log) {
    const k = kindOf(l.changeType)
    if (!effectiveDay(l)) continue
    if (k === 'added') events.push(toEvent(l, null, rateFromText(l.newValue), false))
    else if (k === 'rate') events.push(toEvent(l, rateFromText(l.oldValue), rateFromText(l.newValue), true))
  }
  return ranges(events)
}

/** One room's number of beds over time, oldest range first. */
export function bedRanges(log: LogLike[]): Range<number | null>[] {
  const events: ValueEvent<number | null>[] = []
  for (const l of log) {
    const k = kindOf(l.changeType)
    if (!effectiveDay(l)) continue
    if (k === 'added') events.push(toEvent(l, null, bedsFromText(l.newValue), false))
    else if (k === 'beds') events.push(toEvent(l, bedsFromText(l.oldValue), bedsFromText(l.newValue), true))
  }
  return ranges(events)
}

export interface OutRange {
  from: string
  /** The last day it was out of the count, or null when it still is. */
  to: string | null
  /** The reason and expected return, as recorded ("Renovation or repair, expected back 12/20/2026"). */
  detail: string
  changedBy: string
  note: string
}

/** The stretches a room was out of the census and occupancy count. */
export function outOfCountRanges(log: LogLike[]): OutRange[] {
  const events = log
    .map((l) => ({ l, k: kindOf(l.changeType), day: effectiveDay(l) }))
    .filter((e) => (e.k === 'out' || e.k === 'back') && e.day)
    .sort((a, b) => a.day.localeCompare(b.day) || a.l.recordedMs - b.l.recordedMs)
  const out: OutRange[] = []
  let open: OutRange | null = null
  for (const e of events) {
    if (e.k === 'out') {
      if (open) {
        open.to = dayBefore(e.day)
        out.push(open)
      }
      open = { from: e.day, to: null, detail: e.l.newValue.replace(/^Not counted:\s*/i, ''), changedBy: e.l.changedBy, note: e.l.note }
    } else if (open) {
      open.to = e.day <= open.from ? open.from : dayBefore(e.day)
      out.push(open)
      open = null
    }
  }
  if (open) out.push(open)
  return out
}

/** Days a range lasted, counting both ends; a range with no start has no length; one with no end runs to `today`. */
export function rangeDays(from: string | null, to: string | null, today: string): number | null {
  if (!from) return null
  const end = to ?? today
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  return days > 0 ? days : 0
}

/** True when a range overlaps the days asked for (either end of the question may be open). */
export function overlaps(from: string | null, to: string | null, askFrom: string, askTo: string): boolean {
  if (askFrom && to !== null && to < askFrom) return false
  if (askTo && from !== null && from > askTo) return false
  return true
}

/**
 * Says so when the last change in the history is not what the room shows now: someone changed it in BlueStep itself, or the
 * history started after the value was first set. Returns null when they agree, or when there is nothing to compare.
 */
export function mismatch<V>(rs: Range<V>[], current: V): { last: V } | null {
  const last = rs[rs.length - 1]
  if (!last) return null
  return last.value === current ? null : { last: last.value }
}

/** One "from this day the value is X" row, for values kept as a list of dated settings (such as the rate charged). */
export interface SetPoint<V> {
  day: string
  /** Breaks a tie between two rows on one day: the later one wins. */
  order: number
  value: V
  changedBy: string
  recorded: string
  note: string
}

/** Dated settings as ranges, oldest first. Each lasts until the day before the next one starts; the last has no end. */
export function rangesFromSets<V>(points: SetPoint<V>[]): Range<V>[] {
  const sorted = [...points].sort((a, b) => a.day.localeCompare(b.day) || a.order - b.order)
  const out: Range<V>[] = []
  sorted.forEach((p, i) => {
    const next = sorted[i + 1]
    if (next && next.day === p.day) return
    out.push({ value: p.value, from: p.day, to: next ? dayBefore(next.day) : null, changedBy: p.changedBy, recorded: p.recorded, note: p.note })
  })
  return out
}
