// Adding a new staff member — the choices, the checks and the values that get saved (tested in tests/addStaff.test.ts).
//
// A staff member is one platform record: its base form entry holds the name and email, and a single Employment Information
// entry holds the job details. The saving itself is in staffCreateData.ts; nothing here talks to the platform.

const P = '1000101___'
const O = (n: number) => `1000013___${n}`

/** Job Position list (Employment Info), with each option's id. */
export const POSITIONS: Array<{ name: string; id: string }> = [
  { name: 'Business Office Manager', id: O(614485) },
  { name: 'Caregiver', id: O(720140) },
  { name: 'Charge Nurse', id: O(628421) },
  { name: 'Chef/Cook', id: O(614493) },
  { name: 'CMA', id: O(1314066) },
  { name: 'CNA', id: O(614484) },
  { name: 'Director of Nursing', id: O(628422) },
  { name: 'Executive Director', id: O(614480) },
  { name: 'Food Services Director', id: O(614492) },
  { name: 'Housekeeper', id: O(614490) },
  { name: 'Housekeeping Supervisor', id: O(614491) },
  { name: 'LPN', id: O(1314052) },
  { name: 'Maintenance Director', id: O(614488) },
  { name: 'Maintenance Staff', id: O(614489) },
  { name: 'Marketing Director', id: O(614481) },
  { name: 'Marketing Staff', id: O(614482) },
  { name: 'Med-Tech', id: O(720141) },
  { name: 'Nursing Staff', id: O(628420) },
  { name: 'Program Assistant', id: O(614487) },
  { name: 'Program Director', id: O(614486) },
  { name: 'Receptionist', id: O(614495) },
  { name: 'RN', id: O(1314067) },
  { name: 'Waitstaff', id: O(614494) },
  { name: 'Wellness Director', id: O(614483) },
]

/** Employment Type is a text field with a fixed set of choices: the label itself is saved. */
export const EMPLOYMENT_TYPES = ['Full-Time', 'Part-Time', 'PRN', 'Float', 'Agency', 'Contract']

export const FLSA_CHOICES: Array<{ label: string; id: string }> = [
  { label: 'Non-exempt (paid overtime)', id: O(1313988) },
  { label: 'Exempt (salaried)', id: O(1313989) },
]

/** Staff Status "Active" (a new person starts active). */
export const STATUS_ACTIVE = O(1313984)

export interface NewStaff {
  firstName: string
  lastName: string
  email: string
  mobilePhone: string
  position: string
  employmentType: string
  /** 'YYYY-MM-DD' */
  hireDate: string
  /** Dollars per hour as typed, e.g. "22" or "22.50". */
  hourlyRate: string
  flsa: string
  department: string
  supervisor: string
  payrollId: string
  onSchedule: boolean
  emergencyName: string
  emergencyRelationship: string
  emergencyPhone: string
  /** Select to add someone whose name matches an existing staff member. */
  allowDuplicate: boolean
}

export const BLANK_STAFF: NewStaff = {
  firstName: '',
  lastName: '',
  email: '',
  mobilePhone: '',
  position: '',
  employmentType: 'Full-Time',
  hireDate: '',
  hourlyRate: '',
  flsa: FLSA_CHOICES[0].label,
  department: '',
  supervisor: '',
  payrollId: '',
  onSchedule: true,
  emergencyName: '',
  emergencyRelationship: '',
  emergencyPhone: '',
  allowDuplicate: false,
}

const fullName = (s: Pick<NewStaff, 'firstName' | 'lastName'>): string => `${s.firstName.trim()} ${s.lastName.trim()}`.replace(/\s+/g, ' ').trim()

const digits = (s: string): string => s.replace(/\D/g, '')

/** "4065550123" or "406-555-0123" -> "(406) 555-0123"; anything else is returned as typed (and fails validation). */
export function formatPhone(s: string): string {
  const d = digits(s)
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d
  return ten.length === 10 ? `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}` : s.trim()
}

const validPhone = (s: string): boolean => {
  const d = digits(s)
  return d.length === 10 || (d.length === 11 && d.startsWith('1'))
}

const validDate = (iso: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const t = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso
}

export type StaffErrors = Partial<Record<keyof NewStaff, string>>

