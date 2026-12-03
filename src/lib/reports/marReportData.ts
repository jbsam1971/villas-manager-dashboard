// Reading medication administration (MAR) entries for a range of days, for the medication reports.
//
// The MAR form is huge (every scheduled dose, every day), so the platform is asked for just the days in the range, using the
// Creation Date filter. A range with too many doses is refused with a plain message rather than loading thousands of rows.

import { plainName } from '../addResident.ts'
import { extractTextFromHtml, getField, getOptionText } from '../formData.ts'
import type { FormEntryDataItem } from '../formData.ts'
import { gql } from '../gql.ts'
import { PAGE_SIZE } from '../formRows.ts'
import { DEMO_UNIT_ID } from '../rooms.ts'
import { fetchResidentLists } from '../residentRecords.ts'
import { parseDay } from './reportLogic.ts'

const MAR_FORM_ID = '1000001___1115023'
const F = {
  creationDate: '1000101___199797',
  sched: '1000101___199799',
  medication: '1000101___2197663',
  dosage: '1000101___199801',
  route: '1000101___2245847',
  administered: '1000101___199803',
  exception: '1000101___2200798',
  instructions: '1000101___199807',
  notes: '1000101___226800',
  quantity: '1000101___2606751',
}
const FIELDS = Object.values(F)

/** The most doses one report will read. A busy community has hundreds of doses a day, so ranges are kept short. */
export const MAX_DOSES = 6000

export type DoseStatus = 'given' | 'refused' | 'held' | 'exception' | 'not_charted'

export interface MarEntry {
  id: string
  recordId: string
  resident: string
  room: string | null
  /** 'YYYY-MM-DD' the dose was scheduled for. */
  day: string
  /** Scheduled time as shown ("8:00 AM"), or null. */
  sched: string | null
  medication: string
  dose: string
  route: string | null
  /** The full directions ("Administer 1 Tablet ... as needed"). */
  sig: string
  /** When it was charted ("12/03/2026 8:05AM"), or null when it has not been. */
  administeredAt: string | null
  /** The exception wording ("Refused", "Med on hold", ...), or null. */
  exception: string | null
  notes: string | null
  quantity: string | null
  status: DoseStatus
  /** A "when needed" medication (found by "PRN" or "as needed" in the directions: the form has no PRN flag). */
  prn: boolean
  /** The controlled-substance schedule ("C2"), when the medication name carries one. */
  controlled: string | null
}

/** "Lortab 10/325 (C2)" -> "C2"; "(C-IV)" -> "C4". null when the name carries no schedule. */
export function controlledSchedule(medication: string): string | null {
  const m = /\(C-?(II|III|IV|V|2|3|4|5)\)/i.exec(medication)
  if (!m) return null
  const map: Record<string, string> = { II: 'C2', III: 'C3', IV: 'C4', V: 'C5', '2': 'C2', '3': 'C3', '4': 'C4', '5': 'C5' }
  return map[m[1].toUpperCase()] ?? null
}

/** A "when needed" dose: the directions say PRN or "as needed". */
export const isPrn = (sig: string): boolean => /\bPRN\b|as needed/i.test(sig)

export function doseStatus(administeredAt: string | null, exception: string | null): DoseStatus {
  if (exception) return /hold/i.test(exception) ? 'held' : /refus/i.test(exception) ? 'refused' : 'exception'
  return administeredAt ? 'given' : 'not_charted'
}

