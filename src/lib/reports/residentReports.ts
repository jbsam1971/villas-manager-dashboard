// Resident Reports: Resident Directory, Birthday List, Resident Contacts, Diagnosis, Allergy, Care Team, Record Completeness,
// Move-ins & Admissions, Latest Vital Signs.
//
// Modelled on the reports senior-living systems offer most (resident list, birthday and contact lists, diagnosis and allergy
// listings, care-team listing, "missing entries", admissions) and built only from what is recorded in your community.
// Each report has a pure builder (tested in tests/reports.test.ts) and a definition that reads the live data.

import { fetchAllResidentProfiles } from '../residentProfile.ts'
import type { ResidentProfile } from '../residentProfile.ts'
import { fetchResidentLists } from '../residentRecords.ts'
import type { ResidentRow } from '../residentRecords.ts'
import { dateText } from './format.ts'
import { ageOn, average, daysBetween, MONTHS, nextBirthday, parseDay, stayText, topCounts } from './reportLogic.ts'
import type { FilterOption, GroupDef, ReportResult, ReportRow } from './types.ts'

export interface ResidentFact {
  row: ResidentRow
  profile: ResidentProfile | null
  former: boolean
}

const EMPTY_PROFILE: ResidentProfile = { demographics: null, admissions: [], diagnoses: [], allergies: [], providers: [], vitalSigns: [], contacts: [] }

let cached: { at: number; facts: Promise<ResidentFact[]> } | null = null
/** Everyone's profile is read once and shared by the resident reports for a minute. */
export function loadFacts(): Promise<ResidentFact[]> {
  if (!cached || Date.now() - cached.at > 60_000) {
    const facts = (async () => {
      const [lists, profiles] = await Promise.all([fetchResidentLists(), fetchAllResidentProfiles()])
      return [
        ...lists.active.map((row): ResidentFact => ({ row, profile: profiles.get(row.recordId) ?? null, former: false })),
        ...lists.former.map((row): ResidentFact => ({ row, profile: profiles.get(row.recordId) ?? null, former: true })),
      ]
    })()
    cached = { at: Date.now(), facts }
  }
  const mine = cached
  mine.facts.catch(() => {
    if (cached === mine) cached = null
  })
  return mine.facts
}

const prof = (f: ResidentFact): ResidentProfile => f.profile ?? EMPTY_PROFILE
const roomText = (f: ResidentFact): string => (f.former ? 'Former resident' : f.row.room ?? 'No room yet')
const hrefOf = (f: ResidentFact): string => (f.former ? `/residents/profile/${encodeURIComponent(f.row.recordId)}?from=former` : f.row.billingId ? `/residents/${f.row.billingId}` : `/residents/profile/${encodeURIComponent(f.row.recordId)}`)
const byName = (a: ReportRow, b: ReportRow) => String(a.cells[0]).localeCompare(String(b.cells[0]))

/** Which residents a report covers: 'active' (default), 'former' or 'all'. */
export function scope(facts: ResidentFact[], show: string): ResidentFact[] {
  return facts.filter((f) => (show === 'all' ? true : show === 'former' ? f.former : !f.former))
}

const birthOf = (f: ResidentFact): Date | null => parseDay(prof(f).demographics?.birthDate)

// ---------------------------------------------------------------- Resident Directory

export function buildDirectoryReport(facts: ResidentFact[], show: string, now: Date): ReportResult {
  const list = scope(facts, show)
  const ages: number[] = []
  const rows: ReportRow[] = list.map((f) => {
    const d = prof(f).demographics
    const birth = birthOf(f)
    const age = birth ? ageOn(birth, now) : null
    if (age !== null) ages.push(age)
    return {
      cells: [f.row.name, roomText(f), age, d?.gender ?? '—', birth ? dateText(birth) : '—', d?.religion ?? '—', d?.maritalStatus ?? '—', f.row.admitted ? dateText(f.row.admitted) : '—', f.former ? 'Former' : 'Active'],
      href: hrefOf(f),
    }
  })
  rows.sort(byName)
  return {
    columns: [
      { key: 'name', label: 'Resident' },
      { key: 'room', label: 'Room' },
      { key: 'age', label: 'Age', align: 'right', format: 'number' },
      { key: 'gender', label: 'Gender' },
      { key: 'birth', label: 'Birth date' },
      { key: 'religion', label: 'Religion' },
      { key: 'marital', label: 'Marital status' },
      { key: 'moved', label: 'Moved in' },
      { key: 'status', label: 'Status' },
    ],
    rows,
    summaries: [
      { label: 'Residents', value: String(rows.length) },
      { label: 'Average age', value: average(ages) === null ? '—' : String(average(ages)) },
      { label: 'Oldest', value: ages.length ? `${Math.max(...ages)}` : '—' },
      { label: 'Youngest', value: ages.length ? `${Math.min(...ages)}` : '—' },
    ],
    notes: ['Click a name to open the resident. Ages are worked out from the birth date on file.'],
  }
}

