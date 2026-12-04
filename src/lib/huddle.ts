// Morning Huddle: the action items and the daily notes.
//
// A huddle is a short stand-up at the start of the day with the same agenda every day. What makes it work is that every
// issue is given an owner and a due date, and stays on the list until it is done, so the next huddle starts by closing the
// loop on yesterday's items. Two forms hold that: "Setup: Huddle Action Items" (one entry per item) and "Setup: Huddle Log"
// (one entry per day: who led it, who came, staff input, notes).
// The rules here are tested in tests/huddle.test.ts; loading and saving are at the bottom.

import { fetchAllPages } from './formRows.ts'
import { getField, parseBooleanOrNull } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'
import { isoToPlatformDate, platformDateToIso, toIso } from './roomRules.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { createRow, platformDateTime, updateRow } from './scheduleWrite.ts'

export const ACTION_FORM = '1000001__FID_huddleActionItems'
export const LOG_FORM = '1000001__FID_huddleLog'

const P = '1000101___'
export const ACTION_FIELD = { item: `${P}4760392`, owner: `${P}4760393`, due: `${P}4760394`, done: `${P}4760395`, raised: `${P}4760396`, doneOn: `${P}4760397`, about: `${P}4760398`, details: `${P}4760399` }
export const LOG_FIELD = { date: `${P}4760386`, ledBy: `${P}4760387`, attendees: `${P}4760388`, staffInput: `${P}4760389`, notes: `${P}4760390`, finishedAt: `${P}4760391`, snapshot: `${P}4760407` }

export const MAX_ITEM = 200
export const MAX_OWNER = 60
export const MAX_DETAILS = 2000
export const MAX_NOTES = 4000

/** Where an action item came from, in the order of the huddle. Stored as text on the item. */
export const ABOUT_CHOICES = ['Yesterday’s items', 'Last 24 hours', 'Residents', 'Today (staffing, rooms)', 'Staff input', 'Other']

// ------------------------------------------------------------------ dates

const isRealIso = (iso: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return false
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3])
}

/** Whole days from one "YYYY-MM-DD" to another (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** The day before an ISO day. */
export function dayBefore(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return toIso(new Date(y, m - 1, d - 1))
}

