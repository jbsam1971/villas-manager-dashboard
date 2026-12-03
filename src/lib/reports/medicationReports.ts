// Medication Reports: Medication Exceptions, MAR Completion, PRN Administration, Controlled Substances, Medication List.
//
// Modelled on what assisted-living eMAR systems offer for surveys and daily oversight (refusals and missed doses, documentation
// completion, PRN use with follow-up, controlled-substance accounting, medication profiles). Built from the doses on the MAR for
// the days you choose. Each report has a pure builder (tested in tests/reports.test.ts) and a definition that reads the live data.

import { dateText } from './format.ts'
import { fetchMarEntries } from './marReportData.ts'
import type { MarEntry } from './marReportData.ts'
import { daysBetween, parseDay, topCounts } from './reportLogic.ts'
import type { FilterDef, GroupDef, ReportResult, ReportRow } from './types.ts'

const iso = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const todayIso = (): string => iso(new Date())
const daysAgoIso = (n: number): string => {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return iso(d)
}

/** The scheduled time as minutes (for ordering within a day): "8:00 AM" -> 480. Unknown times sort last. */
function minutesOf(t: string | null): number {
  const m = /(\d{1,2}):?(\d{2})?\s*(AM|PM|a|p)?/i.exec(t ?? '')
  if (!m) return 9999
  let h = Number(m[1])
  const min = Number(m[2] ?? 0)
  const pm = /p/i.test(m[3] ?? '')
  if (pm && h < 12) h += 12
  if (!pm && /a/i.test(m[3] ?? '') && h === 12) h = 0
  return h * 60 + min
}

const matches = (e: MarEntry, text: string): boolean => {
  const q = text.trim().toLowerCase()
  return !q || `${e.resident} ${e.medication} ${e.room ?? ''}`.toLowerCase().includes(q)
}

// ---------------------------------------------------------------- Medication Exceptions

export function buildExceptionsReport(entries: MarEntry[], f: { type: string; text: string }): ReportResult {
  const list = entries.filter((e) => e.status === 'refused' || e.status === 'held' || e.status === 'exception').filter((e) => (f.type ? e.status === f.type : true)).filter((e) => matches(e, f.text))
  const rows: Array<ReportRow & { day: string }> = list.map((e) => ({
    cells: [dateText(e.day), e.resident, e.room ?? '—', e.medication, e.dose, e.sched ?? '—', e.exception ?? '—', e.administeredAt ?? '—', e.notes ?? ''],
    tone: e.status === 'refused' ? 'high' : 'warn',
    day: e.day,
  }))
  rows.sort((a, b) => b.day.localeCompare(a.day) || String(a.cells[1]).localeCompare(String(b.cells[1])))
  const residents = new Set(list.map((e) => e.recordId))
  const top = topCounts(list.map((e) => e.medication), 1)[0]
  const noNote = list.filter((e) => !e.notes).length
  return {
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'resident', label: 'Resident' },
      { key: 'room', label: 'Room' },
      { key: 'medication', label: 'Medication' },
      { key: 'dose', label: 'Dose' },
      { key: 'sched', label: 'Scheduled' },
      { key: 'exception', label: 'Exception' },
      { key: 'charted', label: 'Charted at' },
      { key: 'notes', label: 'Notes' },
    ],
    rows: rows.map(({ cells, tone }) => ({ cells, tone })),
    summaries: [
      { label: 'Exceptions', value: String(list.length), tone: list.length > 0 ? 'warn' : 'ok' },
      { label: 'Refused', value: String(list.filter((e) => e.status === 'refused').length), tone: list.some((e) => e.status === 'refused') ? 'high' : 'ok' },
      { label: 'Held', value: String(list.filter((e) => e.status === 'held').length) },
      { label: 'Residents affected', value: String(residents.size) },
      { label: 'Without a note', value: String(noNote), sub: 'surveyors look for follow-up', tone: noNote > 0 ? 'warn' : 'ok' },
      ...(top ? [{ label: 'Most often', value: top[0], sub: `${top[1]} times` }] : []),
    ],
    notes: ['Doses that were refused, held or otherwise not given as scheduled, with the reason and any note. Refusals are red. No rows means no exceptions were charted in these days.'],
  }
}

// ---------------------------------------------------------------- MAR Completion

