// Past Entries: the rules for looking back at what was entered on a form.
//
// Pure (no platform, no screen), tested in tests/entries.test.ts. The loading is in entryData.ts; the page is pages/PastEntries.tsx.

import { platformDateToIso, toIso } from '../roomRules.ts'

// ------------------------------------------------------------------ date ranges

export type RangeKey = 'today' | 'yesterday' | '7d' | '30d' | '90d' | 'month' | 'last-month' | 'year' | 'all' | 'custom'

export const RANGE_CHOICES: Array<{ key: Exclude<RangeKey, 'custom'>; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: '90d', label: 'Last 90 days' },
  { key: 'month', label: 'This month' },
  { key: 'last-month', label: 'Last month' },
  { key: 'year', label: 'This year' },
  { key: 'all', label: 'All dates' },
]

const parseIso = (iso: string): Date => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(iso: string, days: number): string {
  const d = parseIso(iso)
  d.setDate(d.getDate() + days)
  return toIso(d)
}

export function isRealIso(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return false
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3])
}

/** The first and last day a named range covers, counted from `today`. An empty end means "no limit". */
export function presetRange(key: Exclude<RangeKey, 'custom'>, today: string): { from: string; to: string } {
  const t = parseIso(today)
  switch (key) {
    case 'today':
      return { from: today, to: today }
    case 'yesterday': {
      const y = addDays(today, -1)
      return { from: y, to: y }
    }
    case '7d':
      return { from: addDays(today, -6), to: today }
    case '30d':
      return { from: addDays(today, -29), to: today }
    case '90d':
      return { from: addDays(today, -89), to: today }
    case 'month':
      return { from: toIso(new Date(t.getFullYear(), t.getMonth(), 1)), to: today }
    case 'last-month':
      return { from: toIso(new Date(t.getFullYear(), t.getMonth() - 1, 1)), to: toIso(new Date(t.getFullYear(), t.getMonth(), 0)) }
    case 'year':
      return { from: `${t.getFullYear()}-01-01`, to: today }
    case 'all':
      return { from: '', to: '' }
  }
}

/** Which named range, if any, these dates are (so the right button shows as chosen); otherwise 'custom'. */
export function rangeKeyFor(from: string, to: string, today: string): RangeKey {
  for (const c of RANGE_CHOICES) {
    const r = presetRange(c.key, today)
    if (r.from === from && r.to === to) return c.key
  }
  return 'custom'
}