/** "Fri, Dec 4" for an ISO day; '' for anything else. */
export function shortDay(iso: string): string {
  if (!isRealIso(iso)) return ''
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

// ------------------------------------------------------------------ action items

export interface ActionItem {
  id: string
  version: number
  item: string
  owner: string
  /** "2026-12-04" or '' */
  due: string
  done: boolean
  raised: string
  doneOn: string
  about: string
  details: string
}

export type ItemStatus = 'done' | 'overdue' | 'today' | 'open'

/** Done; past its due date; due today; or still open (due later, or no date). */
export function itemStatus(a: Pick<ActionItem, 'done' | 'due'>, today: string): ItemStatus {
  if (a.done) return 'done'
  if (!a.due) return 'open'
  if (a.due < today) return 'overdue'
  return a.due === today ? 'today' : 'open'
}

export const STATUS_TEXT: Record<ItemStatus, string> = { done: 'Done', overdue: 'Overdue', today: 'Due today', open: 'Open' }

const STATUS_RANK: Record<ItemStatus, number> = { overdue: 0, today: 1, open: 2, done: 3 }

/** Overdue first (the oldest first), then due today, then the rest by due date, items with no date last. */
export function sortItems(items: ActionItem[], today: string): ActionItem[] {
  return [...items].sort((a, b) => {
    const r = STATUS_RANK[itemStatus(a, today)] - STATUS_RANK[itemStatus(b, today)]
    if (r !== 0) return r
    if (a.due !== b.due) return !a.due ? 1 : !b.due ? -1 : a.due.localeCompare(b.due)
    return a.raised.localeCompare(b.raised) || a.item.localeCompare(b.item)
  })
}

export interface ItemCounts {
  open: number
  overdue: number
  dueToday: number
  /** Done in the last 7 days (today included). */
  closedThisWeek: number
}

export function countItems(items: ActionItem[], today: string): ItemCounts {
  let open = 0
  let overdue = 0
  let dueToday = 0
  let closedThisWeek = 0
  for (const a of items) {
    const s = itemStatus(a, today)
    if (s === 'done') {
      if (a.doneOn && daysBetween(a.doneOn, today) >= 0 && daysBetween(a.doneOn, today) < 7) closedThisWeek++
      continue
    }
    open++
    if (s === 'overdue') overdue++
    if (s === 'today') dueToday++
  }
  return { open, overdue, dueToday, closedThisWeek }
}

/** Open items raised before today: the "close the loop" list at the top of the huddle. */
export const carriedOver = (items: ActionItem[], today: string): ActionItem[] => sortItems(items.filter((a) => !a.done && a.raised < today), today)

/** Items raised today (whether or not they are already done): the "new from today" list. */
export const raisedToday = (items: ActionItem[], today: string): ActionItem[] => items.filter((a) => a.raised === today).sort((a, b) => a.item.localeCompare(b.item))

export interface NewItem {
  item: string
  owner: string
  due: string
  about: string
  details: string
}

export const BLANK_ITEM: NewItem = { item: '', owner: '', due: '', about: ABOUT_CHOICES[ABOUT_CHOICES.length - 1], details: '' }

export type ItemErrors = Partial<Record<keyof NewItem, string>>

/** Every item needs what to do, who owns it and when it is due: that is what gets it done. */
export function validateItem(n: NewItem, today: string): ItemErrors {
  const e: ItemErrors = {}
  if (!n.item.trim()) e.item = 'Say what needs to be done.'
  else if (n.item.trim().length > MAX_ITEM) e.item = `Keep this to ${MAX_ITEM} characters or fewer.`
  if (!n.owner.trim()) e.owner = 'Say who owns it.'
  else if (n.owner.trim().length > MAX_OWNER) e.owner = `Keep the name to ${MAX_OWNER} characters or fewer.`
  if (!n.due.trim()) e.due = 'Choose a due date.'
  else if (!isRealIso(n.due.trim())) e.due = 'That is not a real date.'
  else if (n.due.trim() < today) e.due = 'The due date is already past. Choose today or later.'
  if (n.details.trim().length > MAX_DETAILS) e.details = `Keep this to ${MAX_DETAILS} characters or fewer.`
  return e
}

/** The values saved for a new action item. */
export function newItemValues(n: NewItem, today: string): Record<string, unknown> {
  const v: Record<string, unknown> = {
    [ACTION_FIELD.item]: n.item.trim(),
    [ACTION_FIELD.owner]: n.owner.trim(),
    [ACTION_FIELD.due]: isoToPlatformDate(n.due.trim()),
    [ACTION_FIELD.done]: false,
    [ACTION_FIELD.raised]: isoToPlatformDate(today),
    [ACTION_FIELD.about]: n.about.trim(),
  }
  if (n.details.trim()) v[ACTION_FIELD.details] = n.details.trim()
  return v
}

/** Marking an item done records the day; opening it again clears that day. */
export function doneValues(done: boolean, today: string): Record<string, unknown> {
  return { [ACTION_FIELD.done]: done, [ACTION_FIELD.doneOn]: done ? isoToPlatformDate(today) : '' }
}

function text(data: FormEntryDataItem[], name: string): string {
  const f = getField(data, name)
  return (typeof f?.value === 'string' ? f.value : f?.valueAsString ?? '').trim()
}

const dateOf = (data: FormEntryDataItem[], name: string): string => platformDateToIso(getField(data, name)?.valueAsString)

export function parseItem(row: { id: string; rowVersion: number; data: FormEntryDataItem[] }): ActionItem {
  const d = row.data
  return {
    id: row.id,
    version: row.rowVersion,
    item: text(d, 'Item'),
    owner: text(d, 'Owner'),
    due: dateOf(d, 'Due Date'),
    done: parseBooleanOrNull(getField(d, 'Done')?.value) === true,
    raised: dateOf(d, 'Date Raised'),
    doneOn: dateOf(d, 'Date Done'),
    about: text(d, 'Raised About'),
    details: text(d, 'Details'),
  }
}

// ------------------------------------------------------------------ the day's notes

export interface HuddleNotes {
  ledBy: string
  attendees: string
  staffInput: string
  notes: string
}

export const BLANK_NOTES: HuddleNotes = { ledBy: '', attendees: '', staffInput: '', notes: '' }

export interface HuddleLog extends HuddleNotes {
  id: string
  version: number
  /** "2026-12-04" */
  date: string
  /** When it was finished, as the platform shows it ("12/04/2026 9:12AM"), or ''. */
  finishedAt: string
  /** The day's numbers as saved when the huddle was finished (JSON text; see huddleRecord.ts), or ''. */
  snapshot: string
}

export type NotesErrors = Partial<Record<keyof HuddleNotes, string>>

export function validateNotes(n: HuddleNotes): NotesErrors {
  const e: NotesErrors = {}
  if (n.ledBy.trim().length > MAX_OWNER) e.ledBy = `Keep the name to ${MAX_OWNER} characters or fewer.`
  if (n.attendees.trim().length > MAX_DETAILS) e.attendees = `Keep this to ${MAX_DETAILS} characters or fewer.`
  if (n.staffInput.trim().length > MAX_NOTES) e.staffInput = `Keep this to ${MAX_NOTES} characters or fewer.`
  if (n.notes.trim().length > MAX_NOTES) e.notes = `Keep this to ${MAX_NOTES} characters or fewer.`
  return e
}

/** The values saved for a day's notes. A blank box clears the field. `finishedAt` is set only when the huddle is finished. */
export function notesValues(dateIso: string, n: HuddleNotes, finishedAt?: Date, snapshot?: string): Record<string, unknown> {
  const v: Record<string, unknown> = {
    [LOG_FIELD.date]: isoToPlatformDate(dateIso),
    [LOG_FIELD.ledBy]: n.ledBy.trim(),
    [LOG_FIELD.attendees]: n.attendees.trim(),
    [LOG_FIELD.staffInput]: n.staffInput.trim(),
    [LOG_FIELD.notes]: n.notes.trim(),
  }
  if (finishedAt) v[LOG_FIELD.finishedAt] = platformDateTime(finishedAt)
  if (finishedAt && snapshot) v[LOG_FIELD.snapshot] = snapshot
  return v
}

export function parseLog(row: { id: string; rowVersion: number; data: FormEntryDataItem[] }): HuddleLog {
  const d = row.data
  return {
    id: row.id,
    version: row.rowVersion,
    date: dateOf(d, 'Huddle Date'),
    ledBy: text(d, 'Led By'),
    attendees: text(d, 'Attendees'),
    staffInput: text(d, 'Staff Input'),
    notes: text(d, 'Notes'),
    finishedAt: getField(d, 'Finished At')?.valueAsString?.trim() ?? '',
    snapshot: text(d, 'Huddle snapshot'),
  }
}

/** The log for one day. If there are several (two people saved at once), the one with the most written wins. */
export function logForDay(logs: HuddleLog[], day: string): HuddleLog | undefined {
  const size = (l: HuddleLog) => l.ledBy.length + l.attendees.length + l.staffInput.length + l.notes.length
  return logs.filter((l) => l.date === day).sort((a, b) => size(b) - size(a))[0]
}

/** Past huddles, newest first (today left out). */
export const recentLogs = (logs: HuddleLog[], today: string, limit = 7): HuddleLog[] => logs.filter((l) => l.date && l.date < today).sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit)