/** What is wrong with the form, field by field. An empty object means it can be saved. `existingNames` are the full names already on file. */
export function validateNewStaff(s: NewStaff, existingNames: string[]): StaffErrors {
  const e: StaffErrors = {}
  if (!s.firstName.trim()) e.firstName = 'Enter a first name.'
  if (!s.lastName.trim()) e.lastName = 'Enter a last name.'
  if (s.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email.trim())) e.email = 'That does not look like an email address.'
  if (s.mobilePhone.trim() && !validPhone(s.mobilePhone)) e.mobilePhone = 'Enter a 10-digit phone number.'
  if (!POSITIONS.some((p) => p.name === s.position)) e.position = 'Choose a position.'
  if (!EMPLOYMENT_TYPES.includes(s.employmentType)) e.employmentType = 'Choose an employment type.'
  if (!s.hireDate) e.hireDate = 'Enter the hire date.'
  else if (!validDate(s.hireDate)) e.hireDate = 'That date is not valid.'
  if (s.hourlyRate.trim()) {
    const n = Number(s.hourlyRate.replace(/[$,\s]/g, ''))
    if (!Number.isFinite(n) || n < 0 || n > 500) e.hourlyRate = 'Enter the hourly rate in dollars, for example 22.50.'
  }
  if (s.emergencyPhone.trim() && !validPhone(s.emergencyPhone)) e.emergencyPhone = 'Enter a 10-digit phone number.'
  if (!e.firstName && !e.lastName && !s.allowDuplicate && existingNames.some((n) => n.trim().toLowerCase() === fullName(s).toLowerCase())) {
    e.allowDuplicate = `${fullName(s)} is already on the staff list. If this is a different person, select the box to add them anyway.`
  }
  return e
}

/** 'YYYY-MM-DD' -> the platform's 'MM/DD/YYYY'. */
export const usDate = (iso: string): string => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`

/** "22" -> "$22.00" (the platform refuses a money value without the dollar sign). */
export function usMoney(s: string): string {
  return `$${Number(s.replace(/[$,\s]/g, '')).toFixed(2)}`
}

/** The createRecord input: the record's name and email on its base form entry. */
export function recordInput(s: NewStaff, unitId: string) {
  const values: Record<string, string> = { [`${P}185143`]: s.firstName.trim(), [`${P}185144`]: s.lastName.trim() }
  if (s.email.trim()) values[`${P}185146`] = s.email.trim()
  return {
    entityType: '1000003__FID_individualRecordType',
    categories: [{ topId: '1000003__FID_staff' }],
    parents: [{ topId: unitId }],
    displayName: fullName(s),
    fieldValues: values,
  }
}

/** The Employment Information values for the new person (dropdowns by option id, dates MM/DD/YYYY, money with a dollar sign). */
export function employmentValues(s: NewStaff): Record<string, unknown> {
  const v: Record<string, unknown> = {
    [`${P}185205`]: s.employmentType,
    [`${P}2061481`]: POSITIONS.find((p) => p.name === s.position)?.id,
    [`${P}185206`]: usDate(s.hireDate),
    [`${P}3758670`]: STATUS_ACTIVE,
    [`${P}2109068`]: s.onSchedule,
  }
  if (s.hourlyRate.trim()) v[`${P}185212`] = usMoney(s.hourlyRate)
  const flsa = FLSA_CHOICES.find((f) => f.label === s.flsa)
  if (flsa) v[`${P}3758671`] = flsa.id
  if (s.department.trim()) v[`${P}3758672`] = s.department.trim()
  if (s.supervisor.trim()) v[`${P}3758673`] = s.supervisor.trim()
  if (s.payrollId.trim()) v[`${P}3758674`] = s.payrollId.trim()
  if (s.mobilePhone.trim()) v[`${P}3759429`] = formatPhone(s.mobilePhone)
  if (s.emergencyName.trim()) v[`${P}3758681`] = s.emergencyName.trim()
  if (s.emergencyRelationship.trim()) v[`${P}3758682`] = s.emergencyRelationship.trim()
  if (s.emergencyPhone.trim()) v[`${P}3758683`] = formatPhone(s.emergencyPhone)
  return v
}