// ---------------------------------------------------------------- Birthday List

export function buildBirthdayReport(facts: ResidentFact[], month: string, now: Date): ReportResult {
  const wanted = month === '' ? null : Number(month)
  const rows: Array<ReportRow & { days: number }> = []
  let noBirth = 0
  for (const f of scope(facts, 'active')) {
    const birth = birthOf(f)
    if (!birth) {
      noBirth++
      continue
    }
    if (wanted !== null && birth.getMonth() + 1 !== wanted) continue
    const nb = nextBirthday(birth, now)
    rows.push({
      cells: [f.row.name, roomText(f), `${MONTHS[birth.getMonth()]} ${birth.getDate()}`, nb.turning, nb.daysUntil === 0 ? 'Today' : nb.daysUntil],
      href: hrefOf(f),
      tone: nb.daysUntil <= 7 ? 'ok' : undefined,
      days: nb.daysUntil,
    })
  }
  rows.sort((a, b) => (wanted === null ? a.days - b.days : Number(String(a.cells[2]).split(' ')[1]) - Number(String(b.cells[2]).split(' ')[1])) || byName(a, b))
  return {
    columns: [
      { key: 'name', label: 'Resident' },
      { key: 'room', label: 'Room' },
      { key: 'birthday', label: 'Birthday' },
      { key: 'turning', label: 'Turning', align: 'right', format: 'number' },
      { key: 'days', label: 'Days until', align: 'right', format: 'number' },
    ],
    rows: rows.map(({ cells, href, tone }) => ({ cells, href, tone })),
    summaries: [
      { label: 'Birthdays shown', value: String(rows.length) },
      { label: 'In the next 7 days', value: String(rows.filter((r) => r.days <= 7).length), tone: 'ok' },
      { label: 'No birth date on file', value: String(noBirth), tone: noBirth > 0 ? 'warn' : 'ok' },
    ],
    notes: ['Active residents only. Birthdays in the next 7 days are marked green, ready for the activities calendar.'],
  }
}

// ---------------------------------------------------------------- Resident Contacts

export function buildContactsReport(facts: ResidentFact[], show: string): ReportResult {
  const rows: ReportRow[] = []
  let without = 0
  for (const f of scope(facts, show)) {
    const contacts = prof(f).contacts
    if (contacts.length === 0) {
      without++
      rows.push({ cells: [f.row.name, roomText(f), 'No contact on file', '—', '—', '—', '—', '—'], href: hrefOf(f), tone: 'high' })
      continue
    }
    for (const c of contacts) {
      rows.push({
        cells: [f.row.name, roomText(f), c.fullName ?? '—', c.relationship ?? '—', c.contactType ?? '—', c.cellPhone ?? '—', c.homePhone ?? c.workPhone ?? '—', c.email ?? '—'],
        href: hrefOf(f),
        tone: !c.cellPhone && !c.homePhone && !c.workPhone ? 'warn' : undefined,
      })
    }
  }
  rows.sort(byName)
  return {
    columns: [
      { key: 'resident', label: 'Resident' },
      { key: 'room', label: 'Room' },
      { key: 'contact', label: 'Contact' },
      { key: 'relationship', label: 'Relationship' },
      { key: 'type', label: 'Type' },
      { key: 'cell', label: 'Cell phone' },
      { key: 'phone', label: 'Other phone' },
      { key: 'email', label: 'Email' },
    ],
    rows,
    summaries: [
      { label: 'Contacts listed', value: String(rows.length - without) },
      { label: 'Residents with no contact', value: String(without), sub: 'red rows', tone: without > 0 ? 'high' : 'ok' },
    ],
    notes: ['Primary contacts for each resident, in contact order. Amber rows have a contact with no phone number.'],
  }
}

// ---------------------------------------------------------------- Diagnosis Report