export function buildCompletionReport(entries: MarEntry[], f: { groupBy: string; text: string }, today: string): ReportResult {
  const groups = new Map<string, { label: string; sort: string; scheduled: number; given: number; exceptions: number; notCharted: number; due: number }>()
  for (const e of entries) {
    if (!matches(e, f.text)) continue
    const key = f.groupBy === 'resident' ? e.recordId : f.groupBy === 'medication' ? e.medication : e.day
    const label = f.groupBy === 'resident' ? e.resident : f.groupBy === 'medication' ? e.medication : dateText(e.day)
    const g = groups.get(key) ?? { label, sort: f.groupBy === 'day' ? e.day : label, scheduled: 0, given: 0, exceptions: 0, notCharted: 0, due: 0 }
    g.scheduled++
    if (e.status === 'given') g.given++
    else if (e.status === 'not_charted') {
      if (e.day < today) g.notCharted++
      else g.due++
    } else g.exceptions++
    groups.set(key, g)
  }
  const rows = [...groups.values()]
    .sort((a, b) => (f.groupBy === 'day' ? b.sort.localeCompare(a.sort) : a.sort.localeCompare(b.sort)))
    .map((g) => {
      const charted = g.given + g.exceptions
      const due = g.scheduled - g.due
      return { cells: [g.label, g.scheduled, g.given, g.exceptions, g.notCharted, g.due, due > 0 ? (charted / due) * 100 : null], tone: g.notCharted > 0 ? ('high' as const) : undefined }
    })
  const total = rows.reduce((t, r) => ({ s: t.s + Number(r.cells[1]), g: t.g + Number(r.cells[2]), x: t.x + Number(r.cells[3]), n: t.n + Number(r.cells[4]), d: t.d + Number(r.cells[5]) }), { s: 0, g: 0, x: 0, n: 0, d: 0 })
  const dueDoses = total.s - total.d
  const pct = dueDoses > 0 ? ((total.g + total.x) / dueDoses) * 100 : null
  return {
    columns: [
      { key: 'group', label: f.groupBy === 'resident' ? 'Resident' : f.groupBy === 'medication' ? 'Medication' : 'Day' },
      { key: 'scheduled', label: 'Scheduled', align: 'right', format: 'number' },
      { key: 'given', label: 'Given', align: 'right', format: 'number' },
      { key: 'exceptions', label: 'Exceptions', align: 'right', format: 'number' },
      { key: 'missed', label: 'Not charted', align: 'right', format: 'number' },
      { key: 'due', label: 'Still due today', align: 'right', format: 'number' },
      { key: 'pct', label: 'Charted', align: 'right', format: 'percent' },
    ],
    rows,
    totals: ['Total', total.s, total.g, total.x, total.n, total.d, pct],
    summaries: [
      { label: 'Charted', value: pct === null ? '—' : `${Math.round(pct * 10) / 10}%`, sub: `${total.g + total.x} of ${dueDoses} doses that were due`, tone: pct === null ? undefined : pct >= 98 ? 'ok' : pct >= 90 ? 'warn' : 'high' },
      { label: 'Not charted', value: String(total.n), sub: 'past doses with no record', tone: total.n > 0 ? 'high' : 'ok' },
      { label: 'Exceptions', value: String(total.x) },
      { label: 'Still due today', value: String(total.d), tone: 'info' },
    ],
    notes: ['A dose scheduled on an earlier day that has no charting is "not charted": the gap a surveyor would ask about. Doses scheduled for today that have not been given yet are "still due", not missed. Pick "Group by" to see it by day, resident or medication.'],
  }
}

// ---------------------------------------------------------------- PRN Administration