// ------------------------------------------------------------------ yesterday's medication pass

/** What the huddle needs of one scheduled dose. */
export interface DoseFact {
  resident: string
  room: string | null
  medication: string
  sched: string | null
  prn: boolean
  status: 'given' | 'refused' | 'held' | 'exception' | 'not_charted'
}

export interface MedPassProblem {
  resident: string
  room: string | null
  medication: string
  sched: string | null
  what: 'Refused' | 'On hold' | 'Exception' | 'Not charted'
}

export interface MedPassSummary {
  /** Scheduled (not when-needed) doses. */
  doses: number
  given: number
  problems: MedPassProblem[]
}

const WHAT: Record<string, MedPassProblem['what']> = { refused: 'Refused', held: 'On hold', exception: 'Exception', not_charted: 'Not charted' }
const WHAT_RANK: Record<MedPassProblem['what'], number> = { 'Not charted': 0, Refused: 1, Exception: 2, 'On hold': 3 }

/** Scheduled doses only: a when-needed medication that was never needed is not a problem. Worst first, then by resident. */
export function medPassSummary(doses: DoseFact[]): MedPassSummary {
  const scheduled = doses.filter((d) => !d.prn)
  const problems: MedPassProblem[] = scheduled
    .filter((d) => d.status !== 'given')
    .map((d) => ({ resident: d.resident, room: d.room, medication: d.medication, sched: d.sched, what: WHAT[d.status] }))
    .sort((a, b) => WHAT_RANK[a.what] - WHAT_RANK[b.what] || a.resident.localeCompare(b.resident) || a.medication.localeCompare(b.medication))
  return { doses: scheduled.length, given: scheduled.filter((d) => d.status === 'given').length, problems }
}

export interface ProblemGroup {
  resident: string
  room: string | null
  what: MedPassProblem['what']
  count: number
  /** Each medication once, in the order met. */
  medications: string[]
}