export function buildDiagnosisReport(facts: ResidentFact[], f: { show: string; text: string; status: string }, now: Date): ReportResult {
  const q = f.text.trim().toLowerCase()
  const rows: ReportRow[] = []
  const names: string[] = []
  const withDx = new Set<string>()
  for (const fact of scope(facts, f.show)) {
    for (const d of prof(fact).diagnoses) {
      const end = parseDay(d.end)
      const ended = !!end && daysBetween(now, end) < 0
      if (f.status === 'active' && ended) continue
      if (q && !(d.diagnosis ?? '').toLowerCase().includes(q)) continue
      withDx.add(fact.row.recordId)
      if (!ended) names.push(d.diagnosis ?? '')
      rows.push({ cells: [fact.row.name, roomText(fact), d.diagnosis ?? '—', d.isPrimary ? 'Primary' : '', d.start ?? '—', ended ? `Ended ${d.end}` : 'Current'], href: hrefOf(fact), tone: ended ? undefined : undefined })
    }
  }
  rows.sort(byName)
  const top = topCounts(names, 3)
  return {
    columns: [
      { key: 'resident', label: 'Resident' },
      { key: 'room', label: 'Room' },
      { key: 'diagnosis', label: 'Diagnosis' },
      { key: 'primary', label: 'Primary' },
      { key: 'start', label: 'Start' },
      { key: 'status', label: 'Status' },
    ],
    rows,
    summaries: [
      { label: 'Diagnoses listed', value: String(rows.length) },
      { label: 'Residents with a diagnosis', value: String(withDx.size) },
      { label: 'Most common', value: top[0] ? top[0][0] : '—', sub: top[0] ? top.map(([n, c]) => `${n} (${c})`).join(', ') : undefined },
    ],
    notes: ['Type part of a diagnosis in the box (for example "diabetes") to see everyone who has it.'],
  }
}

// ---------------------------------------------------------------- Allergy Report

const severeAllergy = (s: string | null): boolean => /sever|anaphyl|life/i.test(s ?? '')

export function buildAllergyReport(facts: ResidentFact[], f: { show: string; text: string }): ReportResult {
  const q = f.text.trim().toLowerCase()
  const rows: ReportRow[] = []
  let none = 0
  let withAllergy = 0
  for (const fact of scope(facts, f.show)) {
    const al = prof(fact).allergies
    if (al.length === 0) {
      none++
      if (!q) rows.push({ cells: [fact.row.name, roomText(fact), 'No allergies recorded', '—', '—'], href: hrefOf(fact), tone: 'warn' })
      continue
    }
    let counted = false
    for (const a of al) {
      if (q && !(a.allergyName ?? '').toLowerCase().includes(q)) continue
      if (!counted) {
        withAllergy++
        counted = true
      }
      rows.push({ cells: [fact.row.name, roomText(fact), a.allergyName ?? '—', a.severity ?? '—', a.onsetDate ?? '—'], href: hrefOf(fact), tone: severeAllergy(a.severity) ? 'high' : undefined })
    }
  }
  rows.sort(byName)
  return {
    columns: [
      { key: 'resident', label: 'Resident' },
      { key: 'room', label: 'Room' },
      { key: 'allergy', label: 'Allergy' },
      { key: 'severity', label: 'Severity' },
      { key: 'onset', label: 'Onset' },
    ],
    rows,
    summaries: [
      { label: 'Residents with allergies', value: String(withAllergy) },
      { label: 'No allergies recorded', value: String(none), sub: 'confirm "no known allergies" with each', tone: none > 0 ? 'warn' : 'ok' },
      { label: 'Severe', value: String(rows.filter((r) => r.tone === 'high').length), tone: rows.some((r) => r.tone === 'high') ? 'high' : 'ok' },
    ],
    notes: ['A resident with nothing recorded is shown in amber: either they have no allergies, or nobody has entered them yet. Severe allergies are red.'],
  }
}

// ---------------------------------------------------------------- Care Team Listing

