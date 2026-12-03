// Staff / HR data layer. Reads the Staff record's forms in Jen's Sandbox over
// `/gql` using the same one-`formEntries`-query-per-form pattern as
// lib/residentProfile.ts, joined client-side by `record.baseEntry.topId`.
//
// The Employment Information form (+ Name and E-mail) is the single system of
// record for an employee; Pay History, Job History, Availability, Exclusion
// Check, Certifications/Inservice, Timecard, Time Off Request and
// Performance/Goal Review are all multi-entry forms on the same Staff record.
// Community-wide setup forms (Pay Scale, Differentials, Setup: Certifications)
// live on the Community record.
//
// Access: the signed-in user needs the Human Resources group to read the
// staff forms. A section the user cannot read comes back as `{ ok: false }`
// rather than failing the whole page.

import { fetchAllPages } from './formRows.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { getOptionText, parseBooleanOrNull, parseMoneyOrNull } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'

// ---------------------------------------------------------------- form ids

const NAME_FORM = '1000001__FID_name'
const EMPLOYMENT_FORM = '1000001__FID_empInfo'
const PAY_HISTORY_FORM = '1000001__FID_payHistory'
const JOB_HISTORY_FORM = '1000001__FID_jobHistory'
const AVAILABILITY_FORM = '1000001__FID_availability'
const EXCLUSION_FORM = '1000001__FID_exclusionCheck'
const CERTIFICATIONS_FORM = '1000001__FID_certifications'
const TIMECARD_FORM = '1000001__FID_timecard'
const TIME_OFF_FORM = '1000001__FID_timeOffReq'
const PERFORMANCE_FORM = '1000001__FID_performReview'
const SCHEDULED_SHIFTS_FORM = '1000001__FID_schedShifts'
const SETUP_CERTS_FORM = '1000001__FID_setupCerts'
const PAY_SCALE_FORM = '1000001__FID_setupPayScale'
const DIFFERENTIALS_FORM = '1000001__FID_setupDifferentials'

// ---------------------------------------------------------------- field ids

const NAME_FIELDS = [
  '1000101___185143', // First Name
  '1000101___188698', // Preferred First Name
  '1000101___185144', // Last Name
  '1000101___185146', // Email
]

const EMPLOYMENT_FIELDS = [
  '1000101___185205', // Employment Type
  '1000101___2061481', // Position
  '1000101___185206', // Date Hired
  '1000101___196391', // Start Date
  '1000101___185207', // Last Day Of Employment
  '1000101___185208', // Rehire?
  '1000101___185209', // Employment Notes
  '1000101___185212', // Hourly Rate
  '1000101___185211', // Annual Salary
  '1000101___3588189', // Typical Weekly Hours
  '1000101___2109068', // Add to Staffing Schedule
  '1000101___3758670', // Staff Status
  '1000101___3758671', // FLSA Status
  '1000101___3758672', // Department
  '1000101___3758673', // Supervisor
  '1000101___3758674', // Payroll ID
  '1000101___3758675', // Languages Spoken
  '1000101___3758676', // Home Community
  '1000101___3758677', // Can Float to Other Communities
  '1000101___3758678', // Rehire Date
  '1000101___3758679', // Termination Reason
  '1000101___3758681', // Emergency Contact Name
  '1000101___3758682', // Emergency Contact Relationship
  '1000101___3758683', // Emergency Contact Phone
  '1000101___3758685', // OK to Send Text Messages
  '1000101___3758686', // Consent Source
  '1000101___3758687', // Consent Date
  '1000101___3759429', // Mobile Phone
]

