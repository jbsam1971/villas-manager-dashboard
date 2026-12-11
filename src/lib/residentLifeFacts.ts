// Reads, for one resident, the facts behind About me, Insurance and immunizations, Documents and the Timeline
// (the rules are in residentLife.ts). Every form here is small (at most a few dozen rows in a whole community), so each is read
// whole and matched to the resident by its record's base entry id, as residentFacts.ts does.
//
// Who wrote an entry comes from the platform's own record of the entry (formEntry.creator), not from a typed-in name.

import { fetchAllAsResponse } from './formRows.ts'
import { DEMO_UNIT_ID, resolveResidentRecordTopIds } from './rooms.ts'
import { gql } from './gql.ts'
import { getOptionText, parseBooleanOrNull } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'
import { clean } from './residentLife.ts'
import type { BioFacts, DocItem, FoodFacts, HistoryNode, ImmunizationLike, InfoFacts, InsuranceFacts, InterestSlot, InsuranceSlot, TimelineSources } from './residentLife.ts'

const G = '1000101__GID_'
const U = '1000101___'
const F = (n: string): string => `1000001___${n}`

const FORMS = {
  bio: { id: F('2066203'), name: 'About me (Resident Bio)', fields: [2565328, 2684993, 2684994, 2565327, 2565309, 2565326, 2684998, 2565310, 2565311, 2684996, 2565329, 2684997, 2684999, 2685002, 2685000, 2685001, 2685003] },
  info: { id: F('1112351'), name: 'Resident information', fields: [186505, 190718, 186500, 186495, 186502, 186504] },
  interests: { id: F('2088208'), name: 'Activities and interests', fields: [2673161, 2673162, 2673164, 2673165, 2673166, 2673167, 2673168, 2676309] },
  food: { id: F('2086928'), name: 'Food and beverage preferences', fields: [2666954, 2666955, 2667219, 2667185, 2667220, 2667221, 2667226, 2798239, 2667225, 2667230, 2676134, 2676135, 2676136, 2676137, 2676138, 2676139, 2676150, 2676153, 2676159, 2676141, 2676251, 2676252, 2676233] },
  immun: { id: F('1112517'), name: 'Immunizations', fields: [188535, 188536, 188537, 2815117, 2988709] },
  ins: { id: F('1112369'), name: 'Insurance', fields: [186801, 186806, 186808, 196203, 2194233, 2194237, 2194238, 2194241, 2028860, 2194239, 186815, 186820, 186822, 196202, 2028920, 207982, 207983, 3732263, 2028839, 186830, 186832] },
  nursing: { id: F('1122968'), name: 'Nursing notes', fields: [247848, 247851, 247852, 314735] },
  shift: { id: F('1112217'), name: 'Shift change notes', fields: [185166, 2820646, 185167, 185168, 185169] },
  vitals: { id: F('1119691'), name: 'Vital signs', fields: [222702, 222704, 222705, 233158, 222706, 222703, 233159, 226799] },
  discharge: { id: F('1112489'), name: 'Discharge and transfers', fields: [192603, 192604] },
  finAgr: { id: F('2052267'), name: 'Financial agreement', fields: [2347035, 2347033] },
  treat: { id: F('2038203'), name: 'Treatment orders', fields: [3703634, 3703635, 3703630] },
  lab: { id: F('2038361'), name: 'Lab and X-ray results', fields: [3704169, 2172004] },
  meds: { id: F('1115022'), name: 'Medications', fields: [3466030, 199785] },
  // Created 2026-12-08 for document expiry. Fields: type, file, date on document, expires on, notes.
  resDocs: { id: '1000001__FID_residentDocuments', name: 'Resident documents', fields: [4760408, 4760409, 4760410, 4760411, 4760412] },
} as const

