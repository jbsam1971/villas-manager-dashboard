// Reads, for one resident, the facts behind People and legal, Care plan and Safety (the rules are in residentCare.ts).
// Small forms are read whole and matched to the resident by their record's base entry id (as residentFacts.ts does).
// The ADL form is huge (the platform writes one entry per care task per day, 48,000+ for one resident), so it is read
// for this resident only, by record, and only the first page.

import { fetchAllAsResponse } from './formRows.ts'
import { DEMO_UNIT_ID, resolveResidentRecordTopIds } from './rooms.ts'
import { gql } from './gql.ts'
import { getField, getOptionText, parseBooleanOrNull } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'
import { carePlanTasks, currentPlan, directivesFrom } from './residentCare.ts'
import type { BehaviorPlanLike, CareTask, Directive, FallInterventionLike, IncidentLike, ServicePlanLike, WanderingFacts } from './residentCare.ts'
import { latestBy } from './residentSummary.ts'

const G = '1000101__GID_'
const U = '1000101___'

const FORM = {
  servPlan: '1000001__FID_servPlan',
  adls: '1000001__FID_adls',
  behPlan: '1000001__FID_behPlan',
  nursing: '1000001__FID_nursingAssess',
  fallInt: '1000001__FID_fallInterventions',
  smoking: '1000001__GID_2086787',
  incident: '1000001__FID_incidentReport',
  indWork: '1000001__FID_indWork',
}

// Field ids checked against the sandbox's real rows on 2026-12-04 (the form tools list some newer fields under a second id; these are the ones that read).
const FIELDS = {
  servPlan: [`${G}2168079`, `${G}2265700`],
  adls: [`${G}2171033`, `${G}2171029`, `${U}2697352`],
  behPlan: [`${G}2657620`, `${G}2657621`, `${G}2657628`, `${G}2657629`, `${G}2657623`],
  nursing: [`${U}2164660`, `${G}2166414`],
  fallInt: [`${G}2673654`, `${G}2673655`, `${G}2673694`, `${G}2673695`, `${G}2673689`],
  smoking: [`${G}2666290`, `${G}2666530`],
  incident: [`${G}188642`, `${G}2708990`, `${G}188645`, `${U}222731`],
  indWork: [
    `${G}231237`, `${G}231238`, `${G}231239`, `${G}2019325`, // type
    `${U}194810`, `${U}229758`, `${U}231240`, `${U}2019351`, // signature
    `${U}229759`, `${U}229760`, `${U}231241`, `${U}2019352`, // dated
    `${U}2020407`, `${U}2020408`, `${U}2020409`, `${U}2020410`, // document link
  ],
}

type Item = FormEntryDataItem & { valueAsUrl?: string | null }
interface Row {
  formEntry: { record: { baseEntry: { topId: string } }; data: Item[] }
}

const QUERY = `
  query($formId: String!, $unitId: String, $recordId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, recordId: $recordId, start: $start, count: 100) {
      totalSize
      rows { formEntry { record { baseEntry { topId } } data(fields: $fields) { name value valueAsString ... on RelateDocumentLinkFieldData { valueAsUrl } } } }
    }
  }
`

const read = async (formId: string, fields: string[], mine: string): Promise<Item[][]> => {
  const res = await fetchAllAsResponse<Row>(QUERY, { formId, unitId: DEMO_UNIT_ID, recordId: null, fields })
  return res.formEntries.rows.filter((r) => r.formEntry.record.baseEntry.topId === mine).map((r) => r.formEntry.data)
}

/** The first page of one resident's ADL entries, scoped by record so the huge form is never scanned. */
const readAdls = async (recordId: string): Promise<Item[][]> => {
  const r = await gql<{ formEntries: { rows: Row[] } }>(QUERY, { formId: FORM.adls, unitId: null, recordId, fields: FIELDS.adls, start: 0 })
  return r.formEntries.rows.map((x) => x.formEntry.data)
}

// Names on the platform are not consistently capitalised ("AD Sig 1", "AD sig 3"), so these are matched without regard to case.
const named = (d: Item[], ...names: string[]): Item | undefined => {
  const wanted = names.map((n) => n.toLowerCase())
  return d.find((x) => wanted.includes(x.name.toLowerCase()))
}
const text = (d: Item[], ...names: string[]): string => getOptionText(named(d, ...names)) ?? ''
const day = (d: Item[], ...names: string[]): string | null => named(d, ...names)?.valueAsString || null
const has = (f: Item | undefined): boolean => !!f && f.value !== null && f.value !== undefined && f.value !== '' && !(Array.isArray(f.value) && f.value.length === 0) && (f.valueAsString ?? '') !== ''