export function buildCareTeamReport(facts: ResidentFact[], f: { show: string; text: string }): ReportResult {
  const q = f.text.trim().toLowerCase()
  const rows: ReportRow[] = []
  let without = 0
  for (const fact of scope(facts, f.show)) {
    const team = prof(fact).providers
    if (team.length === 0) {
      without++
      if (!q) rows.push({ cells: [fact.row.name, roomText(fact), 'No care team recorded', '—'], href: hrefOf(fact), tone: 'warn' })
      continue
    }
    for (const p of team) {
      if (q && !(p.provider ?? '').toLowerCase().includes(q) && !(p.role ?? '').toLowerCase().includes(q)) continue
      rows.push({ cells: [fact.row.name, roomText(fact), p.provider ?? '—', p.role ?? '—'], href: hrefOf(fact) })
    }
  }
  rows.sort(byName)
  const top = topCounts([...new Set(rows.filter((r) => r.tone !== 'warn').map((r) => `${r.cells[0]}|${r.cells[2]}`))].map((k) => k.split('|')[1]), 1)
  return {
    columns: [
      { key: 'resident', label: 'Resident' },
      { key: 'room', label: 'Room' },
      { key: 'provider', label: 'Provider' },
      { key: 'role', label: 'Role' },
    ],
    rows,
    summaries: [
      { label: 'Care team entries', value: String(rows.filter((r) => r.tone !== 'warn').length) },
      { label: 'Residents with no care team', value: String(without), tone: without > 0 ? 'warn' : 'ok' },
      { label: 'Busiest provider', value: top[0] ? top[0][0] : '—', sub: top[0] ? `${top[0][1]} residents` : undefined },
    ],
    notes: ['Type a provider or role (for example "primary") to see which residents they care for.'],
  }
}

// ---------------------------------------------------------------- Record Completeness

export const COMPLETENESS_CHECKS = ['Birth date', 'Gender', 'Diagnoses', 'Allergies', 'Care team', 'Contacts', 'Vital signs'] as const

/** What each check looks for, for one resident: true = on file. */
export function completenessFlags(p: ResidentProfile): boolean[] {
  return [!!parseDay(p.demographics?.birthDate), !!p.demographics?.gender, p.diagnoses.length > 0, p.allergies.length > 0, p.providers.length > 0, p.contacts.length > 0, p.vitalSigns.length > 0]
}

export function buildCompletenessReport(facts: ResidentFact[], onlyGaps: boolean): ReportResult {
  const rows: Array<ReportRow & { missing: number }> = []
  const gapCounts = COMPLETENESS_CHECKS.map(() => 0)
  let complete = 0
  const list = scope(facts, 'active')
  for (const f of list) {
    const flags = completenessFlags(prof(f))
    const missing = flags.filter((x) => !x).length
    flags.forEach((ok, i) => {
      if (!ok) gapCounts[i]++
    })
    if (missing === 0) complete++
    if (onlyGaps && missing === 0) continue
    rows.push({ cells: [f.row.name, roomText(f), ...flags.map((ok) => (ok ? 'On file' : 'MISSING')), missing], href: hrefOf(f), tone: missing >= 4 ? 'high' : missing > 0 ? 'warn' : undefined, missing })
  }
  rows.sort((a, b) => b.missing - a.missing || byName(a, b))
  const worst = gapCounts.map((c, i) => [COMPLETENESS_CHECKS[i], c] as const).sort((a, b) => b[1] - a[1])[0]
  return {
    columns: [
      { key: 'resident', label: 'Resident' },
      { key: 'room', label: 'Room' },
      ...COMPLETENESS_CHECKS.map((c) => ({ key: c, label: c })),
      { key: 'missing', label: 'Missing', align: 'right' as const, format: 'number' as const },
    ],
    rows: rows.map(({ cells, href, tone }) => ({ cells, href, tone })),
    summaries: [
      { label: 'Complete records', value: `${complete} of ${list.length}`, sub: list.length ? `${Math.round((complete / list.length) * 100)}%` : undefined, tone: complete === list.length ? 'ok' : 'warn' },
      { label: 'Most common gap', value: worst && worst[1] > 0 ? worst[0] : 'None', sub: worst && worst[1] > 0 ? `${worst[1]} residents` : undefined },
    ],
    notes: ['A quick audit of active residents: which of the seven basics are not yet recorded. Fixing the red and amber rows keeps charts survey-ready.'],
  }
}

// ---------------------------------------------------------------- Move-ins & Admissions