const dayText = (iso: string, withYear: boolean): string =>
  parseIso(iso).toLocaleDateString('en-US', withYear ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' })

/** "Nov 5 – Dec 4, 2026", "All dates", "From Nov 5, 2026" or "Up to Dec 4, 2026". */
export function rangeLabel(from: string, to: string): string {
  if (!from && !to) return 'All dates'
  if (from && !to) return `From ${dayText(from, true)}`
  if (!from && to) return `Up to ${dayText(to, true)}`
  if (from === to) return dayText(from, true)
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return `${dayText(from, !sameYear)} – ${dayText(to, true)}`
}

/** The two checks on dates a person typed: real days, and the start not after the end. Returns a message or null. */
export function validateRange(from: string, to: string): string | null {
  if (from && !isRealIso(from)) return 'The “from” date is not a real date.'
  if (to && !isRealIso(to)) return 'The “to” date is not a real date.'
  if (from && to && from > to) return 'The “from” date is after the “to” date.'
  return null
}

/** "2026-12-04" -> "12/04/2026": the format the platform's date filters take. */
export const usDate = (iso: string): string => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`

/** The platform filter for a date range on one date field: the first day on, and up to (not including) the day after the last. */
export function dateFilter(fieldId: string, from: string, to: string): Array<{ fieldId: string; operation: string; value: string }> {
  const f: Array<{ fieldId: string; operation: string; value: string }> = []
  if (from) f.push({ fieldId, operation: '>=', value: usDate(from) })
  if (to) f.push({ fieldId, operation: '<', value: usDate(addDays(to, 1)) })
  return f
}

// ------------------------------------------------------------------ what a field holds

export type FieldKind = 'text' | 'memo' | 'date' | 'bool' | 'option' | 'relationship' | 'hidden'

/** How a field is shown, from the platform's name for its type ("RelateSingleSelectDropDownField"). */
export function kindOfType(typeName: string): FieldKind {
  const t = typeName.toLowerCase()
  if (/password|biometric|serializable|header|spacer|static|grouper/.test(t)) return 'hidden'
  if (/checkbox(?!es)|boolean|^relateradiobuttonfield$/.test(t)) return 'bool'
  if (/singleselect|multiselect|multioption|singleoption|optionlist/.test(t)) return 'option'
  if (/relationship/.test(t)) return 'relationship'
  if (/memo/.test(t)) return 'memo'
  if (/date/.test(t)) return 'date'
  return 'text'
}

/** Text with its tags taken out ("<b>Hi</b> &amp; bye" -> "Hi & bye"). Never rendered as markup anywhere. */
export function plainText(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .trim()
}

const LOOKS_LIKE_ID = /^\d+_*[A-Za-z]*_+\d+$|^\d+___\d+$/

interface RawItem {
  value: unknown
  valueAsString: string
}

/** What a field holds, in words a person can read: Yes/No for a box, the option's name for a list, link text for a relationship. */
export function valueText(kind: FieldKind, item: RawItem): string {
  const raw = item.valueAsString ?? ''
  switch (kind) {
    case 'hidden':
      return ''
    case 'bool':
      return item.value === true || raw === 'true' ? 'Yes' : item.value === false || raw === 'false' ? 'No' : ''
    case 'option': {
      const v = item.value
      const list = Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []
      const names = list.map((o) => (o && typeof o === 'object' && 'displayName' in o ? plainText(String((o as { displayName: unknown }).displayName ?? '')) : '')).filter(Boolean)
      if (names.length > 0) return names.join(', ')
      return LOOKS_LIKE_ID.test(raw.trim()) ? '' : plainText(raw)
    }
    case 'relationship': {
      const links = [...raw.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => plainText(m[1])).filter(Boolean)
      return links.length > 0 ? links.join(', ') : plainText(raw)
    }
    default:
      return raw.includes('<') ? plainText(raw) : raw.trim()
  }
}

// ------------------------------------------------------------------ one entry

export interface EntryField {
  label: string
  text: string
  kind: FieldKind
}

export interface Entry {
  id: string
  version: number
  /** The entry's own day ("2026-12-04"), taken from the form's date field, or from when it was recorded. '' when neither is known. */
  dateIso: string
  /** The first of the form's summary fields, joined: what the entry is about at a glance. */
  summary: string
  /** The record it belongs to (a resident, a staff member), or ''. */
  record: string
  createdBy: string
  createdAt: string
  modifiedBy: string
  modifiedAt: string
  fields: EntryField[]
}

/** A moment from the platform ("2026-11-30T13:22:48.749-08:00") as the local day ("2026-11-30"); '' when unreadable. */
export function dayOfMoment(moment: string | null | undefined): string {
  if (!moment) return ''
  const d = new Date(moment)
  return Number.isNaN(d.getTime()) ? '' : toIso(d)
}

/** A moment as "Dec 4, 2026 1:06 PM". */
export function momentText(moment: string | null | undefined): string {
  if (!moment) return ''
  const d = new Date(moment)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

/** The entry's day from the text of its date field ("12/04/2026" or "12/04/2026 9:00AM"), falling back to the day it was recorded. */
export function entryDay(dateFieldText: string, createdMoment: string | null | undefined): string {
  return platformDateToIso(dateFieldText) || dayOfMoment(createdMoment)
}

// ------------------------------------------------------------------ the list: search, sort, export

/** Every word typed must appear somewhere in the entry (its summary, record, who recorded it, or any field). Blank matches everything. */
export function matchesSearch(e: Entry, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = [e.summary, e.record, e.createdBy, e.modifiedBy, ...e.fields.map((f) => f.text)].join('\n').toLowerCase()
  return words.every((w) => hay.includes(w))
}

export type SortDir = 'newest' | 'oldest'

/** By day, then by when it was recorded; entries with no day go last either way. */
export function sortEntries(entries: Entry[], dir: SortDir): Entry[] {
  const sign = dir === 'newest' ? -1 : 1
  return [...entries].sort((a, b) => {
    if (!a.dateIso && !b.dateIso) return 0
    if (!a.dateIso) return 1
    if (!b.dateIso) return -1
    return sign * (a.dateIso.localeCompare(b.dateIso) || a.createdAt.localeCompare(b.createdAt))
  })
}

const csvEscape = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

/** The entries as a CSV file's text: the day, the record, who recorded it and when, then one column per field of the form. */
export function entriesCsv(entries: Entry[], fieldLabels: string[]): string {
  const head = ['Date', 'Record', 'Recorded by', 'Recorded at', ...fieldLabels]
  const lines = [head.map(csvEscape).join(',')]
  for (const e of entries) {
    const byLabel = new Map(e.fields.map((f) => [f.label, f.text]))
    lines.push([e.dateIso, e.record, e.createdBy, momentText(e.createdAt), ...fieldLabels.map((l) => byLabel.get(l) ?? '')].map(csvEscape).join(','))
  }
  return lines.join('\r\n')
}

/** "3 entries", "1 entry", "No entries". */
export const countText = (n: number): string => (n === 0 ? 'No entries' : `${n.toLocaleString('en-US')} ${n === 1 ? 'entry' : 'entries'}`)
