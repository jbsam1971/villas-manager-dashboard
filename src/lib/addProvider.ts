// Adding a new provider (doctor, pharmacy, therapist, ...) — the choices, the checks and the values that get saved
// (tested in tests/addProvider.test.ts).
//
// A provider is one platform record of type Provider. Its base entry holds the name and email, its Provider Information entry
// holds the type, NPI/DEA numbers and Status (yes = active), and its Contact Information entry holds the practice and phones.
// Nothing here talks to the platform; the saving is in providerCreateData.ts.

const P = '1000101___'
const G = '1000101__GID_'
const O = (n: number) => `1000013___${n}`

export const PROVIDER_TYPE = '1000003___131965'

/** Provider Type list (the current, non-obsolete options) with their option ids. */
export const PROVIDER_TYPES: Array<{ name: string; id: string }> = [
  { name: 'Admitting physician', id: O(669715) },
  { name: 'Attending physician', id: O(669716) },
  { name: 'Audiologist', id: O(374136) },
  { name: 'Cardiologist', id: O(701993) },
  { name: 'Chiropractor', id: O(374138) },
  { name: 'Dentist', id: O(374134) },
  { name: 'Dermatologist', id: O(701995) },
  { name: 'Home Health', id: O(976183) },
  { name: 'Hospice', id: O(976184) },
  { name: 'Neurologist', id: O(702002) },
  { name: 'Nurse Practitioner', id: O(669717) },
  { name: 'Optometrist/Ophthalmologist', id: O(374135) },
  { name: 'Orthopedic', id: O(669718) },
  { name: 'Pharmacy', id: O(669713) },
  { name: 'Physical therapist', id: O(669719) },
  { name: 'Physician or Specialist', id: O(374133) },
  { name: "Physician's Assistant", id: O(669720) },
  { name: 'Podiatrist', id: O(669721) },
  { name: 'Primary care MD', id: O(669714) },
  { name: 'Psychiatrist', id: O(799750) },
  { name: 'Urologist', id: O(669722) },
]

export interface NewProvider {
  firstName: string
  lastName: string
  providerType: string
  /** Practice, clinic or pharmacy name. */
  organization: string
  npi: string
  dea: string
  email: string
  workPhone: string
  cellPhone: string
  fax: string
  address: string
  city: string
  state: string
  zip: string
  /** Select to add someone whose name matches a provider already on file. */
  allowDuplicate: boolean
}

export const BLANK_PROVIDER: NewProvider = {
  firstName: '',
  lastName: '',
  providerType: '',
  organization: '',
  npi: '',
  dea: '',
  email: '',
  workPhone: '',
  cellPhone: '',
  fax: '',
  address: '',
  city: '',
  state: '',
  zip: '',
  allowDuplicate: false,
}

/** The platform's record name for a provider: "Last, First". */
export const recordName = (p: Pick<NewProvider, 'firstName' | 'lastName'>): string => `${p.lastName.trim()}, ${p.firstName.trim()}`

const digits = (s: string): string => s.replace(/\D/g, '')

/** "4065550123" or "406-555-0123" -> "(406) 555-0123"; anything else is returned as typed. */
export function formatPhone(s: string): string {
  const d = digits(s)
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d
  return ten.length === 10 ? `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}` : s.trim()
}

const validPhone = (s: string): boolean => {
  const d = digits(s)
  return d.length === 10 || (d.length === 11 && d.startsWith('1'))
}

export type ProviderErrors = Partial<Record<keyof NewProvider, string>>

/** What is wrong with the form, field by field. `existingNames` are record names ("Last, First") already on file. */
export function validateNewProvider(p: NewProvider, existingNames: string[]): ProviderErrors {
  const e: ProviderErrors = {}
  if (!p.firstName.trim()) e.firstName = 'Enter a first name (or "Dr" for a practice or pharmacy).'
  if (!p.lastName.trim()) e.lastName = 'Enter a last name or the practice name.'
  if (!PROVIDER_TYPES.some((t) => t.name === p.providerType)) e.providerType = 'Choose a provider type.'
  if (p.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim())) e.email = 'That does not look like an email address.'
  if (p.npi.trim() && !/^\d{10}$/.test(p.npi.trim())) e.npi = 'An NPI number has 10 digits.'
  if (p.dea.trim() && !/^[A-Za-z]{2}\d{7}$/.test(p.dea.trim())) e.dea = 'A DEA number is two letters then seven digits, for example AB1234567.'
  for (const k of ['workPhone', 'cellPhone', 'fax'] as const) if (p[k].trim() && !validPhone(p[k])) e[k] = 'Enter a 10-digit number.'
  if (p.zip.trim() && !/^\d{5}(-\d{4})?$/.test(p.zip.trim())) e.zip = 'Enter a 5-digit zip code.'
  if (p.state.trim() && !/^[A-Za-z]{2}$/.test(p.state.trim())) e.state = 'Use the 2-letter state, for example MT.'
  if (!e.firstName && !e.lastName && !p.allowDuplicate && existingNames.some((n) => n.trim().toLowerCase() === recordName(p).toLowerCase())) {
    e.allowDuplicate = `${p.firstName.trim()} ${p.lastName.trim()} is already on the provider list. If this is a different provider, select the box to add them anyway.`
  }
  return e
}

/** The createRecord input: a Provider record in the unit, named "Last, First", with the name and email on its base entry. */
export function providerRecordInput(p: NewProvider, unitId: string) {
  const values: Record<string, string> = { [`${P}185143`]: p.firstName.trim(), [`${P}185144`]: p.lastName.trim() }
  if (p.email.trim()) values[`${P}185146`] = p.email.trim()
  return {
    entityType: '1000003__FID_individualRecordType',
    categories: [{ topId: PROVIDER_TYPE }],
    parents: [{ topId: unitId }],
    displayName: recordName(p),
    fieldValues: values,
  }
}

/** The Status field on Provider Information: yes = active provider, no = former. */
export const STATUS_FIELD = `${G}2214074`

/** The Provider Information values: active, the type (by option id) and the numbers. */
export function providerInfoValues(p: NewProvider): Record<string, unknown> {
  const v: Record<string, unknown> = {
    [STATUS_FIELD]: true,
    [`${G}240942`]: PROVIDER_TYPES.find((t) => t.name === p.providerType)?.id,
  }
  if (p.npi.trim()) v[`${P}2421642`] = p.npi.trim()
  if (p.dea.trim()) v[`${P}2421667`] = p.dea.trim().toUpperCase()
  return v
}

/** The Contact Information values (work details), only what was filled in. */
export function providerContactValues(p: NewProvider): Record<string, unknown> {
  const v: Record<string, unknown> = {}
  if (p.organization.trim()) v[`${G}185191`] = p.organization.trim()
  if (p.workPhone.trim()) v[`${G}185196`] = formatPhone(p.workPhone)
  if (p.cellPhone.trim()) v[`${G}185189`] = formatPhone(p.cellPhone)
  if (p.fax.trim()) v[`${G}185197`] = formatPhone(p.fax)
  if (p.address.trim()) v[`${G}185192`] = p.address.trim()
  if (p.city.trim()) v[`${G}185193`] = p.city.trim()
  if (p.state.trim()) v[`${G}185194`] = p.state.trim().toUpperCase()
  if (p.zip.trim()) v[`${G}185195`] = p.zip.trim()
  return v
}