function choices(field: Item | undefined): string[] {
  const v = field?.value
  if (!Array.isArray(v)) return []
  return v.map((x) => (x && typeof x === 'object' && 'displayName' in x ? String((x as { displayName?: string }).displayName ?? '') : '')).filter(Boolean)
}

export interface CareFacts {
  /** The newest service plan: when made, when it is next reviewed. Null when none is on file. */
  plan: (ServicePlanLike & { count: number }) | null
  tasks: CareTask[]
  directives: Directive[]
  behaviors: BehaviorPlanLike[]
  wandering: WanderingFacts | null
  fallInterventions: FallInterventionLike[]
  smoking: { evaluatedOn: string | null; smokesSafely: boolean | null } | null
  incidents: Array<IncidentLike & { types: string[] }>
}

/** Everything the Care plan, Safety and legal parts need for one resident (the id the app routes by: the worksheet row). */
export async function fetchCareFacts(residentTopId: string, recordId: string | null): Promise<CareFacts> {
  const resolved = (await resolveResidentRecordTopIds([residentTopId])).get(residentTopId) ?? residentTopId
  const [plans, adls, behaviors, nursing, fallInt, smoking, incidents, work] = await Promise.all([
    read(FORM.servPlan, FIELDS.servPlan, resolved),
    recordId ? readAdls(recordId) : Promise.resolve([] as Item[][]),
    read(FORM.behPlan, FIELDS.behPlan, resolved),
    read(FORM.nursing, FIELDS.nursing, resolved),
    read(FORM.fallInt, FIELDS.fallInt, resolved),
    read(FORM.smoking, FIELDS.smoking, resolved),
    read(FORM.incident, FIELDS.incident, resolved),
    read(FORM.indWork, FIELDS.indWork, resolved),
  ])

  const planRows = plans.map((d) => ({ planDate: day(d, 'Plan Date'), nextReview: day(d, 'Next Review Date') }))
  const current = currentPlan(planRows)

  const w = work[0]
  const slots = [1, 2, 3, 4].map((n) => ({
    type: w ? text(w, `AD Type ${n}`) || null : null,
    signed: w ? has(named(w, `AD Sig ${n}`)) : false,
    dated: w ? day(w, `AD Dated ${n}`) : null,
    url: w ? (named(w, `Adv Dir ${n}`)?.valueAsUrl ?? null) : null,
  }))

  const lastNursing = latestBy(nursing, (d) => day(d, 'Assessment Date'))
  const lastSmoking = latestBy(smoking, (d) => day(d, 'Evaluation Date'))

  return {
    plan: current ? { ...current, count: planRows.length } : null,
    tasks: carePlanTasks(adls.map((d) => ({ service: text(d, 'Service Name') || null, category: text(d, 'Category') || null, assistance: text(d, 'LOA Text') || null }))),
    directives: directivesFrom(slots),
    behaviors: behaviors.map((d) => ({
      behavior: text(d, 'Behavior'),
      startedOn: day(d, 'Date'),
      nextReview: day(d, 'Next Review Date'),
      discontinued: has(named(d, 'Discontinue Behavior')),
      details: text(d, 'Details'),
    })),
    wandering: lastNursing ? { assessedOn: day(lastNursing, 'Assessment Date'), markedNoProblems: parseBooleanOrNull(getField(lastNursing, 'No Wandering Problems')?.value) === true } : null,
    fallInterventions: fallInt.map((d) => ({
      initiated: day(d, 'Date Initiated'),
      intervention: text(d, 'Intervention'),
      effective: parseBooleanOrNull(named(d, 'Effective?')?.value),
      followUpRequired: parseBooleanOrNull(named(d, 'Follow-up Required')?.value),
      reviewedOn: day(d, 'Date Intervention Reviewed'),
    })),
    smoking: lastSmoking ? { evaluatedOn: day(lastSmoking, 'Evaluation Date'), smokesSafely: parseBooleanOrNull(named(lastSmoking, 'Resident smokes safely.')?.value) } : null,
    incidents: incidents.map((d) => ({
      when: day(d, 'Date/Time'),
      types: choices(named(d, 'Incident Type (Multi)')),
      description: text(d, 'Description of Incident'),
      familyNotified: day(d, 'Family Called'),
    })),
  }
}
