// Room history reports: Market Rate History (date ranges) and Room Change History (every change).
//
// Both read the Room Change Log and are tested in tests/roomTimeline.test.ts.

import { effectiveDay, kindOf, mismatch, overlaps, rangeDays, rateRanges } from '../roomTimeline.ts'
import type { Kind, LogLike } from '../roomTimeline.ts'
import { compareRoomNamesNaturally } from '../rooms.ts'
import { dateText } from './format.ts'
import type { ReportResult, ReportRow } from './types.ts'

export interface RoomLike {
  id: string
  roomName: string
  marketRate: number | null
}

const money = (n: number | null): string => (n === null ? 'no rate set' : `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

const inRange = (day: string, from: string, to: string): boolean => (!from || day >= from) && (!to || day <= to)

/** What the market rate of each room was, from which day to which day. */
export function buildRateHistoryReport(log: LogLike[], rooms: RoomLike[], f: { room: string; from: string; to: string }, today: string): ReportResult {
  const wanted = rooms.filter((r) => !f.room || f.room === 'all' || r.id === f.room).sort((a, b) => compareRoomNamesNaturally(a.roomName, b.roomName))
  const rows: ReportRow[] = []
  let roomsShown = 0
  let outside = 0
  for (const room of wanted) {
    const mine = log.filter((l) => l.roomEntryId === room.id)
    const rs = rateRanges(mine)
    const shown: ReportRow[] = []
    if (rs.length === 0) {
      if (room.marketRate !== null && overlaps(null, null, f.from, f.to)) shown.push({ cells: [room.roomName, room.marketRate, 'Before records began', 'Now', null, '', '', 'No changes recorded for this room.'] })
    } else {
      for (const r of rs) {
        if (!overlaps(r.from, r.to, f.from, f.to)) continue
        shown.push({ cells: [room.roomName, r.value ?? 'No rate set', r.from ? dateText(r.from) : 'Before records began', r.to ? dateText(r.to) : 'Now', rangeDays(r.from, r.to, today), r.changedBy, r.recorded, r.note], tone: r.to === null ? 'info' : undefined })
      }
      const m = mismatch(rs, room.marketRate)
      if (m) {
        outside++
        shown.push({ cells: [room.roomName, room.marketRate, 'Not recorded', 'Now', null, '', '', `BlueStep shows ${money(room.marketRate)} now, but the last recorded change set ${money(m.last)}. It was probably changed in BlueStep itself, so that change is not in this history.`], tone: 'warn' })
      }
    }
    if (shown.length) roomsShown++
    rows.push(...shown)
  }
  const changes = log.filter((l) => kindOf(l.changeType) === 'rate' && wanted.some((r) => r.id === l.roomEntryId) && inRange(effectiveDay(l), f.from, f.to)).length
  return {
    columns: [
      { key: 'room', label: 'Room' },
      { key: 'rate', label: 'Market rate / month', align: 'right', format: 'money' },
      { key: 'from', label: 'From' },
      { key: 'to', label: 'To' },
      { key: 'days', label: 'Days', align: 'right', format: 'number' },
      { key: 'by', label: 'Changed by' },
      { key: 'recorded', label: 'Recorded' },
      { key: 'note', label: 'Note' },
    ],
    rows,
    summaries: [
      { label: 'Rooms shown', value: String(roomsShown) },
      { label: 'Rate changes', value: String(changes), sub: f.from || f.to ? 'in the days chosen' : 'on record' },
      ...(outside > 0 ? [{ label: 'Changed outside the dashboard', value: String(outside), sub: 'amber rows: not recorded here', tone: 'warn' as const }] : []),
    ],
    notes: [
      'Each row is a stretch of days a rate applied. “Now” is the rate in effect today. Changes follow the effective date you entered, so one entered late still lands in the right place.',
      'Only changes made on the Rooms page are recorded. Where a rate was set before the history began, the first row starts at “Before records began”.',
    ],
  }
}

const KIND_LABEL: Record<Kind, string> = { added: 'Room added', rate: 'Market rate changed', beds: 'Beds changed', out: 'Taken out of count', back: 'Put back in count', other: 'Other change' }

/** Every change made to a room, newest first. */
export function buildRoomChangesReport(log: LogLike[], f: { room: string; type: string; from: string; to: string }): ReportResult {
  const wanted = log
    .filter((l) => (!f.room || f.room === 'all' || l.roomEntryId === f.room) && (!f.type || f.type === 'all' || kindOf(l.changeType) === f.type) && inRange(effectiveDay(l) || '', f.from, f.to))
    .sort((a, b) => b.recordedMs - a.recordedMs)
  const rows: ReportRow[] = wanted.map((l) => ({ cells: [l.changedAt, l.roomName, l.changeType || KIND_LABEL[kindOf(l.changeType)], l.effective, l.oldValue || '—', l.newValue || '—', l.changedBy, l.note] }))
  const count = (k: Kind) => wanted.filter((l) => kindOf(l.changeType) === k).length
  return {
    columns: [
      { key: 'recorded', label: 'Recorded' },
      { key: 'room', label: 'Room' },
      { key: 'change', label: 'Change' },
      { key: 'effective', label: 'Effective' },
      { key: 'was', label: 'Was' },
      { key: 'now', label: 'Now' },
      { key: 'by', label: 'Changed by' },
      { key: 'note', label: 'Note' },
    ],
    rows,
    summaries: [
      { label: 'Changes', value: String(wanted.length) },
      { label: 'Rooms changed', value: String(new Set(wanted.map((l) => l.roomEntryId)).size) },
      { label: 'Market rate changes', value: String(count('rate')) },
      { label: 'Bed changes', value: String(count('beds')) },
      { label: 'Out of / back in count', value: String(count('out') + count('back')) },
    ],
    notes: ['Recorded is when the change was typed in; Effective is the day it took effect. Only changes made on the Rooms page are listed.'],
  }
}