export function buildAdmissionsReport(facts: ResidentFact[], f: { from: string; to: string; type: string; show: string }, now: Date): ReportResult {
  const from = parseDay(f.from)
  const to = parseDay(f.to)
  const rows: Array<ReportRow & { at: number }> = []
  const stays: number[] = []
  for (const fact of scope(facts, f.show)) {
    const entries = prof(fact).admissions
    const first = entries.map((a) => parseDay(a.dateTime)).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0]
    for (const a of entries) {
      const when = parseDay(a.dateTime)
      if (!when) continue
      if (from && daysBetween(from, when) < 0) continue
      if (to && daysBetween(when, to) < 0) continue
      if (f.type && a.admissionType !== f.type) continue
      const stay = first && !fact.former ? daysBetween(first, now) : null
      if (a.admissionType === 'Admission' && stay !== null) stays.push(stay)
      rows.push({ cells: [fact.row.name, a.dateTime, a.admissionType ?? '—', fact.former ? 'Former' : 'Active', fact.former ? '—' : roomText(fact), stay === null ? null : stayText(stay)], href: hrefOf(fact), at: when.getTime() })
    }
  }
  rows.sort((a, b) => b.at - a.at)
  return {
    columns: [
      { key: 'resident', label: 'Resident' },
      { key: 'when', label: 'Date and time' },
      { key: 'type', label: 'Admission type' },
      { key: 'status', label: 'Now' },
      { key: 'room', label: 'Room' },
      { key: 'stay', label: 'Time here' },
    ],
    rows: rows.map(({ cells, href }) => ({ cells, href })),
    summaries: [
      { label: 'Admission entries', value: String(rows.length) },
      { label: 'Move-ins', value: String(rows.filter((r) => r.cells[2] === 'Admission').length) },
      { label: 'Re-admissions', value: String(rows.filter((r) => r.cells[2] === 'Re-Admission').length) },
      { label: 'Average stay (active)', value: stays.length ? stayText(Math.round((average(stays) ?? 0))) : '—' },
    ],
    notes: ['Newest first. BlueStep records discharges as a change of resident type without a date, so this report shows move-ins and re-admissions; a former resident is marked "Former".'],
  }
}

// ---------------------------------------------------------------- Latest Vital Signs

export function buildVitalsReport(facts: ResidentFact[], overdueDays: number, now: Date): ReportResult {
  const rows: ReportRow[] = []
  let never = 0
  let overdue = 0
  for (const f of scope(facts, 'active')) {
    const v = prof(f).vitalSigns[0]
    if (!v) {
      never++
      rows.push({ cells: [f.row.name, roomText(f), 'None recorded', '—', '—', '—', '—', '—', '—', '—', null], href: hrefOf(f), tone: 'warn' })
      continue
    }
    const when = parseDay(v.dateTimeTaken)
    const days = when ? daysBetween(when, now) : null
    const late = days !== null && days > overdueDays
    if (late) overdue++
    rows.push({ cells: [f.row.name, roomText(f), v.dateTimeTaken || '—', v.bloodPressure ?? '—', v.heartRate ?? '—', v.temperature ?? '—', v.respiratoryRate ?? '—', v.o2Sats ?? '—', v.weight ?? '—', v.glucose ?? '—', days], href: hrefOf(f), tone: late ? 'warn' : undefined })
  }
  rows.sort(byName)
  return {
    columns: [
      { key: 'resident', label: 'Resident' },
      { key: 'room', label: 'Room' },
      { key: 'taken', label: 'Last reading' },
      { key: 'bp', label: 'Blood pressure' },
      { key: 'hr', label: 'Heart rate' },
      { key: 'temp', label: 'Temp' },
      { key: 'rr', label: 'Resp.' },
      { key: 'o2', label: 'O2 sats' },
      { key: 'weight', label: 'Weight' },
      { key: 'glucose', label: 'Glucose' },
      { key: 'days', label: 'Days ago', align: 'right', format: 'number' },
    ],
    rows,
    summaries: [
      { label: 'Residents', value: String(rows.length) },
      { label: `No reading in ${overdueDays}+ days`, value: String(overdue), tone: overdue > 0 ? 'warn' : 'ok' },
      { label: 'Never recorded', value: String(never), tone: never > 0 ? 'warn' : 'ok' },
    ],
    notes: ['The most recent reading for each active resident. Amber rows are overdue for a new reading or have none.'],
  }
}

// ---------------------------------------------------------------- definitions

const SHOW: FilterOption[] = [
  { value: 'active', label: 'Active residents' },
  { value: 'former', label: 'Former residents' },
  { value: 'all', label: 'Everyone' },
]

const monthOptions = (): FilterOption[] => [{ value: '', label: 'All months' }, ...MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))]

const TYPE_OPTIONS: FilterOption[] = [
  { value: '', label: 'All types' },
  { value: 'Admission', label: 'Admission' },
  { value: 'Re-Admission', label: 'Re-Admission' },
  { value: 'Pending Resident', label: 'Pending Resident' },
]

const showFilter = { id: 'show', label: 'Show', kind: 'select' as const, options: SHOW, defaultValue: () => 'active' }

