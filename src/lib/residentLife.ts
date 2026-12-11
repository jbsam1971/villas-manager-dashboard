// Phase 3 of the resident record: About me, Insurance and immunizations, Documents, one Timeline, and Recent changes.
// Pure rules only (tested in tests/residentLife.test.ts); reading the platform is in residentLifeFacts.ts.
//
// Same rule as the other phases: say what is recorded and say plainly when something is NOT. A blank is never "all clear".

import { daysBetween, parseDay } from './reports/reportLogic.ts'
import { REVIEW_SOON_DAYS, spanText } from './residentCare.ts'
import type { Tone } from './residentSummary.ts'

const longDate = (d: Date): string => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/** The platform stores the word "null" in some text fields; HTML tags and spaces are not content either. */
export function clean(s: string | null | undefined): string {
  const t = (s ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
  return t.toLowerCase() === 'null' ? '' : t
}

export interface Row {
  label: string
  value: string
}

const rows = (pairs: Array<[string, string]>): Row[] => pairs.filter(([, v]) => v !== '').map(([label, value]) => ({ label, value }))

// ---------- About me ----------

export interface BioFacts {
  profession: string
  military: boolean | null
  militaryDetail: string
  hobbies: string
  favoriteActivities: string
  family: string
  addressBefore: string
  favoriteMemory: string
  accomplishments: string
  limitations: string
  daysOfWorship: string
  wakeUp: string
  bedtime: string
  naps: boolean | null
  napTimes: string
  hairAppointments: string
  earlierPhotoUrl: string | null
}

export interface InfoFacts {
  religion: string
  hospital: string
  maritalStatus: string
  placeOfBirth: string
  languages: string
  ethnicity: string
}

/** Who this person is: the things a caregiver brings up in conversation. Only what is recorded. */
export function lifeStory(bio: BioFacts | null, info: InfoFacts | null): Row[] {
  return rows([
    ['Work', bio?.profession ?? ''],
    ['Military', bio?.military ? (bio.militaryDetail ? `Served: ${bio.militaryDetail}` : 'Served in the military') : ''],
    ['Born in', info?.placeOfBirth ?? ''],
    ['Family', bio?.family ?? ''],
    ['Lived before moving in', bio?.addressBefore ?? ''],
    ['Proud of', bio?.accomplishments ?? ''],
    ['Favorite memory', bio?.favoriteMemory ?? ''],
    ['Hobbies and interests', bio?.hobbies ?? ''],
    ['Favorite activities', bio?.favoriteActivities ?? ''],
    ['Limits on activities', bio?.limitations ?? ''],
  ])
}

/** The day as the resident likes it, plus faith and language: what makes care feel familiar. */
export function dailyRhythm(bio: BioFacts | null, info: InfoFacts | null): Row[] {
  const naps = bio?.naps === true ? (bio.napTimes ? `Yes, ${bio.napTimes}` : 'Yes') : bio?.naps === false ? 'No' : ''
  return rows([
    ['Usually wakes', bio?.wakeUp ?? ''],
    ['Usual bedtime', bio?.bedtime ?? ''],
    ['Naps', naps],
    ['Hair appointments', bio?.hairAppointments ?? ''],
    ['Religion', info?.religion ?? ''],
    ['Days of worship', bio?.daysOfWorship ?? ''],
    ['Languages', info?.languages ?? ''],
    ['Marital status', info?.maritalStatus ?? ''],
    ['Preferred hospital', info?.hospital ?? ''],
  ])
}

export interface InterestRow {
  item: string
  importance: string
  rank: number
  frequency: string
  needsHelp: boolean
  help: string
  withOthers: boolean
  comments: string
}

export interface InterestSlot {
  item: string
  importance: string
  frequency: string
  needsHelp: boolean | null
  help: string
  withOthers: boolean | null
  comments: string
  inactive: boolean | null
}

/** Activities the resident enjoys, most important first. Ones marked inactive are dropped. */
export function interestsFrom(items: InterestSlot[]): InterestRow[] {
  return items
    .filter((i) => clean(i.item) !== '' && i.inactive !== true)
    .map((i) => {
      const rank = Number(/^\s*(\d)/.exec(i.importance)?.[1] ?? 0)
      return {
        item: clean(i.item),
        importance: clean(i.importance).replace(/^\d\s*/, ''),
        rank,
        frequency: clean(i.frequency),
        needsHelp: i.needsHelp === true,
        help: clean(i.help),
        withOthers: i.withOthers === true,
        comments: clean(i.comments),
      }
    })
    .sort((a, b) => b.rank - a.rank || a.item.localeCompare(b.item))
}

export interface FoodFacts {
  date: string | null
  diet: string
  requests: string[]
  allergies: string[]
  portion: string
  likes: Row[]
}

/** What the resident likes to eat and cannot have, from the Food and Beverage Preference List. Null when none is on file. */
export function foodFrom(f: FoodFacts | null): FoodFacts | null {
  if (!f) return null
  return { ...f, requests: f.requests.map(clean).filter(Boolean), allergies: f.allergies.map(clean).filter(Boolean), likes: f.likes.filter((l) => clean(l.value) !== '') }
}

// ---------- Insurance and immunizations ----------

export interface InsuranceSlot {
  kind: 'Primary' | 'Secondary' | 'Prescription'
  company: string
  policy: string
  group: string
  effective: string | null
  cardUrl: string | null
}

export interface InsuranceFacts {
  slots: InsuranceSlot[]
  medicare: string
  medicaid: string
  hasMedicaid: boolean | null
  medCardUrl: string | null
  rep: string
  repPhone: string
}

export interface CoverageSummary {
  plans: Array<InsuranceSlot & { effectiveText: string; gaps: string[] }>
  medicare: string
  medicaid: string
  rep: string
  /** Plain notes about what is missing. */
  gaps: string[]
}

/** Coverage in the order a billing call needs it. A plan with a company but no policy number says so. */
export function coverageFrom(i: InsuranceFacts | null): CoverageSummary {
  const gaps: string[] = []
  const plans = (i?.slots ?? [])
    .filter((s) => clean(s.company) !== '' || clean(s.policy) !== '')
    .map((s) => {
      const d = parseDay(s.effective)
      return {
        ...s,
        company: clean(s.company),
        policy: clean(s.policy),
        group: clean(s.group),
        effectiveText: d ? longDate(d) : '',
        gaps: [clean(s.company) === '' ? 'Company not recorded' : '', clean(s.policy) === '' ? 'Policy number not recorded' : ''].filter(Boolean),
      }
    })
  if (plans.length === 0) gaps.push('No insurance company is recorded')
  if (!plans.some((p) => p.kind === 'Primary')) {
    if (plans.length > 0) gaps.push('No primary insurance is recorded')
  }
  const medicaid = clean(i?.medicaid)
  if (i?.hasMedicaid === true && medicaid === '') gaps.push('Resident is marked as having Medicaid but no Medicaid number is recorded')
  return {
    plans,
    medicare: clean(i?.medicare),
    medicaid,
    rep: [clean(i?.rep), clean(i?.repPhone)].filter(Boolean).join(' · '),
    gaps,
  }
}

export interface ImmunizationLike {
  name: string
  date: string | null
  notes: string
  followUp: string | null
  url: string | null
}

export interface FollowUpStatus {
  tone: Tone
  text: string
  overdue: boolean
}

/** Where a follow-up date stands today. */
export function followUpStatus(followUp: string | null, today: string): FollowUpStatus | null {
  const due = parseDay(followUp)
  if (!due) return null
  const t = parseDay(today) ?? new Date()
  const days = daysBetween(t, due)
  if (days < 0) return { tone: 'high', text: `Follow-up overdue by ${spanText(-days)} (was due ${longDate(due)})`, overdue: true }
  if (days === 0) return { tone: 'warn', text: 'Follow-up due today', overdue: false }
  if (days <= REVIEW_SOON_DAYS) return { tone: 'warn', text: `Follow-up due in ${days} ${days === 1 ? 'day' : 'days'} (${longDate(due)})`, overdue: false }
  return { tone: 'ok', text: `Follow-up ${longDate(due)}`, overdue: false }
}

/** Immunizations newest first, each with where its follow-up stands. */
export function immunizationsFrom<T extends ImmunizationLike>(items: T[], today: string): Array<T & { dateText: string; status: FollowUpStatus | null }> {
  const t = (s: string | null) => parseDay(s)?.getTime() ?? -Infinity
  return items
    .filter((i) => clean(i.name) !== '')
    .map((i) => ({ ...i, name: clean(i.name), notes: clean(i.notes), dateText: parseDay(i.date) ? longDate(parseDay(i.date)!) : '', status: followUpStatus(i.followUp, today) }))
    .sort((a, b) => t(b.date) - t(a.date))
}

// ---------- Documents ----------

export interface DocItem {
  kind: string
  title: string
  date: string | null
  url: string
  /** When the document stops being valid. Only documents filed on the Resident Documents form have one. */
  expires?: string | null
  notes?: string
  /** Filed on the Resident Documents form: listed (and checked for expiry) even before a file is attached. */
  filed?: boolean
}

/** The kinds a manager expects to find. When none is on file the page says so. */
export const EXPECTED_DOCS = ['Insurance card', 'Medicare/Medicaid card', 'Advance directive']

/** A document is "expiring soon" this many days ahead. A common practice, not a platform rule. */
export const DOC_SOON_DAYS = 30

export interface ExpiryStatus {
  tone: Tone
  text: string
  state: 'expired' | 'soon' | 'ok'
}

/** Where an expiry date stands today. No expiry date gives null: the document is not tracked for expiry. */
export function expiryStatus(expires: string | null | undefined, today: string): ExpiryStatus | null {
  const due = parseDay(expires ?? null)
  if (!due) return null
  const t = parseDay(today) ?? new Date()
  const days = daysBetween(t, due)
  if (days < 0) return { tone: 'high', text: `Expired ${spanText(-days)} ago (${longDate(due)})`, state: 'expired' }
  if (days === 0) return { tone: 'warn', text: 'Expires today', state: 'soon' }
  if (days <= DOC_SOON_DAYS) return { tone: 'warn', text: `Expires in ${days} ${days === 1 ? 'day' : 'days'} (${longDate(due)})`, state: 'soon' }
  return { tone: 'ok', text: `Expires ${longDate(due)}`, state: 'ok' }
}

export interface DocList {
  docs: Array<DocItem & { dateText: string; status: ExpiryStatus | null }>
  missing: string[]
}

const attention = { expired: 0, soon: 1, ok: 2 } as const

/**
 * Files attached to the resident's forms. Documents that need attention come first (expired, the longest expired first, then
 * expiring soon, soonest first), then the rest newest first (undated last). Also names which expected kinds are absent.
 */
export function documentsFrom(items: DocItem[], today: string): DocList {
  const t = (s: string | null | undefined) => parseDay(s ?? null)?.getTime() ?? -Infinity
  const docs = items
    .filter((d) => d.url !== '' || d.filed)
    .map((d) => ({ ...d, dateText: parseDay(d.date) ? longDate(parseDay(d.date)!) : '', status: expiryStatus(d.expires, today) }))
    .sort((a, b) => {
      const ra = a.status ? attention[a.status.state] : 2
      const rb = b.status ? attention[b.status.state] : 2
      if (ra !== rb) return ra - rb
      if (ra < 2) return t(a.expires) - t(b.expires)
      return t(b.date) - t(a.date) || a.kind.localeCompare(b.kind)
    })
  return { docs, missing: EXPECTED_DOCS.filter((k) => !docs.some((d) => d.kind === k)) }
}

export interface DocAlerts {
  expired: string[]
  soon: string[]
}

/** The documents that need a person: names of the expired ones and of those expiring soon, for the banner. */
export function documentAlerts(items: DocItem[], today: string): DocAlerts {
  const withStatus = items.filter((d) => d.url !== '' || d.filed).map((d) => ({ d, s: expiryStatus(d.expires, today) }))
  const name = (d: DocItem) => d.kind + (d.title && d.title !== d.kind ? ` (${d.title})` : '')
  return {
    expired: withStatus.filter((x) => x.s?.state === 'expired').map((x) => name(x.d)),
    soon: withStatus.filter((x) => x.s?.state === 'soon').map((x) => name(x.d)),
  }
}

// ---------- Timeline ----------

export type EventKind = 'Nursing note' | 'Shift note' | 'Incident' | 'Vitals' | 'Move' | 'Immunization'

export interface TimelineEvent {
  kind: EventKind
  ms: number
  whenText: string
  title: string
  detail: string
  by: string
}

export type TimelineFilter = 'all' | 'notes' | 'incidents' | 'vitals' | 'other'

export const FILTERS: Array<{ id: TimelineFilter; label: string }> = [
  { id: 'all', label: 'Everything' },
  { id: 'notes', label: 'Notes' },
  { id: 'incidents', label: 'Incidents' },
  { id: 'vitals', label: 'Vitals' },
  { id: 'other', label: 'Moves and shots' },
]

/** A day plus its time of day ("1/29/2019 6:59AM"), as milliseconds; NaN-safe: no date gives -Infinity. */
export function whenMs(s: string | null | undefined): number {
  const d = parseDay(s)
  if (!d) return -Infinity
  const m = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(s ?? '')
  if (!m) return d.getTime() - 12 * 3_600_000
  let h = Number(m[1])
  const meridiem = (m[3] ?? '').toUpperCase()
  if (meridiem === 'PM' && h < 12) h += 12
  if (meridiem === 'AM' && h === 12) h = 0
  return d.getTime() - 12 * 3_600_000 + (h * 60 + Number(m[2])) * 60_000
}

const dateOnly = (s: string | null): string => {
  const d = parseDay(s)
  return d ? longDate(d) : 'No date recorded'
}

const shorten = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

export interface TimelineSources {
  nursing: Array<{ when: string | null; type: string; text: string; by: string }>
  shift: Array<{ when: string | null; type: string; title: string; text: string; by: string }>
  incidents: Array<{ when: string | null; types: string[]; description: string; by: string }>
  vitals: Array<{ when: string | null; bp: string; heartRate: string; temp: string; o2: string; resp: string; weight: string; note: string; by: string }>
  moves: Array<{ when: string | null; type: string; by: string }>
  immunizations: Array<{ when: string | null; name: string; notes: string; by: string }>
}

/** Every dated thing recorded about the resident, merged into one list, newest first. Undated entries go last. */
export function timelineFrom(s: TimelineSources): TimelineEvent[] {
  const ev: TimelineEvent[] = []
  const add = (kind: EventKind, when: string | null, title: string, detail: string, by: string) =>
    ev.push({ kind, ms: whenMs(when), whenText: when && parseDay(when) ? `${dateOnly(when)}${/\d{1,2}:\d{2}/.test(when) ? ` · ${/(\d{1,2}:\d{2}\s*(?:AM|PM)?)/i.exec(when)![1]}` : ''}` : 'No date recorded', title, detail, by: clean(by) })

  for (const n of s.nursing) add('Nursing note', n.when, clean(n.type) || 'Nursing note', shorten(clean(n.text), 220), n.by)
  for (const n of s.shift) add('Shift note', n.when, clean(n.title) || clean(n.type) || 'Shift note', shorten(clean(n.text), 220), n.by)
  for (const i of s.incidents) add('Incident', i.when, i.types.length > 0 ? i.types.join(', ') : 'Incident', shorten(clean(i.description), 220), i.by)
  for (const v of s.vitals) {
    const parts = [v.bp && `BP ${v.bp}`, v.heartRate && `Pulse ${v.heartRate}`, v.resp && `Breathing ${v.resp}`, v.temp && `Temp ${v.temp}`, v.o2 && `Oxygen ${v.o2}%`, v.weight && `Weight ${v.weight}`].filter(Boolean)
    add('Vitals', v.when, 'Vitals taken', [parts.join(' · '), clean(v.note)].filter(Boolean).join(' — '), v.by)
  }
  for (const m of s.moves) add('Move', m.when, clean(m.type) || 'Move or transfer', '', m.by)
  for (const i of s.immunizations) add('Immunization', i.when, clean(i.name), shorten(clean(i.notes), 160), i.by)

  return ev.sort((a, b) => b.ms - a.ms)
}

export function filterTimeline(events: TimelineEvent[], filter: TimelineFilter): TimelineEvent[] {
  if (filter === 'all') return events
  const kinds: Record<Exclude<TimelineFilter, 'all'>, EventKind[]> = { notes: ['Nursing note', 'Shift note'], incidents: ['Incident'], vitals: ['Vitals'], other: ['Move', 'Immunization'] }
  return events.filter((e) => kinds[filter].includes(e.kind))
}

// ---------- Recent changes (who changed this record) ----------

export interface HistoryNode {
  at: string
  kind: string
  by: string
  changes: Array<{ label: string; before: string; after: string }>
}

export interface ChangeLine {
  ms: number
  whenText: string
  by: string
  form: string
  summary: string
  details: string[]
}

const CHANGES_SHOWN = 4

/** One line per saved version of an entry: who, when, and what changed in words. Creating an entry is said, not listed field by field. */
export function changesFrom(form: string, nodes: HistoryNode[]): ChangeLine[] {
  return nodes.map((n) => {
    const ms = Date.parse(n.at)
    const when = Number.isNaN(ms) ? null : new Date(ms)
    const whenText = when ? `${longDate(when)} · ${when.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : 'Time not recorded'
    const kind = n.kind.toUpperCase()
    if (kind === 'CREATE') return { ms: Number.isNaN(ms) ? -Infinity : ms, whenText, by: clean(n.by) || 'Unknown', form, summary: 'Added this entry', details: [] }
    if (kind === 'DELETE') return { ms: Number.isNaN(ms) ? -Infinity : ms, whenText, by: clean(n.by) || 'Unknown', form, summary: 'Deleted this entry', details: [] }
    const real = n.changes.filter((c) => clean(c.before) !== clean(c.after))
    const lines = real.map((c) => {
      const b = shorten(clean(c.before), 50)
      const a = shorten(clean(c.after), 50)
      const label = clean(c.label) || 'A field'
      return b === '' ? `${label}: set to “${a}”` : a === '' ? `${label}: cleared (was “${b}”)` : `${label}: “${b}” → “${a}”`
    })
    const more = lines.length - CHANGES_SHOWN
    return {
      ms: Number.isNaN(ms) ? -Infinity : ms,
      whenText,
      by: clean(n.by) || 'Unknown',
      form,
      summary: kind === 'RESTORE' ? 'Restored an earlier version' : lines.length === 0 ? 'Saved with no field changes' : `Changed ${lines.length} ${lines.length === 1 ? 'field' : 'fields'}`,
      details: more > 0 ? [...lines.slice(0, CHANGES_SHOWN), `…and ${more} more`] : lines,
    }
  })
}

/** All change lines from every form, newest first. */
export function sortChanges(lines: ChangeLine[]): ChangeLine[] {
  return [...lines].sort((a, b) => b.ms - a.ms)
}