// These two are read only so their entries can be named in "Recent changes".
const AUDIT_ONLY = [
  { id: '1000001__FID_indWork', name: 'Individual worksheet', fields: [`${G}248241`] },
  { id: '1000001__FID_servPlan', name: 'Service plan', fields: [`${G}2168079`] },
]
// Incident reports reuse the ids checked for the safety card.
const INCIDENT = { id: '1000001__FID_incidentReport', fields: [`${G}188642`, `${G}2708990`, `${G}188645`] }

type Item = FormEntryDataItem & { valueAsUrl?: string | null }
interface Row {
  formEntry: { id: string; creator: { displayName: string } | null; record: { baseEntry: { topId: string } }; data: Item[] }
}
interface Entry {
  id: string
  by: string
  data: Item[]
}

const QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { id creator { displayName } record { baseEntry { topId } } data(fields: $fields) { name value valueAsString ... on RelateDocumentLinkFieldData { valueAsUrl } } } }
    }
  }
`

const ids = (fields: ReadonlyArray<number | string>): string[] => fields.map((f) => (typeof f === 'number' ? `${U}${f}` : f))

const read = async (formId: string, fields: ReadonlyArray<number | string>, mine: string): Promise<Entry[]> => {
  const res = await fetchAllAsResponse<Row>(QUERY, { formId, unitId: DEMO_UNIT_ID, fields: ids(fields) })
  return res.formEntries.rows.filter((r) => r.formEntry.record.baseEntry.topId === mine).map((r) => ({ id: r.formEntry.id, by: r.formEntry.creator?.displayName ?? '', data: r.formEntry.data }))
}

// Platform names are not consistently capitalised, so they are matched without regard to case.
const named = (d: Item[], ...names: string[]): Item | undefined => {
  const wanted = names.map((n) => n.toLowerCase())
  return d.find((x) => wanted.includes(x.name.toLowerCase()))
}
const text = (d: Item[], ...names: string[]): string => clean(getOptionText(named(d, ...names)) ?? named(d, ...names)?.valueAsString ?? '')
const day = (d: Item[], ...names: string[]): string | null => named(d, ...names)?.valueAsString || null
const url = (d: Item[], ...names: string[]): string => named(d, ...names)?.valueAsUrl ?? ''
const yes = (d: Item[], ...names: string[]): boolean | null => parseBooleanOrNull(named(d, ...names)?.value)

export interface LifeFacts {
  bio: BioFacts | null
  info: InfoFacts | null
  interests: InterestSlot[]
  food: FoodFacts | null
  insurance: InsuranceFacts | null
  immunizations: Array<ImmunizationLike>
  documents: DocItem[]
  timeline: TimelineSources
  /** Entries whose history "Recent changes" can show, each with a plain name of the form. */
  entries: Array<{ id: string; form: string }>
}

/** Everything About me, Insurance and immunizations, Documents and the Timeline need for one resident (the id the app routes by). */
export async function fetchLifeFacts(residentTopId: string): Promise<LifeFacts> {
  const mine = (await resolveResidentRecordTopIds([residentTopId])).get(residentTopId) ?? residentTopId
  const f = FORMS
  const [bio, info, interests, food, immun, ins, nursing, shift, vitals, discharge, finAgr, treat, lab, meds, resDocs, incidents, ...audit] = await Promise.all([
    read(f.bio.id, f.bio.fields, mine),
    read(f.info.id, f.info.fields, mine),
    read(f.interests.id, f.interests.fields, mine),
    read(f.food.id, f.food.fields, mine),
    read(f.immun.id, f.immun.fields, mine),
    read(f.ins.id, f.ins.fields, mine),
    read(f.nursing.id, f.nursing.fields, mine),
    read(f.shift.id, f.shift.fields, mine),
    read(f.vitals.id, f.vitals.fields, mine),
    read(f.discharge.id, f.discharge.fields, mine),
    read(f.finAgr.id, f.finAgr.fields, mine),
    read(f.treat.id, f.treat.fields, mine),
    read(f.lab.id, f.lab.fields, mine),
    read(f.meds.id, f.meds.fields, mine),
    read(f.resDocs.id, f.resDocs.fields, mine),
    read(INCIDENT.id, INCIDENT.fields, mine),
    ...AUDIT_ONLY.map((a) => read(a.id, a.fields, mine)),
  ])

  const b = bio[0]?.data
  const i = info[0]?.data
  const insRow = ins[0]?.data
  const foodRow = food[0]?.data

  const slot = (kind: InsuranceSlot['kind'], d: Item[], c: string, p: string, g: string, e: string, card: string): InsuranceSlot => ({ kind, company: text(d, c), policy: text(d, p), group: text(d, g), effective: day(d, e), cardUrl: url(d, card) || null })

  const documents: DocItem[] = [
    ...resDocs.map((e) => ({ kind: text(e.data, 'Document type') || 'Document', title: text(e.data, 'Document') || text(e.data, 'Document type') || 'Document', date: day(e.data, 'Date on document'), url: url(e.data, 'Document'), expires: day(e.data, 'Expires on'), notes: text(e.data, 'Notes'), filed: true })),
    ...(insRow
      ? [
          { kind: 'Insurance card', title: 'Primary insurance card', date: day(insRow, 'Insurance Effective Date'), url: url(insRow, 'Insurance link') },
          { kind: 'Insurance card', title: 'Secondary insurance card', date: day(insRow, 'sec Insurance Effective Date'), url: url(insRow, 'sec Insurance link') },
          { kind: 'Insurance card', title: 'Prescription insurance card', date: day(insRow, 'Prescription Effective Date'), url: url(insRow, 'Pres link') },
          { kind: 'Medicare/Medicaid card', title: 'Medicare/Medicaid card', date: null, url: url(insRow, 'Med card link') },
        ]
      : []),
    ...finAgr.map((e) => ({ kind: 'Financial agreement', title: 'Signed agreement', date: day(e.data, 'Date'), url: url(e.data, 'Uploaded Agreement') })),
    ...treat.map((e) => ({ kind: 'Treatment order', title: 'Scanned order', date: day(e.data, 'Start Date'), url: url(e.data, 'Scanned Order') })),
    ...lab.map((e) => ({ kind: 'Lab or X-ray result', title: 'Scanned result', date: day(e.data, 'Sample Date'), url: url(e.data, 'Scanned Document Result') })),
    ...meds.map((e) => ({ kind: 'Medication order', title: 'Order documentation', date: day(e.data, 'Start Date'), url: url(e.data, 'Order Documentation') })),
    ...immun.map((e) => ({ kind: 'Immunization record', title: text(e.data, 'Immunization') || 'Immunization', date: day(e.data, 'Date'), url: url(e.data, 'Document') })),
    ...(b ? [{ kind: 'Earlier photo', title: 'Earlier photo of resident', date: null, url: url(b, 'Earlier Photo of Resident') }] : []),
  ].filter((d: DocItem) => d.url !== '' || d.filed)

  const labelled = (d: Item[], pairs: Array<[string, string]>) => pairs.map(([label, name]) => ({ label, value: text(d, name) }))

  return {
    bio: b
      ? {
          profession: text(b, "Resident's profession"),
          military: yes(b, 'Military'),
          militaryDetail: text(b, 'Please specify (Military)'),
          hobbies: text(b, 'Hobbies/Interests'),
          favoriteActivities: text(b, 'Favorite Activities'),
          family: text(b, 'Family'),
          addressBefore: text(b, 'Address before move-in'),
          favoriteMemory: text(b, 'Favorite memory'),
          accomplishments: text(b, 'Accomplishments'),
          limitations: text(b, 'Medical conditions/limitations'),
          daysOfWorship: text(b, 'Day(s) of worship'),
          wakeUp: text(b, 'Usual wake-up time'),
          bedtime: text(b, 'Usual bedtime'),
          naps: yes(b, 'Daily nap(s)'),
          napTimes: text(b, 'Nap Times'),
          hairAppointments: text(b, 'Hair appointment(s)'),
          earlierPhotoUrl: url(b, 'Earlier Photo of Resident') || null,
        }
      : null,
    info: i ? { religion: text(i, 'Religion'), hospital: text(i, 'Hospital'), maritalStatus: text(i, 'Marital Status'), placeOfBirth: text(i, 'Place of Birth'), languages: text(i, 'Languages Spoken'), ethnicity: text(i, 'Ethnicity') } : null,
    interests: interests.map((e) => ({
      item: text(e.data, 'Activity/Hobby/Interest Item'),
      importance: text(e.data, 'Degree of Importance'),
      frequency: text(e.data, 'Frequency'),
      needsHelp: yes(e.data, 'Assistance Needed'),
      help: text(e.data, 'Assistance - Specify'),
      withOthers: yes(e.data, 'Company'),
      comments: text(e.data, 'Comments'),
      inactive: yes(e.data, 'Inactive'),
    })),
    food: foodRow
      ? {
          date: day(foodRow, 'Date'),
          diet: text(foodRow, 'Diet'),
          requests: [text(foodRow, 'Special Food Requests'), text(foodRow, 'Special Breakfast Request'), text(foodRow, 'Special Lunch Request'), text(foodRow, 'Special Dinner Request')],
          allergies: [text(foodRow, 'Food Allergies/Intolerance'), text(foodRow, 'Food Allergies/Intolerances - Other'), text(foodRow, 'Current Food and Environmental Allergies')],
          portion: text(foodRow, 'Portion Size'),
          likes: labelled(foodRow, [
            ['Dairy', 'Dairy - Text'],
            ['Meat', 'Meat - Text'],
            ['Fish', 'Fish - Text'],
            ['Soups', 'Soups - Text'],
            ['Vegetables and starches', 'Vegetables/Starches - Text'],
            ['Cereals', 'Cereals - Text'],
            ['Bread', 'Bread - Text'],
            ['Fruits', 'Fruits - Text'],
            ['Juices', 'Juices - Text'],
            ['Desserts', 'Desserts - Text'],
            ['Breakfast drinks', 'Beverages - Breakfast - Text'],
            ['Lunch drinks', 'Beverages - Lunch - Text'],
            ['Dinner drinks', 'Beverages - Dinner - Text'],
          ]),
        }
      : null,
    insurance: insRow
      ? {
          slots: [
            slot('Primary', insRow, 'Insurance Company', 'Policy/Identification Number', 'Subscriber/Group Number', 'Insurance Effective Date', 'Insurance link'),
            slot('Secondary', insRow, 'sec Insurance Company', 'sec Policy/Identification Number', 'sec Subscriber/Group Number', 'sec Insurance Effective Date', 'sec Insurance link'),
            slot('Prescription', insRow, 'Prescript Ins Co', 'Policy/ID #', 'Subscr/Group #', 'Prescription Effective Date', 'Pres link'),
          ],
          medicare: text(insRow, 'Medicare #'),
          medicaid: text(insRow, 'Medicaid #'),
          hasMedicaid: yes(insRow, 'Has Medicaid'),
          medCardUrl: url(insRow, 'Med card link') || null,
          rep: text(insRow, 'Insurance Rep'),
          repPhone: text(insRow, 'Insurance Rep Phone'),
        }
      : null,
    immunizations: immun.map((e) => ({ name: text(e.data, 'Immunization'), date: day(e.data, 'Date'), notes: text(e.data, 'Immunization Notes'), followUp: day(e.data, 'Follow-up Date'), url: url(e.data, 'Document') || null, by: e.by })),
    documents,
    timeline: {
      nursing: nursing.map((e) => ({ when: day(e.data, 'Date'), type: text(e.data, 'Note Type'), text: text(e.data, 'Nursing Notes'), by: e.by || text(e.data, 'Entered by') })),
      shift: shift.map((e) => ({ when: day(e.data, 'Note Date'), type: text(e.data, 'Note Type') || text(e.data, 'Note Type (old)'), title: text(e.data, 'Title'), text: text(e.data, 'Resident Note'), by: e.by })),
      incidents: incidents.map((e) => ({ when: day(e.data, 'Date/Time'), types: choices(named(e.data, 'Incident Type (Multi)')), description: text(e.data, 'Description of Incident'), by: e.by })),
      vitals: vitals.map((e) => ({ when: day(e.data, 'Date/Time Taken'), bp: text(e.data, 'Blood Pressure'), heartRate: text(e.data, 'Heart Rate'), temp: text(e.data, 'Temperature'), o2: text(e.data, 'O2 Sats'), resp: text(e.data, 'Respiratory Rate'), weight: text(e.data, 'Weight'), note: text(e.data, 'Observations'), by: e.by })),
      moves: discharge.map((e) => ({ when: day(e.data, 'Date'), type: text(e.data, 'Type Move/Trans'), by: e.by })),
      immunizations: immun.map((e) => ({ when: day(e.data, 'Date'), name: text(e.data, 'Immunization'), notes: text(e.data, 'Immunization Notes'), by: e.by })),
    },
    entries: [
      ...[
        [bio, f.bio.name],
        [info, f.info.name],
        [interests, f.interests.name],
        [food, f.food.name],
        [immun, f.immun.name],
        [ins, f.ins.name],
        [resDocs, f.resDocs.name],
      ].flatMap(([list, form]) => (list as Entry[]).map((e) => ({ id: e.id, form: form as string }))),
      ...audit.flatMap((list, n) => list.map((e) => ({ id: e.id, form: AUDIT_ONLY[n]!.name }))),
    ],
  }
}

function choices(field: Item | undefined): string[] {
  const v = field?.value
  if (!Array.isArray(v)) return []
  return v.map((x) => (x && typeof x === 'object' && 'displayName' in x ? clean(String((x as { displayName?: string }).displayName ?? '')) : '')).filter(Boolean)
}

// ---------- Recent changes: read on request, one history per entry ----------

interface HistoryResult {
  edges: Array<{ node: { at: string; kind: string; modifier: { displayName: string } | null; changes: Array<{ field?: { label: string }; before?: { valueAsString: string | null } | null; after?: { valueAsString: string | null } | null }> } }>
}

/** The saved versions of each entry, newest few. An entry the platform has no history for (older migrated rows) gives none. */
export async function fetchHistories(entries: Array<{ id: string; form: string }>, perEntry = 10): Promise<Array<{ form: string; nodes: HistoryNode[] }>> {
  if (entries.length === 0) return []
  const vars = entries.map((_, n) => `$i${n}: String!`).join(', ')
  const body = entries
    .map(
      (_, n) =>
        `h${n}: history(id: $i${n}, first: ${perEntry}) { edges { node { at kind modifier { displayName } changes { ... on FieldChange { field { label } before { valueAsString } after { valueAsString } } } } } }`,
    )
    .join('\n')
  const variables = Object.fromEntries(entries.map((e, n) => [`i${n}`, e.id]))
  const res = await gql<Record<string, HistoryResult | null>>(`query(${vars}) { ${body} }`, variables)
  return entries.map((e, n) => ({
    form: e.form,
    nodes: (res[`h${n}`]?.edges ?? []).map(({ node }) => ({
      at: node.at,
      kind: node.kind,
      by: node.modifier?.displayName ?? '',
      changes: node.changes.filter((c) => c.field).map((c) => ({ label: c.field!.label, before: c.before?.valueAsString ?? '', after: c.after?.valueAsString ?? '' })),
    })),
  }))
}