export const RESIDENT_REPORTS: GroupDef = {
  id: 'resident',
  title: 'Resident Reports',
  blurb: 'Resident lists, birthdays, contacts, diagnoses, allergies, care teams and records that need attention.',
  reports: [
    { id: 'directory', group: 'resident', title: 'Resident Directory', blurb: 'Everyone living here: room, age, gender, birth date, religion and when they moved in.', filters: [showFilter], run: async (v) => buildDirectoryReport(await loadFacts(), v.show || 'active', new Date()) },
    { id: 'birthdays', group: 'resident', title: 'Birthday List', blurb: 'Upcoming birthdays and the age each resident is turning, for the activities calendar.', filters: [{ id: 'month', label: 'Month', kind: 'select', options: monthOptions(), defaultValue: () => '' }], run: async (v) => buildBirthdayReport(await loadFacts(), v.month ?? '', new Date()) },
    { id: 'contacts', group: 'resident', title: 'Resident Contacts', blurb: 'Family and responsible-party contacts with phone numbers, and who has no contact on file.', filters: [showFilter], run: async (v) => buildContactsReport(await loadFacts(), v.show || 'active') },
    {
      id: 'diagnoses',
      group: 'resident',
      title: 'Diagnosis Report',
      blurb: 'Each resident’s diagnoses, or everyone with a particular diagnosis.',
      filters: [
        showFilter,
        { id: 'status', label: 'Diagnoses', kind: 'select', options: [{ value: 'active', label: 'Current only' }, { value: 'all', label: 'Current and ended' }], defaultValue: () => 'active' },
        { id: 'text', label: 'Diagnosis contains', kind: 'text', placeholder: 'for example, diabetes' },
      ],
      run: async (v) => buildDiagnosisReport(await loadFacts(), { show: v.show || 'active', text: v.text ?? '', status: v.status || 'active' }, new Date()),
    },
    {
      id: 'allergies',
      group: 'resident',
      title: 'Allergy Report',
      blurb: 'Every allergy on file with its severity, plus residents who have none recorded.',
      filters: [showFilter, { id: 'text', label: 'Allergy contains', kind: 'text', placeholder: 'for example, penicillin' }],
      run: async (v) => buildAllergyReport(await loadFacts(), { show: v.show || 'active', text: v.text ?? '' }),
    },
    {
      id: 'care-team',
      group: 'resident',
      title: 'Care Team Listing',
      blurb: 'Each resident’s physicians and other providers, or every resident a provider cares for.',
      filters: [showFilter, { id: 'text', label: 'Provider or role contains', kind: 'text', placeholder: 'for example, primary' }],
      run: async (v) => buildCareTeamReport(await loadFacts(), { show: v.show || 'active', text: v.text ?? '' }),
    },
    {
      id: 'completeness',
      group: 'resident',
      title: 'Record Completeness',
      blurb: 'Which residents are missing basics (diagnoses, allergies, contacts, care team, vitals) so charts stay survey-ready.',
      filters: [{ id: 'gaps', label: 'Show', kind: 'select', options: [{ value: 'gaps', label: 'Only residents with gaps' }, { value: 'all', label: 'All active residents' }], defaultValue: () => 'gaps' }],
      run: async (v) => buildCompletenessReport(await loadFacts(), (v.gaps || 'gaps') === 'gaps'),
    },
    {
      id: 'admissions',
      group: 'resident',
      title: 'Move-ins & Admissions',
      blurb: 'Admissions and re-admissions by date, with how long each active resident has lived here.',
      filters: [
        { id: 'from', label: 'From', kind: 'date', defaultValue: () => '' },
        { id: 'to', label: 'To', kind: 'date', defaultValue: () => '' },
        { id: 'type', label: 'Type', kind: 'select', options: TYPE_OPTIONS, defaultValue: () => '' },
        { ...showFilter, defaultValue: () => 'all' },
      ],
      run: async (v) => buildAdmissionsReport(await loadFacts(), { from: v.from ?? '', to: v.to ?? '', type: v.type ?? '', show: v.show || 'all' }, new Date()),
    },
    { id: 'vitals', group: 'resident', title: 'Latest Vital Signs', blurb: 'The most recent vitals for each resident, and who is overdue for a new reading.', filters: [{ id: 'days', label: 'Overdue after', kind: 'select', options: [{ value: '7', label: '7 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }], defaultValue: () => '30' }], run: async (v) => buildVitalsReport(await loadFacts(), Number(v.days || 30), new Date()) },
  ],
}