export function buildPrnReport(entries: MarEntry[], f: { text: string; show?: string }): ReportResult {
  const onMar = entries.filter((e) => e.prn).filter((e) => matches(e, f.text))
  const list = f.show === 'all' ? onMar : onMar.filter((e) => e.status !== 'not_charted')
  const given = list.filter((e) => e.status === 'given')
  const followUp = (sig: string): string => /follow up after (\d+)\s*(minute|hour)/i.exec(sig)?.slice(1, 3).join(' ') ?? ''
  const rows: Array<ReportRow & { day: string }> = list.map((e) => ({
    cells: [dateText(e.day), e.resident, e.room ?? '—', e.medication, e.dose, e.status === 'given' ? e.administeredAt ?? 'Given' : e.status === 'not_charted' ? 'Not given' : e.exception ?? 'Exception', e.quantity ?? '—', followUp(e.sig) ? `after ${followUp(e.sig)}s` : '—', e.notes ?? ''],
    tone: e.status === 'given' && !e.notes ? 'warn' : undefined,
    day: e.day,
  }))
  rows.sort((a, b) => b.day.localeCompare(a.day) || String(a.cells[1]).localeCompare(String(b.cells[1])))
  const top = topCounts(given.map((e) => `${e.resident}: ${e.medication}`), 1)[0]
  return {
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'resident', label: 'Resident' },
      { key: 'room', label: 'Room' },
      { key: 'medication', label: 'Medication' },
      { key: 'dose', label: 'Dose' },
      { key: 'given', label: 'Given at' },
      { key: 'qty', label: 'Quantity', align: 'right' },
      { key: 'followup', label: 'Follow up' },
      { key: 'notes', label: 'Notes' },
    ],
    rows: rows.map(({ cells, tone }) => ({ cells, tone })),
    summaries: [
      { label: f.show === 'all' ? 'PRN lines on the MAR' : 'PRN doses charted', value: String(list.length), sub: f.show === 'all' ? undefined : `${onMar.length - list.length} more are on the MAR but were not used` },
      { label: 'Given', value: String(given.length) },
      { label: 'Given without a note', value: String(given.filter((e) => !e.notes).length), sub: 'amber rows: no effectiveness note', tone: given.some((e) => !e.notes) ? 'warn' : 'ok' },
      ...(top ? [{ label: 'Most frequent', value: top[0], sub: `${top[1]} doses` }] : []),
    ],
    notes: ['"When needed" medications (the directions say PRN or "as needed"). The MAR has no separate PRN flag, so this is found from the directions. A PRN dose given with no note has no recorded effectiveness or follow-up.'],
  }
}

// ---------------------------------------------------------------- Controlled Substances

export function buildControlledReport(entries: MarEntry[], f: { view: string; text: string }): ReportResult {
  const list = entries.filter((e) => e.controlled).filter((e) => matches(e, f.text))
  if (f.view === 'doses') {
    const rows: Array<ReportRow & { day: string }> = list.map((e) => ({
      cells: [dateText(e.day), e.resident, e.room ?? '—', e.medication, e.controlled, e.dose, e.sched ?? '—', e.status === 'given' ? e.administeredAt ?? 'Given' : e.status === 'not_charted' ? 'Not charted' : e.exception ?? 'Exception', e.quantity ?? '—'],
      tone: e.status === 'not_charted' ? 'high' : e.status === 'given' ? undefined : 'warn',
      day: e.day,
    }))
    rows.sort((a, b) => b.day.localeCompare(a.day) || String(a.cells[1]).localeCompare(String(b.cells[1])))
    return {
      columns: [
        { key: 'date', label: 'Date' },
        { key: 'resident', label: 'Resident' },
        { key: 'room', label: 'Room' },
        { key: 'medication', label: 'Medication' },
        { key: 'schedule', label: 'Schedule' },
        { key: 'dose', label: 'Dose' },
        { key: 'sched', label: 'Scheduled' },
        { key: 'status', label: 'Given at / status' },
        { key: 'qty', label: 'Quantity', align: 'right' },
      ],
      rows: rows.map(({ cells, tone }) => ({ cells, tone })),
      summaries: controlledSummaries(list),
      notes: controlledNotes,
    }
  }
  const groups = new Map<string, { medication: string; schedule: string; resident: string; scheduled: number; given: number; qty: number; other: number }>()
  for (const e of list) {
    const key = `${e.recordId}|${e.medication}`
    const g = groups.get(key) ?? { medication: e.medication, schedule: e.controlled ?? '', resident: e.resident, scheduled: 0, given: 0, qty: 0, other: 0 }
    g.scheduled++
    if (e.status === 'given') {
      g.given++
      g.qty += Number(e.quantity) || 0
    } else if (e.status !== 'not_charted') g.other++
    groups.set(key, g)
  }
  const rows = [...groups.values()].sort((a, b) => a.schedule.localeCompare(b.schedule) || a.resident.localeCompare(b.resident)).map((g) => ({ cells: [g.resident, g.medication, g.schedule, g.scheduled, g.given, g.qty, g.other, g.scheduled - g.given - g.other], tone: g.scheduled - g.given - g.other > 0 ? ('warn' as const) : undefined }))
  const sum = (i: number) => rows.reduce((s, r) => s + Number(r.cells[i]), 0)
  return {
    columns: [
      { key: 'resident', label: 'Resident' },
      { key: 'medication', label: 'Medication' },
      { key: 'schedule', label: 'Schedule' },
      { key: 'scheduled', label: 'Doses scheduled', align: 'right', format: 'number' },
      { key: 'given', label: 'Given', align: 'right', format: 'number' },
      { key: 'qty', label: 'Quantity given', align: 'right', format: 'number' },
      { key: 'other', label: 'Refused / held', align: 'right', format: 'number' },
      { key: 'open', label: 'Not charted', align: 'right', format: 'number' },
    ],
    rows,
    totals: ['Total', null, null, sum(3), sum(4), sum(5), sum(6), sum(7)],
    summaries: controlledSummaries(list),
    notes: controlledNotes,
  }
}