/** One line per resident and kind of problem ("8 doses not charted"), so a long list stays quick to read aloud. Keeps the order of the problems. */
export function groupProblems(problems: MedPassProblem[]): ProblemGroup[] {
  const groups = new Map<string, ProblemGroup>()
  for (const p of problems) {
    const key = `${p.resident}|${p.room ?? ''}|${p.what}`
    const g = groups.get(key) ?? { resident: p.resident, room: p.room, what: p.what, count: 0, medications: [] }
    g.count++
    if (!g.medications.includes(p.medication)) g.medications.push(p.medication)
    groups.set(key, g)
  }
  return [...groups.values()]
}

// ------------------------------------------------------------------ the reports

export interface ReportRowLike {
  cells: Array<string | number | null>
  /** Where the first cell links to. */
  href?: string
  tone?: 'high' | 'warn' | 'ok' | 'info'
}

export interface TableLike {
  columns: Array<{ key: string; label: string; align?: 'left' | 'right'; format?: 'text' | 'number' | 'money' | 'percent' | 'hours' }>
  rows: ReportRowLike[]
  summaries: Array<{ label: string; value: string; sub?: string; tone?: 'high' | 'warn' | 'ok' | 'info' }>
  notes: string[]
}

const prettyDay = (iso: string): string => (iso ? shortDay(iso) : '—')

/** Action items by status, with how long each has been open. */
export function buildActionItemReport(items: ActionItem[], today: string, f: { status: string; owner: string }): TableLike {
  const owners = new Set(items.map((a) => a.owner).filter(Boolean))
  const wanted = items.filter((a) => {
    const s = itemStatus(a, today)
    if (f.status === 'open' && s === 'done') return false
    if (f.status === 'overdue' && s !== 'overdue') return false
    if (f.status === 'done' && s !== 'done') return false
    return !f.owner || f.owner === 'all' || a.owner === f.owner
  })
  const rows: ReportRowLike[] = sortItems(wanted, today).map((a) => {
    const s = itemStatus(a, today)
    const days = a.raised ? (a.done && a.doneOn ? daysBetween(a.raised, a.doneOn) : daysBetween(a.raised, today)) : null
    return { cells: [a.item, a.owner, prettyDay(a.due), STATUS_TEXT[s], prettyDay(a.raised), prettyDay(a.doneOn), days, a.about || '—'], tone: s === 'overdue' ? 'high' : s === 'today' ? 'warn' : s === 'done' ? 'ok' : undefined }
  })
  const counts = countItems(items, today)
  const closed = items.filter((a) => a.done && a.raised && a.doneOn)
  const avg = closed.length ? Math.round((closed.reduce((s, a) => s + Math.max(0, daysBetween(a.raised, a.doneOn)), 0) / closed.length) * 10) / 10 : null
  return {
    columns: [
      { key: 'item', label: 'Action item' },
      { key: 'owner', label: 'Owner' },
      { key: 'due', label: 'Due' },
      { key: 'status', label: 'Status' },
      { key: 'raised', label: 'Raised' },
      { key: 'doneOn', label: 'Done on' },
      { key: 'days', label: 'Days', align: 'right', format: 'number' },
      { key: 'about', label: 'Raised about' },
    ],
    rows,
    summaries: [
      { label: 'Open', value: String(counts.open), sub: counts.dueToday ? `${counts.dueToday} due today` : undefined },
      { label: 'Overdue', value: String(counts.overdue), tone: counts.overdue > 0 ? 'high' : 'ok' },
      { label: 'Closed in the last 7 days', value: String(counts.closedThisWeek), tone: 'ok' },
      { label: 'Average days to close', value: avg === null ? '—' : String(avg), sub: closed.length ? `${closed.length} closed ${closed.length === 1 ? 'item' : 'items'}` : undefined },
      { label: 'Owners', value: String(owners.size) },
    ],
    notes: ['Days is how long the item took to close, or how long it has been open so far.', 'Mark items done on the Morning Huddle page; they stay here as a record.'],
  }
}