const PAY_HISTORY_FIELDS = ['1000101___3758689', '1000101___3758690', '1000101___3758691', '1000101___3758692', '1000101___3758693']
const JOB_HISTORY_FIELDS = ['1000101___3758709', '1000101___3758710', '1000101___3758711', '1000101___3758712', '1000101___3758713', '1000101___3758714']
const AVAILABILITY_FIELDS = ['1000101___3758715', '1000101___3758716', '1000101___3758717', '1000101___3758718']
const EXCLUSION_FIELDS = ['1000101___3758719', '1000101___3758720', '1000101___3758721', '1000101___3758722']
const CERT_FIELDS = [
  '1000101___185160', // Certification/License/Permit
  '1000101___226728', // Certification or Training Type
  '1000101___226730', // Specify Other
  '1000101___185162', // Date Issued
  '1000101___185164', // Date Expires
  '1000101___226729', // Certification verified
]
const SETUP_CERT_FIELDS = ['1000101___2052620', '1000101___2052601'] // Position, Necessary certs
const PAY_SCALE_FIELDS = ['1000101___3758694', '1000101___3758695', '1000101___3758696', '1000101___3758697', '1000101___3758698', '1000101___3758699']
const DIFFERENTIAL_FIELDS = ['1000101___3758700', '1000101___3758701', '1000101___3758702', '1000101___3758703', '1000101___3758704', '1000101___3758705', '1000101___3758706']
const TIMECARD_FIELDS = [
  '1000101___2065364', // Date
  '1000101___2063423', // Scheduled Shift
  '1000101___188564', // Clock In
  '1000101___217078', // Start Override
  '1000101___217089', // Clock Out
  '1000101___217091', // End Override
  '1000101___186590', // Hours
  '1000101___2067427', // Differential
  '1000101___226318', // Notes
]
const TIME_OFF_FIELDS = ['1000101___313379', '1000101___313395', '1000101___313697', '1000101___313797', '1000101___313802', '1000101___313818']
const SHIFT_FIELDS = ['1000101___312815', '1000101___312777', '1000101___312816', '1000101___312817']

// ---------------------------------------------------------------- plumbing

interface Row {
  /** The form entry's own id and version (needed to save a change to it). */
  entryId: string
  entryVersion: number
  recordId: string
  /** The platform record's own id (what the schedule and PIN service use to identify a person); `recordId` is the base entry id used to join forms. */
  staffRecordId: string
  displayName: string
  data: FormEntryDataItem[]
}

interface RowsResponse {
  formEntries: {
    rows: Array<{
      formEntry: {
        id: string
        rowVersion: number
        displayName: string
        record: { id: string; baseEntry: { topId: string } } | null
        data: FormEntryDataItem[]
      }
    }>
  }
}
type StaffRowResult = RowsResponse['formEntries']['rows'][number]

const ROWS_QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows {
        formEntry {
          id
          rowVersion
          displayName
          record { id baseEntry { topId } }
          data(fields: $fields) { name value valueAsString }
        }
      }
    }
  }