const controlledNotes = ['Medications whose name carries a controlled-substance schedule (for example "(C2)"). Use this with the physical count: the quantity given here is what the MAR says left the supply. Reconciling it against the count book is how surveyors check these.']

function controlledSummaries(list: MarEntry[]) {
  return [
    { label: 'Controlled doses', value: String(list.length) },
    { label: 'Given', value: String(list.filter((e) => e.status === 'given').length) },
    { label: 'Medications', value: String(new Set(list.map((e) => e.medication)).size) },
    { label: 'Not charted', value: String(list.filter((e) => e.status === 'not_charted').length), tone: list.some((e) => e.status === 'not_charted') ? ('warn' as const) : ('ok' as const) },
  ]
}

// ---------------------------------------------------------------- Medication List

export function buildMedListReport(entries: MarEntry[], f: { text: string }): ReportResult {
  const groups = new Map<string, { e: MarEntry; times: Set<string> }>()
  for (const e of entries) {
    if (!matches(e, f.text)) continue
    const key = `${e.recordId}|${e.medication}|${e.dose}|${e.sig}`
    const g = groups.get(key) ?? { e, times: new Set<string>() }
    if (e.sched) g.times.add(e.sched)
    groups.set(key, g)
  }
  const rows = [...groups.values()]
    .map(({ e, times }) => ({ cells: [e.resident, e.room ?? '—', e.medication, e.dose, e.route ?? '—', e.sig, [...times].sort((a, b) => minutesOf(a) - minutesOf(b)).join(', ') || '—', e.controlled ? `Controlled ${e.controlled}` : e.prn ? 'When needed' : 'Scheduled'], tone: e.controlled ? ('warn' as const) : undefined }))
    .sort((a, b) => String(a.cells[0]).localeCompare(String(b.cells[0])) || String(a.cells[2]).localeCompare(String(b.cells[2])))
  const residents = new Set(entries.filter((e) => matches(e, f.text)).map((e) => e.recordId))
  return {
    columns: [
      { key: 'resident', label: 'Resident' },
      { key: 'room', label: 'Room' },
      { key: 'medication', label: 'Medication' },
      { key: 'dose', label: 'Dose' },
      { key: 'route', label: 'Route' },
      { key: 'directions', label: 'Directions' },
      { key: 'times', label: 'Times' },
      { key: 'type', label: 'Type' },
    ],
    rows,
    summaries: [
      { label: 'Residents', value: String(residents.size) },
      { label: 'Medications', value: String(rows.length) },
      { label: 'Controlled', value: String(rows.filter((r) => r.tone === 'warn').length), tone: 'warn' },
      { label: 'When needed', value: String(rows.filter((r) => r.cells[7] === 'When needed').length) },
    ],
    notes: ['Each resident’s medications as scheduled on the day you choose (today by default): a quick medication profile for nurses, pharmacy or a care conference. Controlled substances are amber.'],
  }
}

// ---------------------------------------------------------------- definitions

const rangeFilters = (days: number): FilterDef[] => [
  { id: 'from', label: 'From', kind: 'date', defaultValue: () => daysAgoIso(days) },
  { id: 'to', label: 'To', kind: 'date', defaultValue: () => todayIso() },
]