export function parseMarEntry(args: { id: string; recordId: string; recordName: string; room: string | null; data: FormEntryDataItem[] }): MarEntry | null {
  const d = args.data
  const day = parseDay(getField(d, 'Creation Date')?.valueAsString)
  if (!day) return null
  const med = extractTextFromHtml(getField(d, 'Medication')?.valueAsString)[0]
  const medication = (med ?? 'Medication').replace(/^Medications:\s*/, '')
  const adminField = getField(d, 'Date/Time Administered')
  const administeredAt = adminField?.value != null && adminField.valueAsString ? adminField.valueAsString : null
  const exception = getOptionText(getField(d, 'Exception'))
  const sig = getField(d, 'Instructions')?.valueAsString ?? ''
  return {
    id: args.id,
    recordId: args.recordId,
    resident: plainName(args.recordName),
    room: args.room,
    day: `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`,
    sched: getOptionText(getField(d, 'Sched Admin Time')),
    medication,
    dose: getField(d, 'Dosage')?.valueAsString ?? '',
    route: getOptionText(getField(d, 'Rt of Admin')),
    sig,
    administeredAt,
    exception,
    notes: getField(d, 'Notes')?.valueAsString || null,
    quantity: getField(d, 'Quantity Administered')?.valueAsString || null,
    status: doseStatus(administeredAt, exception),
    prn: isPrn(sig),
    controlled: controlledSchedule(medication),
  }
}

interface Page {
  formEntries: { totalSize: number; rows: Array<{ formEntry: { id: string; record: { displayName: string; baseEntry: { topId: string } } | null; data: FormEntryDataItem[] } }> }
}

const QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $filter: [QueryFilterInput!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100, filter: $filter) {
      totalSize
      rows { formEntry { id record { displayName baseEntry { topId } } data(fields: $fields) { name value valueAsString } } }
    }
  }
`

const us = (iso: string): string => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`
const nextDay = (iso: string): string => {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + 1))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}

let cache: { key: string; at: number; entries: Promise<MarEntry[]> } | null = null

/** Every dose scheduled from `from` to `to` (both 'YYYY-MM-DD', inclusive). */
export function fetchMarEntries(from: string, to: string): Promise<MarEntry[]> {
  const key = `${from}|${to}`
  if (cache && cache.key === key && Date.now() - cache.at < 60_000) return cache.entries
  const entries = load(from, to)
  const mine = { key, at: Date.now(), entries }
  cache = mine
  entries.catch(() => {
    if (cache === mine) cache = null
  })
  return entries
}

async function load(from: string, to: string): Promise<MarEntry[]> {
  const filter = [
    { fieldId: F.creationDate, operation: '>=', value: us(from) },
    { fieldId: F.creationDate, operation: '<', value: us(nextDay(to)) },
  ]
  const vars = (start: number) => ({ formId: MAR_FORM_ID, unitId: DEMO_UNIT_ID, fields: FIELDS, filter, start })
  const first = await gql<Page>(QUERY, vars(0))
  const total = first.formEntries.totalSize
  if (total > MAX_DOSES) throw new Error(`That range has ${total.toLocaleString('en-US')} scheduled doses, more than a report can load at once. Choose a shorter range (up to about ${MAX_DOSES.toLocaleString('en-US')} doses).`)
  const rows = [...first.formEntries.rows]
  if (rows.length >= PAGE_SIZE && rows.length < total) {
    const starts: number[] = []
    for (let s = PAGE_SIZE; s < total; s += PAGE_SIZE) starts.push(s)
    const pages = await Promise.all(starts.map((s) => gql<Page>(QUERY, vars(s))))
    for (const p of pages) rows.push(...p.formEntries.rows)
  }
  const rooms = new Map<string, string | null>()
  try {
    const lists = await fetchResidentLists()
    for (const r of [...lists.active, ...lists.former]) rooms.set(r.recordId, r.room)
  } catch {
    // Rooms are only a nicety here.
  }
  const out: MarEntry[] = []
  for (const r of rows) {
    const recordId = r.formEntry.record?.baseEntry.topId ?? ''
    const e = parseMarEntry({ id: r.formEntry.id, recordId, recordName: r.formEntry.record?.displayName ?? 'Unknown', room: rooms.get(recordId) ?? null, data: r.formEntry.data })
    if (e) out.push(e)
  }
  return out
}
