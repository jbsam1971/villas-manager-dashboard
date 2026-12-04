// Reads, for one resident, the facts behind the safety banner and at-a-glance summary (the rules are in residentSummary.ts).
// Same method as residentProfile.ts: one read per form, rows matched to the resident by their record's base entry id.

import { fetchAllAsResponse } from './formRows.ts'
import { DEMO_UNIT_ID, resolveResidentRecordTopIds } from './rooms.ts'
import { getField, getOptionText, parseBooleanOrNull } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'
import { codeStatusFrom, fallsFrom, latestBy, pickProfilePhoto } from './residentSummary.ts'
import type { CodeStatusFacts, DietFacts, FallFacts, PhotoEntry } from './residentSummary.ts'

const G = '1000101__GID_'
const U = '1000101___'

const FORM = {
  photos: '1000001__FID_photos',
  fall: '1000001__FID_fallRisk',
  incident: '1000001__FID_incidentReport',
  nutrition: '1000001__FID_nutritionalEval',
  clientInfo: '1000001__FID_clientInfo',
  indWork: '1000001__FID_indWork',
  tempWarn: '1000001__FID_tempWarn',
  insurance: '1000001__FID_insurance',
}

// Field ids checked against the sandbox's real rows on 2026-12-04.
const FIELDS = {
  photos: [`${U}231300`, `${U}2029660`, `${U}231312`, `${U}231396`], // title, photo, date, display
  fall: [`${G}2666317`, `${G}2703654`, `${G}2681841`], // assessment date, total score, level
  incident: [`${G}188642`, `${G}2708990`], // date and time, types
  nutrition: [`${G}2666710`, `${G}2673306`, `${G}2666812`], // assessment date, current diet order, swallowing ability
  clientInfo: [`${G}229762`, `${G}194401`, `${G}194402`, `${G}190718`], // hospice, power of attorney, its phone, hospital
  indWork: [`${G}248241`], // code status
  tempWarn: [`${U}2149443`], // antibiotic-resistant infection
  insurance: [`${G}186801`], // insurance company
}

const QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { record { baseEntry { topId } } data(fields: $fields) { name value valueAsString } } }
    }
  }
`

// The picture's web address comes from the document-link field's own type.
const PHOTO_QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { record { baseEntry { topId } } data(fields: $fields) { name value valueAsString ... on RelateDocumentLinkFieldData { valueAsUrl } } } }
    }
  }
`

type Item = FormEntryDataItem & { valueAsUrl?: string | null }

interface Row {
  formEntry: { record: { baseEntry: { topId: string } }; data: Item[] }
}

const read = async (query: string, formId: string, fields: string[], mine: string): Promise<Item[][]> => {
  const res = await fetchAllAsResponse<Row>(query, { formId, unitId: DEMO_UNIT_ID, fields })
  return res.formEntries.rows.filter((r) => r.formEntry.record.baseEntry.topId === mine).map((r) => r.formEntry.data)
}

const text = (d: Item[], name: string): string => getOptionText(getField(d, name)) ?? ''

/** The names chosen in a multiple-choice field ("Fall", "Resident Injury"). */
function choices(field: Item | undefined): string[] {
  const v = field?.value
  if (!Array.isArray(v)) return []
  return v.map((x) => (x && typeof x === 'object' && 'displayName' in x ? String((x as { displayName?: string }).displayName ?? '') : '')).filter(Boolean)
}

export interface ResidentFacts {
  photoUrl: string | null
  fall: FallFacts | null
  diet: DietFacts | null
  codeStatus: CodeStatusFacts | null
  hospiceAgency: string
  resistantInfection: boolean
  hospital: string
  powerOfAttorney: { name: string; phone: string } | null
  insuranceCompany: string
}

/** Everything the banner and summary need for one resident (the id the app routes by: the worksheet row). */
export async function fetchResidentFacts(residentTopId: string, today: string): Promise<ResidentFacts> {
  const resolved = (await resolveResidentRecordTopIds([residentTopId])).get(residentTopId) ?? residentTopId
  const [photos, fall, incidents, nutrition, info, work, warn, insurance] = await Promise.all([
    read(PHOTO_QUERY, FORM.photos, FIELDS.photos, resolved),
    read(QUERY, FORM.fall, FIELDS.fall, resolved),
    read(QUERY, FORM.incident, FIELDS.incident, resolved),
    read(QUERY, FORM.nutrition, FIELDS.nutrition, resolved),
    read(QUERY, FORM.clientInfo, FIELDS.clientInfo, resolved),
    read(QUERY, FORM.indWork, FIELDS.indWork, resolved),
    read(QUERY, FORM.tempWarn, FIELDS.tempWarn, resolved),
    read(QUERY, FORM.insurance, FIELDS.insurance, resolved),
  ])

  const photoEntries: PhotoEntry[] = photos.map((d) => ({
    title: text(d, 'Title'),
    date: getField(d, 'Date')?.valueAsString ?? '',
    display: parseBooleanOrNull(getField(d, 'Display')?.value) === true,
    url: d.find((x) => x.name === 'Photo')?.valueAsUrl ?? '',
  }))

  const assessment = latestBy(fall, (d) => getField(d, 'Assessment Date')?.valueAsString ?? null)
  const falls = fallsFrom(
    incidents.map((d) => ({ when: getField(d, 'Date/Time')?.valueAsString ?? null, types: choices(getField(d, 'Incident Type (Multi)')) })),
    today,
  )
  const score = assessment ? Number(getField(assessment, 'Total Score')?.valueAsString) : NaN
  const fallFacts: FallFacts | null =
    assessment || falls.recentFalls > 0
      ? {
          assessedOn: assessment ? (getField(assessment, 'Assessment Date')?.valueAsString ?? null) : null,
          score: Number.isFinite(score) ? score : null,
          level: assessment ? text(assessment, 'Fall Risk Score Key') || null : null,
          ...falls,
        }
      : null

  const nutri = latestBy(nutrition, (d) => getField(d, 'Assessment Date')?.valueAsString ?? null)
  const diet: DietFacts | null = nutri
    ? { order: text(nutri, 'Current Diet Order'), assessedOn: getField(nutri, 'Assessment Date')?.valueAsString ?? null, swallowing: parseBooleanOrNull(getField(nutri, 'Swallowing ability')?.value) }
    : null

  const i = info[0]
  const poaName = i ? text(i, 'PoA') : ''
  return {
    photoUrl: pickProfilePhoto(photoEntries)?.url ?? null,
    fall: fallFacts,
    diet,
    codeStatus: codeStatusFrom(work[0] ? parseBooleanOrNull(getField(work[0], 'Code Status')?.value) : null),
    hospiceAgency: i ? text(i, 'Hospice') : '',
    resistantInfection: warn[0] ? parseBooleanOrNull(getField(warn[0], 'Antibiotic-resistant infection?')?.value) === true : false,
    hospital: i ? text(i, 'Hospital') : '',
    powerOfAttorney: poaName ? { name: poaName, phone: i ? text(i, 'Phone') : '' } : null,
    insuranceCompany: insurance[0] ? text(insurance[0], 'Insurance Company') : '',
  }
}