const textFilter = (label = 'Resident or medication contains'): FilterDef => ({ id: 'text', label, kind: 'text', placeholder: 'optional' })

const MAX_DAYS = 31

/** The days to read, checked: both dates, in order, and not more than a month. */
export function checkRange(from: string, to: string): { from: string; to: string } {
  const a = parseDay(from)
  const b = parseDay(to)
  if (!a || !b) throw new Error('Choose a From and a To date.')
  if (daysBetween(a, b) < 0) throw new Error('The To date is before the From date.')
  if (daysBetween(a, b) + 1 > MAX_DAYS) throw new Error(`Choose a range of up to ${MAX_DAYS} days.`)
  return { from, to }
}

export const MEDICATION_REPORTS: GroupDef = {
  id: 'medication',
  title: 'Medication Reports',
  blurb: 'Refusals and missed doses, charting completion, PRN use, controlled substances and each resident’s medication list.',
  reports: [
    {
      id: 'exceptions',
      group: 'medication',
      title: 'Medication Exceptions',
      blurb: 'Refused, held and otherwise not-given doses with the reason and note.',
      filters: [...rangeFilters(7), { id: 'type', label: 'Type', kind: 'select', options: [{ value: '', label: 'All exceptions' }, { value: 'refused', label: 'Refused' }, { value: 'held', label: 'Held' }, { value: 'exception', label: 'Other' }], defaultValue: () => '' }, textFilter()],
      run: async (v) => {
        const r = checkRange(v.from ?? '', v.to ?? '')
        return buildExceptionsReport(await fetchMarEntries(r.from, r.to), { type: v.type ?? '', text: v.text ?? '' })
      },
    },
    {
      id: 'completion',
      group: 'medication',
      title: 'MAR Completion',
      blurb: 'How many scheduled doses were charted, and which past doses have no record.',
      filters: [...rangeFilters(7), { id: 'groupBy', label: 'Group by', kind: 'select', options: [{ value: 'day', label: 'Day' }, { value: 'resident', label: 'Resident' }, { value: 'medication', label: 'Medication' }], defaultValue: () => 'day' }, textFilter()],
      run: async (v) => {
        const r = checkRange(v.from ?? '', v.to ?? '')
        return buildCompletionReport(await fetchMarEntries(r.from, r.to), { groupBy: v.groupBy || 'day', text: v.text ?? '' }, todayIso())
      },
    },
    {
      id: 'prn',
      group: 'medication',
      title: 'PRN Administration',
      blurb: 'When-needed medications given, how often, and whether a note was recorded.',
      filters: [...rangeFilters(7), { id: 'show', label: 'Show', kind: 'select', options: [{ value: 'used', label: 'PRN doses given' }, { value: 'all', label: 'Every PRN line on the MAR' }], defaultValue: () => 'used' }, textFilter()],
      run: async (v) => {
        const r = checkRange(v.from ?? '', v.to ?? '')
        return buildPrnReport(await fetchMarEntries(r.from, r.to), { text: v.text ?? '', show: v.show || 'used' })
      },
    },
    {
      id: 'controlled',
      group: 'medication',
      title: 'Controlled Substances',
      blurb: 'Controlled medications by schedule: doses given and quantity, to reconcile with the count book.',
      filters: [...rangeFilters(7), { id: 'view', label: 'View', kind: 'select', options: [{ value: 'summary', label: 'Summary by medication' }, { value: 'doses', label: 'Each dose' }], defaultValue: () => 'summary' }, textFilter()],
      run: async (v) => {
        const r = checkRange(v.from ?? '', v.to ?? '')
        return buildControlledReport(await fetchMarEntries(r.from, r.to), { view: v.view || 'summary', text: v.text ?? '' })
      },
    },
    {
      id: 'medication-list',
      group: 'medication',
      title: 'Medication List by Resident',
      blurb: 'Every resident’s medications and times for a day: a quick medication profile.',
      filters: [{ id: 'day', label: 'Day', kind: 'date', defaultValue: () => todayIso() }, textFilter()],
      run: async (v) => {
        const day = v.day || todayIso()
        return buildMedListReport(await fetchMarEntries(day, day), { text: v.text ?? '' })
      },
    },
  ],
}