`

async function fetchRows(formId: string, fields: string[], unitId: string | null = DEMO_UNIT_ID): Promise<Row[]> {
  const rows = await fetchAllPages<StaffRowResult>(ROWS_QUERY, { formId, unitId, fields })
  return rows.map((r) => ({
    entryId: r.formEntry.id,
    entryVersion: r.formEntry.rowVersion,
    recordId: r.formEntry.record?.baseEntry.topId ?? '',
    staffRecordId: r.formEntry.record?.id ?? '',
    displayName: r.formEntry.displayName,
    data: r.formEntry.data,
  }))
}

/** Setup forms live on the Community record, which may sit above the demo unit: retry without a unit pin when the pinned read is empty. */
async function fetchSetupRows(formId: string, fields: string[]): Promise<Row[]> {
  const pinned = await fetchRows(formId, fields, DEMO_UNIT_ID)
  if (pinned.length > 0) return pinned
  return fetchRows(formId, fields, null)
}

function norm(s: string): string {
  return s
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** A field's reported `name` may be its label or its column name, so match either (normalised). */
function find(data: FormEntryDataItem[], ...names: string[]): FormEntryDataItem | undefined {
  const wanted = names.map(norm)
  return data.find((item) => wanted.includes(norm(item.name)))
}

export function text(data: FormEntryDataItem[], ...names: string[]): string | null {
  const t = getOptionText(find(data, ...names))
  return t && t.trim() !== '' ? t.trim() : null
}

export function flag(data: FormEntryDataItem[], ...names: string[]): boolean | null {
  return parseBooleanOrNull(find(data, ...names)?.value)
}

export function money(data: FormEntryDataItem[], ...names: string[]): number | null {
  const item = find(data, ...names)
  if (!item) return null
  const fromString = parseMoneyOrNull(item.valueAsString)
  if (fromString !== null) return fromString
  return typeof item.value === 'number' ? item.value : null
}

export function num(data: FormEntryDataItem[], ...names: string[]): number | null {
  const item = find(data, ...names)
  if (!item) return null
  if (typeof item.value === 'number') return item.value
  const n = Number.parseFloat((item.valueAsString ?? '').replace(/[^0-9.\-]/g, ''))
  return Number.isNaN(n) ? null : n
}

export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null
  const us = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s)
  if (us) return new Date(Number(us[3]), Number(us[1]) - 1, Number(us[2]))
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : new Date(t)
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

function daysBetween(from: Date, to: Date): number {
  return Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86_400_000)
}

export function addYears(d: Date, years: number): Date {
  const whole = Math.trunc(years)
  const out = new Date(d.getFullYear() + whole, d.getMonth(), d.getDate())
  const extraMonths = Math.round((years - whole) * 12)
  if (extraMonths) out.setMonth(out.getMonth() + extraMonths)
  return out
}

export function formatDate(d: Date | null): string {
  return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'
}

export function tenure(hired: Date | null, now: Date = new Date()): string | null {
  if (!hired) return null
  let months = (now.getFullYear() - hired.getFullYear()) * 12 + (now.getMonth() - hired.getMonth())
  if (now.getDate() < hired.getDate()) months -= 1
  if (months < 0) return null
  const y = Math.floor(months / 12)
  const m = months % 12
  return y > 0 ? `${y} y ${m} m` : `${m} m`
}

// ---------------------------------------------------------------- employees

export type StaffStatus = 'Active' | 'On leave' | 'Suspended' | 'Terminated' | 'Unknown'

export interface Employee {
  recordId: string
  /** The platform record id (e.g. `1000002___1155570`); shifts and the PIN service refer to people by it. */
  staffRecordId: string
  firstName: string | null
  lastName: string | null
  preferredName: string | null
  fullName: string
  initials: string
  email: string | null
  position: string | null
  employmentType: string | null
  status: StaffStatus
  flsa: string | null
  department: string | null
  supervisor: string | null
  payrollId: string | null
  languages: string | null
  homeCommunity: string | null
  canFloat: boolean | null
  hireDate: Date | null
  lastDay: Date | null
  rehireDate: Date | null
  terminationReason: string | null
  emergencyName: string | null
  emergencyRelationship: string | null
  emergencyPhone: string | null
  /** The staff member's own mobile number, used for texts. */
  mobilePhone: string | null
  /** The Employment Information entry that holds it (id and version), so the number can be saved. */
  employmentEntry: { id: string; version: number }
  textsOk: boolean | null
  consentSource: string | null
  consentDate: Date | null
  hourlyRate: number | null
  weeklyHours: number | null
  onSchedule: boolean | null
}

/**
 * A record whose Employment Information was never filled in (no status, position or hire date) is
 * "Unknown" rather than Active, so blank test or half-created records stay out of the default list.
 */
function normaliseStatus(raw: string | null, lastDay: Date | null, hasEmploymentData: boolean): StaffStatus {
  const v = (raw ?? '').toLowerCase()
  if (v.startsWith('active')) return 'Active'
  if (v.startsWith('on leave') || v.includes('leave')) return 'On leave'
  if (v.startsWith('suspend')) return 'Suspended'
  if (v.startsWith('terminat')) return 'Terminated'
  if (lastDay && lastDay.getTime() < Date.now()) return 'Terminated'
  if (raw) return 'Unknown'
  return hasEmploymentData ? 'Active' : 'Unknown'
}

function initialsOf(first: string | null, last: string | null, full: string): string {
  const a = (first ?? full.split(' ')[0] ?? '').charAt(0)
  const b = (last ?? full.split(' ').slice(-1)[0] ?? '').charAt(0)
  return `${a}${b}`.toUpperCase() || '?'
}

export async function fetchEmployees(): Promise<Employee[]> {
  const [nameRows, empRows] = await Promise.all([
    fetchRows(NAME_FORM, NAME_FIELDS),
    fetchRows(EMPLOYMENT_FORM, EMPLOYMENT_FIELDS),
  ])
  const names = new Map(nameRows.map((r) => [r.recordId, r]))

  return empRows
    .filter((r) => r.recordId !== '')
    .map((r): Employee => {
      const n = names.get(r.recordId)?.data ?? []
      const d = r.data
      const first = text(n, 'First Name')
      const last = text(n, 'Last Name')
      const preferred = text(n, 'Preferred First Name')
      const fullName = [preferred ?? first, last].filter(Boolean).join(' ') || r.displayName
      const lastDay = parseDate(text(d, 'Last Day Of Employment', 'Last Day'))
      return {
        recordId: r.recordId,
        staffRecordId: r.staffRecordId,
        firstName: first,
        lastName: last,
        preferredName: preferred,
        fullName,
        initials: initialsOf(first, last, fullName),
        email: text(n, 'Email', 'Email Address'),
        position: text(d, 'Position'),
        employmentType: text(d, 'Employment Type'),
        status: normaliseStatus(text(d, 'Staff Status'), lastDay, !!(text(d, 'Position') || text(d, 'Date Hired') || text(d, 'Employment Type'))),
        flsa: text(d, 'FLSA Status'),
        department: text(d, 'Department'),
        supervisor: text(d, 'Supervisor'),
        payrollId: text(d, 'Payroll ID'),
        languages: text(d, 'Languages Spoken'),
        homeCommunity: text(d, 'Home Community'),
        canFloat: flag(d, 'Can Float to Other Communities', 'Can Float'),
        hireDate: parseDate(text(d, 'Date Hired')) ?? parseDate(text(d, 'Start Date')),
        lastDay,
        rehireDate: parseDate(text(d, 'Rehire Date')),
        terminationReason: text(d, 'Termination Reason'),
        emergencyName: text(d, 'Name', 'Emergency Contact Name'),
        emergencyRelationship: text(d, 'Relationship', 'Emergency Contact Relationship'),
        emergencyPhone: text(d, 'Phone', 'Emergency Contact Phone'),
        mobilePhone: text(d, 'Mobile Phone'),
        employmentEntry: { id: r.entryId, version: r.entryVersion },
        textsOk: flag(d, 'OK to Send Text Messages', 'Texts OK'),
        consentSource: text(d, 'Consent Source', 'Text Consent Source'),
        consentDate: parseDate(text(d, 'Consent Date', 'Text Consent Date')),
        hourlyRate: money(d, 'Hourly Rate', 'Rate'),
        weeklyHours: num(d, 'Typical Weekly Hours'),
        onSchedule: flag(d, 'Add to Staffing Schedule'),
      }
    })
    .sort((a, b) => (a.lastName ?? a.fullName).localeCompare(b.lastName ?? b.fullName))
}

// ---------------------------------------------------------------- credentials

export type CredentialStatus = 'current' | 'expiring_60' | 'expiring_30' | 'expiring_7' | 'expired' | 'missing'

export const CREDENTIAL_STATUS_LABEL: Record<CredentialStatus, string> = {
  current: 'Current',
  expiring_60: 'Expires within 60 days',
  expiring_30: 'Expires within 30 days',
  expiring_7: 'Expires within 7 days',
  expired: 'Expired',
  missing: 'Missing',
}

export function credentialStatus(expires: Date | null, now: Date = new Date()): { status: CredentialStatus; daysLeft: number | null } {
  if (!expires) return { status: 'current', daysLeft: null }
  const days = daysBetween(now, expires)
  if (days < 0) return { status: 'expired', daysLeft: days }
  if (days <= 7) return { status: 'expiring_7', daysLeft: days }
  if (days <= 30) return { status: 'expiring_30', daysLeft: days }
  if (days <= 60) return { status: 'expiring_60', daysLeft: days }
  return { status: 'current', daysLeft: days }
}

export interface Credential {
  name: string
  type: string | null
  issued: Date | null
  expires: Date | null
  verified: string | null
  status: CredentialStatus
  daysLeft: number | null
}

export interface MissingCredential {
  name: string
}

// ---------------------------------------------------------------- detail

export interface PayChange {
  effective: Date | null
  rate: number | null
  step: number | null
  reason: string | null
  approvedBy: string | null
}

export interface JobChange {
  effective: Date | null
  position: string | null
  department: string | null
  employmentType: string | null
  reason: string | null
  approvedBy: string | null
}

export interface AvailabilityDay {
  day: string | null
  shifts: string | null
  maxHours: number | null
  notes: string | null
}

const WEEKDAY_ORDER = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']

/** Availability in weekday order (Monday first), with an identical repeated row shown once. */
export function tidyAvailability(rows: AvailabilityDay[]): AvailabilityDay[] {
  const rank = (d: string | null) => {
    const i = WEEKDAY_ORDER.indexOf((d ?? '').toLowerCase())
    return i < 0 ? 99 : i
  }
  const seen = new Set<string>()
  return rows
    .filter((r) => {
      const key = [r.day, r.shifts, r.maxHours, r.notes].join('|').toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((x, y) => rank(x.day) - rank(y.day))
}

export interface ExclusionCheck {
  run: Date | null
  sources: string | null
  result: string | null
  notes: string | null
}

export interface PayScaleStep {
  position: string | null
  step: number | null
  yearsFrom: number | null
  yearsTo: number | null
  rate: number | null
}

export interface Differential {
  type: string | null
  amount: number | null
  multiplier: number | null
  start: string | null
  end: string | null
  positionOverride: string | null
}

export interface TimecardDay {
  date: Date | null
  scheduled: string | null
  clockIn: string | null
  clockOut: string | null
  hours: number | null
  differential: number | null
  notes: string | null
  missedClockOut: boolean
}

export interface TimeOffRequest {
  from: Date | null
  to: Date | null
  days: number | null
  reason: string | null
  status: string | null
  managerNote: string | null
}

export interface GenericEntry {
  title: string
  fields: Array<{ label: string; value: string }>
}

export interface ShiftToday {
  shift: string | null
  start: string | null
  end: string | null
}

export type Section<T> = { ok: true; data: T } | { ok: false; message: string }

async function section<T>(work: () => Promise<T>): Promise<Section<T>> {
  try {
    return { ok: true, data: await work() }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

export interface Attention {
  tone: 'high' | 'warn' | 'info'
  title: string
  text: string
}

export interface PayPosition {
  currentRate: number | null
  currentStep: number | null
  nextStep: { step: number; date: Date | null; rate: number | null } | null
  differentials: Differential[]
}

export interface EmployeeDetail {
  employee: Employee
  pay: Section<PayChange[]>
  jobs: Section<JobChange[]>
  availability: Section<AvailabilityDay[]>
  exclusions: Section<ExclusionCheck[]>
  credentials: Section<{ held: Credential[]; missing: MissingCredential[] }>
  scale: Section<PayScaleStep[]>
  differentials: Section<Differential[]>
  timecards: Section<TimecardDay[]>
  timeOff: Section<TimeOffRequest[]>
  performance: Section<GenericEntry[]>
  shiftsToday: Section<ShiftToday[]>
  payPosition: PayPosition
  attention: Attention[]
}

function byDateDesc<T>(rows: T[], get: (r: T) => Date | null): T[] {
  return [...rows].sort((a, b) => (get(b)?.getTime() ?? 0) - (get(a)?.getTime() ?? 0))
}

function mine(rows: Row[], recordId: string): Row[] {
  return rows.filter((r) => r.recordId === recordId)
}

function splitList(s: string | null): string[] {
  return (s ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x.length > 0)
}

export async function fetchEmployeeDetail(recordId: string): Promise<EmployeeDetail | null> {
  const employees = await fetchEmployees()
  const employee = employees.find((e) => e.recordId === recordId)
  if (!employee) return null

  const [pay, jobs, availability, exclusions, credentials, scale, differentials, timecards, timeOff, performance, shiftsToday] =
    await Promise.all([
      section(async () =>
        byDateDesc(
          mine(await fetchRows(PAY_HISTORY_FORM, PAY_HISTORY_FIELDS), recordId).map(
            (r): PayChange => ({
              effective: parseDate(text(r.data, 'Effective Date')),
              rate: money(r.data, 'Base Hourly Rate'),
              step: num(r.data, 'Pay Step'),
              reason: text(r.data, 'Reason'),
              approvedBy: text(r.data, 'Approved By'),
            }),
          ),
          (p) => p.effective,
        ),
      ),
      section(async () =>
        byDateDesc(
          mine(await fetchRows(JOB_HISTORY_FORM, JOB_HISTORY_FIELDS), recordId).map(
            (r): JobChange => ({
              effective: parseDate(text(r.data, 'Effective Date')),
              position: text(r.data, 'Position'),
              department: text(r.data, 'Department'),
              employmentType: text(r.data, 'Employment Type'),
              reason: text(r.data, 'Reason'),
              approvedBy: text(r.data, 'Approved By'),
            }),
          ),
          (j) => j.effective,
        ),
      ),
      section(async () =>
        tidyAvailability(
          mine(await fetchRows(AVAILABILITY_FORM, AVAILABILITY_FIELDS), recordId).map(
            (r): AvailabilityDay => ({
              day: text(r.data, 'Day of Week'),
              shifts: text(r.data, 'Shift Types Allowed'),
              maxHours: num(r.data, 'Max Hours Per Week'),
              notes: text(r.data, 'Notes'),
            }),
          ),
        ),
      ),
      section(async () =>
        byDateDesc(
          mine(await fetchRows(EXCLUSION_FORM, EXCLUSION_FIELDS), recordId).map(
            (r): ExclusionCheck => ({
              run: parseDate(text(r.data, 'Date Run')),
              sources: text(r.data, 'Sources Checked'),
              result: text(r.data, 'Result'),
              notes: text(r.data, 'Notes'),
            }),
          ),
          (e) => e.run,
        ),
      ),
      section(async () => {
        const [certRows, setupRows] = await Promise.all([
          fetchRows(CERTIFICATIONS_FORM, CERT_FIELDS),
          fetchSetupRows(SETUP_CERTS_FORM, SETUP_CERT_FIELDS),
        ])
        const held = mine(certRows, recordId).map(credentialFromRow)
        const missing = missingCredentials(held, setupRows, employee.position).map((name): MissingCredential => ({ name }))
        return { held: byDateDesc(held, (c) => c.expires), missing }
      }),
      section(async () =>
        (await fetchSetupRows(PAY_SCALE_FORM, PAY_SCALE_FIELDS))
          .map(
            (r): PayScaleStep => ({
              position: text(r.data, 'Position'),
              step: num(r.data, 'Step'),
              yearsFrom: num(r.data, 'Years From'),
              yearsTo: num(r.data, 'Years To'),
              rate: money(r.data, 'Hourly Rate'),
            }),
          )
          .sort((a, b) => (a.step ?? 0) - (b.step ?? 0)),
      ),
      section(async () =>
        (await fetchSetupRows(DIFFERENTIALS_FORM, DIFFERENTIAL_FIELDS)).map(
          (r): Differential => ({
            type: text(r.data, 'Type'),
            amount: money(r.data, 'Dollar Amount Per Hour'),
            multiplier: num(r.data, 'Multiplier'),
            start: text(r.data, 'Start Time'),
            end: text(r.data, 'End Time'),
            positionOverride: text(r.data, 'Position Override'),
          }),
        ),
      ),
      section(async () => {
        const today = startOfDay(new Date())
        return byDateDesc(
          mine(await fetchRows(TIMECARD_FORM, TIMECARD_FIELDS), recordId).map((r): TimecardDay => {
            const date = parseDate(text(r.data, 'Date'))
            // Field names in the response are column names: the override fields are "Start Date/Time" / "End Date/Time".
            const clockIn = text(r.data, 'Start Date/Time', 'Start Override') ?? text(r.data, 'Clock In', 'Start')
            const clockOut = text(r.data, 'End Date/Time', 'End Override') ?? text(r.data, 'Clock Out', 'End')
            return {
              date,
              scheduled: text(r.data, 'Scheduled Shift'),
              clockIn,
              clockOut,
              hours: num(r.data, 'Hours'),
              differential: num(r.data, 'Differential'),
              notes: text(r.data, 'Notes'),
              missedClockOut: !!clockIn && !clockOut && !!date && date.getTime() < today.getTime(),
            }
          }),
          (t) => t.date,
        ).slice(0, 31)
      }),
      section(async () =>
        byDateDesc(
          mine(await fetchRows(TIME_OFF_FORM, TIME_OFF_FIELDS), recordId).map(
            (r): TimeOffRequest => ({
              from: parseDate(text(r.data, 'Beginning Date')),
              to: parseDate(text(r.data, 'Ending Date')),
              days: num(r.data, 'Days'),
              reason: text(r.data, 'Reason'),
              status: text(r.data, 'Status'),
              managerNote: text(r.data, 'Manager Note'),
            }),
          ),
          (t) => t.from,
        ),
      ),
      section(async () => {
        // Field ids for Performance/Goal Review aren't pinned: read every field and show the non-empty ones.
        const reviewRows = await fetchAllPages<StaffRowResult>(
          `query($formId: String!, $unitId: String, $start: Int) {
             formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
               totalSize
               rows { formEntry { displayName record { baseEntry { topId } } data { name value valueAsString } } }
             }
           }`,
          { formId: PERFORMANCE_FORM, unitId: DEMO_UNIT_ID },
        )
        return reviewRows
          .filter((r) => r.formEntry.record?.baseEntry.topId === recordId)
          .map(
            (r): GenericEntry => ({
              title: r.formEntry.displayName || 'Review',
              fields: r.formEntry.data
                .map((f) => ({ label: norm(f.name) === '' ? '' : f.name.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(), value: getOptionText(f) ?? '' }))
                .filter((f) => f.label !== '' && f.value !== ''),
            }),
          )
      }),
      section(async () => {
        const today = startOfDay(new Date())
        return mine(await fetchRows(SCHEDULED_SHIFTS_FORM, SHIFT_FIELDS), recordId)
          .filter((r) => {
            const d = parseDate(text(r.data, 'Date'))
            return d !== null && d.getTime() === today.getTime()
          })
          .map(
            (r): ShiftToday => ({
              shift: text(r.data, 'Shift'),
              start: text(r.data, 'Start Time'),
              end: text(r.data, 'End Time'),
            }),
          )
      }),
    ])

  // ---- current pay, next step, differentials (current rate = latest effective Pay History row)
  const latestPay = pay.ok ? pay.data[0] : undefined
  const positionSteps = scale.ok ? scale.data.filter((s) => (s.position ?? '').toLowerCase() === (employee.position ?? '').toLowerCase()) : []
  const tenureYears = employee.hireDate ? (Date.now() - employee.hireDate.getTime()) / (365.25 * 86_400_000) : null
  const scaleStep =
    tenureYears === null
      ? undefined
      : [...positionSteps].reverse().find((s) => (s.yearsFrom ?? 0) <= tenureYears)
  const currentStep = latestPay?.step ?? scaleStep?.step ?? null
  const nextRow = currentStep === null ? undefined : positionSteps.find((s) => (s.step ?? 0) === currentStep + 1)
  const payPosition: PayPosition = {
    currentRate: latestPay?.rate ?? employee.hourlyRate,
    currentStep,
    nextStep:
      nextRow && nextRow.step !== null
        ? {
            step: nextRow.step,
            date: employee.hireDate && nextRow.yearsFrom !== null ? addYears(employee.hireDate, nextRow.yearsFrom) : null,
            rate: nextRow.rate,
          }
        : null,
    differentials: differentials.ok
      ? differentials.data.filter((d) => !d.positionOverride || d.positionOverride.toLowerCase() === (employee.position ?? '').toLowerCase())
      : [],
  }

  // ---- needs attention
  const attention: Attention[] = []
  if (credentials.ok) {
    for (const c of credentials.data.held) {
      if (c.status === 'expired') {
        attention.push({ tone: 'high', title: `${c.name} expired`, text: `Expired ${formatDate(c.expires)}. Anything that depends on it is blocked until it is renewed and verified.` })
      } else if (c.status === 'expiring_7' || c.status === 'expiring_30') {
        attention.push({ tone: 'high', title: `${c.name} expires ${formatDate(c.expires)}`, text: `${c.daysLeft} day${c.daysLeft === 1 ? '' : 's'} left. Renewal needs to be uploaded and verified.` })
      } else if (c.status === 'expiring_60') {
        attention.push({ tone: 'warn', title: `${c.name} expires ${formatDate(c.expires)}`, text: `${c.daysLeft} days left.` })
      }
    }
    for (const m of credentials.data.missing) {
      attention.push({ tone: 'high', title: `${m.name} is not on file`, text: `The ${employee.position ?? 'position'} requires it.` })
    }
  }
  if (timecards.ok) {
    for (const t of timecards.data.filter((x) => x.missedClockOut)) {
      attention.push({ tone: 'high', title: `Missed clock-out ${formatDate(t.date)}`, text: 'Fix the punch before the timecard can be approved.' })
    }
  }
  if (timeOff.ok) {
    for (const t of timeOff.data.filter((x) => /pending/i.test(x.status ?? ''))) {
      attention.push({ tone: 'info', title: `Time off request ${formatDate(t.from)}`, text: 'Waiting for approval.' })
    }
  }
  if (exclusions.ok) {
    const last = exclusions.data[0]
    if (!last?.run) {
      attention.push({ tone: 'warn', title: 'No exclusion list check on file', text: 'Run the federal, SAM.gov and state checks and record the result.' })
    } else if (daysBetween(last.run, new Date()) > 35) {
      attention.push({ tone: 'warn', title: 'Exclusion list check is overdue', text: `Last run ${formatDate(last.run)}. These are due monthly.` })
    } else if (/match/i.test(last.result ?? '')) {
      attention.push({ tone: 'high', title: 'Possible exclusion list match', text: `Found in the check run ${formatDate(last.run)}. Review before scheduling.` })
    }
  }
  if (!employee.emergencyName || !employee.emergencyPhone) {
    attention.push({ tone: 'info', title: 'Emergency contact is incomplete', text: 'Add a name and phone number.' })
  }
  if (employee.textsOk && !employee.consentDate) {
    attention.push({ tone: 'warn', title: 'Text consent has no date', text: 'Texts are turned on but the consent date and source are not recorded.' })
  }

  return {
    employee,
    pay,
    jobs,
    availability,
    exclusions,
    credentials,
    scale,
    differentials,
    timecards,
    timeOff,
    performance,
    shiftsToday,
    payPosition,
    attention: attention.sort((a, b) => ['high', 'warn', 'info'].indexOf(a.tone) - ['high', 'warn', 'info'].indexOf(b.tone)),
  }
}

/** Worst credential state for a list view chip. Needs the per-employee credential read, so the list loads it lazily. */
/** One certification row as a credential (its name, dates and how close it is to expiring). */
function credentialFromRow(r: Row): Credential {
  const type = text(r.data, 'Certification or Training Type', 'Type')
  const other = text(r.data, 'Specify Other')
  const named = text(r.data, 'Certification/License/Permit', 'Certification')
  const expires = parseDate(text(r.data, 'Date Expires'))
  const { status, daysLeft } = credentialStatus(expires)
  return {
    name: named ?? (type === 'Other' ? other : type) ?? 'Unnamed credential',
    type,
    issued: parseDate(text(r.data, 'Date Issued')),
    expires,
    verified: text(r.data, 'Certification verified'),
    status,
    daysLeft,
  }
}

/** The certifications the position needs (Setup: Certifications) that the person holds no credential for. */
function missingCredentials(held: Credential[], setupRows: Row[], position: string | null): string[] {
  const required = setupRows
    .filter((r) => (text(r.data, 'Position') ?? '').toLowerCase() === (position ?? '').toLowerCase())
    .flatMap((r) => splitList(text(r.data, 'Select Certifications Necessary for this Position', 'Select Necessary Certifications')))
  const heldKeys = new Set(held.flatMap((c) => [c.type, c.name]).filter((x): x is string => !!x).map((x) => x.toLowerCase()))
  return [...new Set(required)].filter((req) => !heldKeys.has(req.toLowerCase()))
}

export interface StaffCredentials {
  employee: Employee
  held: Credential[]
  /** Certifications the position requires that have no credential on file. */
  missing: string[]
}

/** Every staff member's credentials and missing required certifications (for the Staff Certification Report). */
export async function fetchStaffCredentials(): Promise<StaffCredentials[]> {
  const [employees, certRows, setupRows] = await Promise.all([fetchEmployees(), fetchRows(CERTIFICATIONS_FORM, CERT_FIELDS), fetchSetupRows(SETUP_CERTS_FORM, SETUP_CERT_FIELDS).catch(() => [] as Row[])])
  return employees.map((employee) => {
    const held = mine(certRows, employee.recordId).map(credentialFromRow)
    return { employee, held: byDateDesc(held, (c) => c.expires), missing: missingCredentials(held, setupRows, employee.position) }
  })
}

export async function fetchCredentialSummary(): Promise<Map<string, { worst: CredentialStatus; label: string }>> {
  const rows = await fetchRows(CERTIFICATIONS_FORM, CERT_FIELDS)
  const rank: CredentialStatus[] = ['expired', 'expiring_7', 'expiring_30', 'expiring_60', 'current']
  const out = new Map<string, { worst: CredentialStatus; label: string }>()
  for (const r of rows) {
    const { status } = credentialStatus(parseDate(text(r.data, 'Date Expires')))
    const prev = out.get(r.recordId)
    if (!prev || rank.indexOf(status) < rank.indexOf(prev.worst)) {
      out.set(r.recordId, { worst: status, label: CREDENTIAL_STATUS_LABEL[status] })
    }
  }
  return out
}
