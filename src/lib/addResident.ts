// Adding a new resident — the checks and the values that get saved (tested in tests/addResident.test.ts).
//
// A resident is one platform record that becomes a Resident when its Admission is added. Its base entry holds the name, a Resident Information entry holds
// birth date, gender and the like, and an Admissions entry records the move-in. Nothing here talks to the platform; the
// saving is in residentCreateData.ts.

const P = '1000101___'
const G = '1000101__GID_'

/**
 * New people are created as a Lead. Adding their Admission entry is what makes BlueStep give them the Resident type (creating a
 * record as a Resident directly is refused when the admission is added: "already admitted").
 */
export const LEAD_TYPE = '1000003__FID_Lead'

/** Gender list option ids. */
export const GENDERS: Array<{ label: string; id: string }> = [
  { label: 'Female', id: '1000013___340077' },
  { label: 'Male', id: '1000013___340076' },
]

/** Admission Type "Admission" (the other types are Re-Admission and Pending Resident). */
export const ADMISSION_TYPE_ADMISSION = '1000013___672273'

export const MARITAL_STATUSES = ['', 'Single', 'Married', 'Widowed', 'Divorced', 'Separated', 'Partnered']

export interface NewResident {
  firstName: string
  lastName: string
  /** 'YYYY-MM-DD' or '' */
  birthDate: string
  gender: string
  maritalStatus: string
  religion: string
  hospital: string
  /** 'YYYY-MM-DD' */
  admissionDate: string
  /** 'HH:MM' (24 hour) */
  admissionTime: string
  /** Select to add someone whose name matches a resident already on file. */
  allowDuplicate: boolean
}

export const BLANK_RESIDENT: NewResident = {
  firstName: '',
  lastName: '',
  birthDate: '',
  gender: '',
  maritalStatus: '',
  religion: '',
  hospital: '',
  admissionDate: '',
  admissionTime: '12:00',
  allowDuplicate: false,
}

/** The platform's record name for a resident: "Last, First". */
export const recordName = (r: Pick<NewResident, 'firstName' | 'lastName'>): string => `${r.lastName.trim()}, ${r.firstName.trim()}`

/** "Doe, John" -> "John Doe" (a name with no comma is returned as is). */
export function plainName(recordDisplayName: string): string {
  const i = recordDisplayName.indexOf(',')
  if (i < 0) return recordDisplayName.trim()
  return `${recordDisplayName.slice(i + 1).trim()} ${recordDisplayName.slice(0, i).trim()}`.trim()
}

const validDate = (iso: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const t = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso
}
const validTime = (t: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)

export type ResidentErrors = Partial<Record<keyof NewResident, string>>

/** What is wrong with the form, field by field. `existingNames` are record names ("Last, First") already on file. `today` is 'YYYY-MM-DD'. */
export function validateNewResident(r: NewResident, existingNames: string[], today: string): ResidentErrors {
  const e: ResidentErrors = {}
  if (!r.firstName.trim()) e.firstName = 'Enter a first name.'
  if (!r.lastName.trim()) e.lastName = 'Enter a last name.'
  if (r.birthDate) {
    if (!validDate(r.birthDate)) e.birthDate = 'That date is not valid.'
    else if (r.birthDate > today) e.birthDate = 'The birth date cannot be in the future.'
  }
  if (r.gender && !GENDERS.some((g) => g.label === r.gender)) e.gender = 'Choose from the list.'
  if (!r.admissionDate) e.admissionDate = 'Enter the move-in date.'
  else if (!validDate(r.admissionDate)) e.admissionDate = 'That date is not valid.'
  else if (r.birthDate && validDate(r.birthDate) && r.admissionDate < r.birthDate) e.admissionDate = 'The move-in date cannot be before the birth date.'
  if (!validTime(r.admissionTime)) e.admissionTime = 'Enter a time.'
  if (!e.firstName && !e.lastName && !r.allowDuplicate && existingNames.some((n) => n.trim().toLowerCase() === recordName(r).toLowerCase())) {
    e.allowDuplicate = `${r.firstName.trim()} ${r.lastName.trim()} is already on the resident list. If this is a different person, select the box to add them anyway.`
  }
  return e
}

/** 'YYYY-MM-DD' -> 'MM/DD/YYYY'. */
export const usDate = (iso: string): string => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`

/** ('2026-12-03', '14:05') -> '12/03/2026 2:05PM', the platform's date-time format. */
export function usDateTime(iso: string, hhmm: string): string {
  const h = Number(hhmm.slice(0, 2))
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${usDate(iso)} ${h12}:${hhmm.slice(3, 5)}${h >= 12 ? 'PM' : 'AM'}`
}

/** The createRecord input: a new record (a Lead until the admission is added) in the unit, named "Last, First", with the name on its base entry. */
export function residentRecordInput(r: NewResident, unitId: string) {
  return {
    entityType: '1000003__FID_individualRecordType',
    categories: [{ topId: LEAD_TYPE }],
    parents: [{ topId: unitId }],
    displayName: recordName(r),
    fieldValues: { [`${P}185143`]: r.firstName.trim(), [`${P}185144`]: r.lastName.trim() },
  }
}

/** The Resident Information values (only what was filled in). */
export function residentInfoValues(r: NewResident): Record<string, unknown> {
  const v: Record<string, unknown> = {}
  if (r.birthDate) v['1000101__SID_PERSONALINFO-BIRTHDATE'] = usDate(r.birthDate)
  const gender = GENDERS.find((g) => g.label === r.gender)
  if (gender) v[`${G}2820159`] = gender.id
  if (r.maritalStatus) v[`${G}186500`] = r.maritalStatus
  if (r.religion.trim()) v[`${G}186505`] = r.religion.trim()
  if (r.hospital.trim()) v[`${G}190718`] = r.hospital.trim()
  return v
}

/** The Admissions entry for the move-in. */
export function admissionValues(r: NewResident): Record<string, unknown> {
  return { [`${G}2203211`]: usDateTime(r.admissionDate, r.admissionTime), [`${G}2203232`]: ADMISSION_TYPE_ADMISSION }
}
