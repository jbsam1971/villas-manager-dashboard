// Hospital transfers for the Executive Dashboard, the Hospital Transfers page and the Morning Huddle.
//
// A hospital transfer is a Discharge/Transfer entry whose "Type of Move/Transfer" is Medical Transfer. What happened next is
// read from the resident's later entries:
// - RETURNED: an Admissions entry (Admission or Re-Admission) for the same resident on or after the transfer.
// - DID NOT RETURN: a later Discharge/Transfer entry that ends their stay (Move Out/Discharge or Deceased) and no return before it.
// - STILL OUT: neither yet.
// - NO RETURN RECORDED: neither, and more than 30 days have passed. Almost always a re-admission nobody entered, so it is not
//   counted as "still out" (which would otherwise grow forever); it is shown so someone can check the record.
// The reading of the platform is in transferData.ts; everything here is pure and tested in tests/transfers.test.ts.

import type { IncidentResident } from './incidents.ts'

export interface MoveEntry {
  id: string
  recordId: string
  at: Date | null
  /** The "Type of Move/Transfer" choice, e.g. "Medical Transfer". */
  type: string
  reason: string
  destination: string
}

export interface AdmissionEntry {
  id: string
  recordId: string
  at: Date | null
  /** "Admission", "Re-Admission" or "Pending Resident". */
  type: string
}

export type Outcome = 'returned' | 'out' | 'left' | 'unrecorded'

/** After this many days with no return or move-out entered, a transfer is "no return recorded" rather than "still out". */
export const STILL_OUT_LIMIT_DAYS = 30

export interface Transfer {
  move: MoveEntry
  outcome: Outcome
  /** When they came back (returned) or left for good (left). */
  outcomeAt: Date | null
  resident: IncidentResident | null
}

const DAY = 86_400_000

export const isHospitalTransfer = (m: MoveEntry): boolean => /medical|hospital|emergency/i.test(m.type)
/** Entries that end a stay for good. */
export const endsStay = (m: MoveEntry): boolean => /move\s*out|discharge|deceased|death/i.test(m.type) && !isHospitalTransfer(m)
/** An admission that brings someone back (a "Pending Resident" entry does not). */
const isReturn = (a: AdmissionEntry): boolean => /admission/i.test(a.type)

/** A platform date value ({year, month (0-11), dayOfMonth, hourOfDay, minute}) as a local time. */
export function dateFromValue(v: unknown): Date | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.year !== 'number' || typeof o.month !== 'number' || typeof o.dayOfMonth !== 'number') return null
  const d = new Date(o.year, o.month, o.dayOfMonth, typeof o.hourOfDay === 'number' ? o.hourOfDay : 0, typeof o.minute === 'number' ? o.minute : 0)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Every hospital transfer with what happened next, newest first. */
export function buildTransfers(moves: MoveEntry[], admissions: AdmissionEntry[], who: (recordId: string) => IncidentResident | null = () => null, now: Date = new Date()): Transfer[] {
  const time = (d: Date | null) => d?.getTime() ?? 0
  return moves
    .filter(isHospitalTransfer)
    .map((move) => {
      const start = time(move.at)
      const back = admissions.filter((a) => a.recordId === move.recordId && isReturn(a) && time(a.at) >= start).sort((a, b) => time(a.at) - time(b.at))[0]
      const gone = moves.filter((m) => m.recordId === move.recordId && m.id !== move.id && endsStay(m) && time(m.at) >= start).sort((a, b) => time(a.at) - time(b.at))[0]
      // Whatever came first decides it (a return and a later move-out = returned).
      let outcome: Outcome = 'out'
      let outcomeAt: Date | null = null
      if (back && (!gone || time(back.at) <= time(gone.at))) {
        outcome = 'returned'
        outcomeAt = back.at
      } else if (gone) {
        outcome = 'left'
        outcomeAt = gone.at
      } else if (move.at && now.getTime() - start > STILL_OUT_LIMIT_DAYS * DAY) {
        outcome = 'unrecorded'
      }
      return { move, outcome, outcomeAt, resident: who(move.recordId) }
    })
    .sort((a, b) => time(b.move.at) - time(a.move.at))
}

/** Whole days between the transfer and its return, or until now while still out. */
export function daysOut(t: Transfer, now: Date): number | null {
  if (!t.move.at || t.outcome === 'unrecorded') return null
  const end = t.outcome === 'out' ? now : t.outcomeAt
  if (!end) return null
  return Math.max(0, Math.floor((end.getTime() - t.move.at.getTime()) / DAY))
}

const isoDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Transfers sent out on or between two days ("YYYY-MM-DD"; blank = open). Undated ones only when no dates are chosen. */
export function transfersInRange(list: Transfer[], from: string, to: string): Transfer[] {
  return list.filter((t) => {
    if (!t.move.at) return !from && !to
    const d = isoDay(t.move.at)
    return (!from || d >= from) && (!to || d <= to)
  })
}

export interface TransferCounts {
  sentOut: number
  returned: number
  stillOut: number
  didNotReturn: number
  unrecorded: number
}

export function transferCounts(list: Transfer[]): TransferCounts {
  return {
    sentOut: list.length,
    returned: list.filter((t) => t.outcome === 'returned').length,
    stillOut: list.filter((t) => t.outcome === 'out').length,
    didNotReturn: list.filter((t) => t.outcome === 'left').length,
    unrecorded: list.filter((t) => t.outcome === 'unrecorded').length,
  }
}

/** Everyone out at the hospital right now, whenever they went, longest first. */
export const stillOut = (list: Transfer[]): Transfer[] =>
  list.filter((t) => t.outcome === 'out').sort((a, b) => (a.move.at?.getTime() ?? 0) - (b.move.at?.getTime() ?? 0))

const day = (d: Date): string => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/** Where a transfer stands, in words, with a tone for its chip. */
export function outcomeText(t: Transfer, now: Date): { text: string; tone: 'high' | 'med' | 'info' | 'done' } {
  if (t.outcome === 'unrecorded') return { text: 'No return recorded · check the record', tone: 'med' }
  const n = daysOut(t, now)
  const days = n === null ? '' : ` (${n} ${n === 1 ? 'day' : 'days'})`
  if (t.outcome === 'returned') return { text: `Returned${t.outcomeAt ? ` ${day(t.outcomeAt)}` : ''}${days}`, tone: 'done' }
  if (t.outcome === 'left') return { text: `Did not return · moved out${t.outcomeAt ? ` ${day(t.outcomeAt)}` : ''}`, tone: 'info' }
  return { text: `Still out${days}`, tone: 'high' }
}

export const sentText = (t: Transfer): string =>
  t.move.at ? `${day(t.move.at)} · ${t.move.at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : 'Date not recorded'

export type TransferView = 'all' | 'out' | 'returned'

export const TRANSFER_VIEWS: Array<{ key: TransferView; label: string }> = [
  { key: 'all', label: 'All transfers' },
  { key: 'out', label: 'Still out' },
  { key: 'returned', label: 'Returned' },
]

export function transferView(list: Transfer[], view: TransferView): Transfer[] {
  if (view === 'out') return stillOut(list)
  if (view === 'returned') return list.filter((t) => t.outcome === 'returned')
  return list
}

export function transfersHref(view: TransferView, from = '', to = ''): string {
  const q = new URLSearchParams()
  if (view !== 'all') q.set('view', view)
  if (from) q.set('from', from)
  if (to) q.set('to', to)
  const s = q.toString()
  return `/transfers${s ? `?${s}` : ''}`
}