/** One row per huddle held, newest first, with how many items it raised. */
export function buildHuddleLogReport(logs: HuddleLog[], items: ActionItem[], f: { from: string; to: string }): TableLike {
  const raisedOn = new Map<string, number>()
  for (const a of items) if (a.raised) raisedOn.set(a.raised, (raisedOn.get(a.raised) ?? 0) + 1)
  const wanted = logs.filter((l) => l.date && (!f.from || l.date >= f.from) && (!f.to || l.date <= f.to)).sort((a, b) => b.date.localeCompare(a.date))
  const brief = (s: string) => (s.length > 140 ? `${s.slice(0, 137)}…` : s || '—')
  const rows: ReportRowLike[] = wanted.map((l) => ({ href: `/huddle/day/${l.date}`, cells: [prettyDay(l.date), l.ledBy || '—', brief(l.attendees), raisedOn.get(l.date) ?? 0, l.finishedAt ? 'Finished' : 'Not finished', brief(l.notes)], tone: l.finishedAt ? undefined : 'warn' }))
  const finished = wanted.filter((l) => l.finishedAt).length
  return {
    columns: [
      { key: 'date', label: 'Huddle' },
      { key: 'ledBy', label: 'Led by' },
      { key: 'attendees', label: 'Who attended' },
      { key: 'raised', label: 'Items raised', align: 'right', format: 'number' },
      { key: 'finished', label: 'Status' },
      { key: 'notes', label: 'Notes' },
    ],
    rows,
    summaries: [
      { label: 'Huddles on record', value: String(wanted.length) },
      { label: 'Finished', value: String(finished), tone: 'ok' },
      { label: 'Action items raised', value: String(wanted.reduce((s, l) => s + (raisedOn.get(l.date) ?? 0), 0)) },
    ],
    notes: ['Click a date to open that whole huddle: who attended, the numbers saved that morning, staff input, action items and notes.', 'A huddle counts as finished when someone presses Finish huddle on the Morning Huddle page.'],
  }
}

// ------------------------------------------------------------------ loading and saving

interface Row {
  formEntry: { id: string; rowVersion: number; data: FormEntryDataItem[] }
}

const QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { id rowVersion data(fields: $fields) { name value valueAsString } } }
    }
  }
`

export async function fetchActionItems(): Promise<ActionItem[]> {
  const rows = await fetchAllPages<Row>(QUERY, { formId: ACTION_FORM, unitId: DEMO_UNIT_ID, fields: Object.values(ACTION_FIELD) })
  return rows.map((r) => parseItem(r.formEntry)).filter((a) => a.item)
}

export async function fetchHuddleLogs(): Promise<HuddleLog[]> {
  const rows = await fetchAllPages<Row>(QUERY, { formId: LOG_FORM, unitId: DEMO_UNIT_ID, fields: Object.values(LOG_FIELD) })
  return rows.map((r) => parseLog(r.formEntry)).filter((l) => l.date)
}

/** Adds an action item and returns it as it is now saved. */
export async function addActionItem(n: NewItem, today: string): Promise<ActionItem> {
  const saved = await createRow(ACTION_FORM, newItemValues(n, today))
  return { id: saved.id, version: saved.rowVersion, item: n.item.trim(), owner: n.owner.trim(), due: n.due.trim(), done: false, raised: today, doneOn: '', about: n.about.trim(), details: n.details.trim() }
}

/** Marks an item done (or open again). Refused by the platform when someone else changed it meanwhile. */
export async function setItemDone(a: ActionItem, done: boolean, today: string): Promise<ActionItem> {
  const saved = await updateRow(a.id, doneValues(done, today), a.version)
  return { ...a, version: saved.rowVersion, done, doneOn: done ? today : '' }
}

/** Saves the day's notes: changes the day's entry, or creates it the first time. */
export async function saveHuddleNotes(existing: HuddleLog | undefined, day: string, n: HuddleNotes, finishedAt?: Date, snapshot?: string): Promise<HuddleLog> {
  if (existing?.finishedAt) throw new Error('This huddle is finished and locked. It cannot be changed.')
  const values = notesValues(day, n, finishedAt, snapshot)
  const clean = { ledBy: n.ledBy.trim(), attendees: n.attendees.trim(), staffInput: n.staffInput.trim(), notes: n.notes.trim() }
  if (existing) {
    const saved = await updateRow(existing.id, values, existing.version)
    return { ...existing, ...clean, version: saved.rowVersion, finishedAt: finishedAt ? platformDateTime(finishedAt) : existing.finishedAt, snapshot: finishedAt && snapshot ? snapshot : existing.snapshot }
  }
  const saved = await createRow(LOG_FORM, values)
  return { id: saved.id, version: saved.rowVersion, date: day, ...clean, finishedAt: finishedAt ? platformDateTime(finishedAt) : '', snapshot: finishedAt && snapshot ? snapshot : '' }
}
