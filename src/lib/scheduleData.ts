// Staffing Calendar data layer: reads the schedule forms over `/gql` and joins them to the HR module's
// employees, pay history, differentials and agency contracts, producing the plain shapes the tested
// calculations in lib/scheduling/ use. Same one-`formEntries`-query-per-form pattern as lib/staff.ts.
//
// Access: the schedule forms are readable by the Administration group and editable by Edit Staff
// Scheduling; pay history needs Human Resources. A form the viewer cannot read degrades on its own.

import { fetchAllPages } from './formRows.ts'
import { DEMO_UNIT_ID, fetchRooms } from './rooms.ts'
import { fetchEmployees, flag, money, num, parseDate, text } from './staff.ts'
import type { Employee as HrEmployee } from './staff.ts'
import { getOptionText } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'
import { DEFAULT_SETTINGS } from './scheduling/types.ts'
import type { AvailabilityRule, CoverageRule, Differential, Employee, LaborBudget, Settings, Shift, ShiftSource, ShiftStatus, TimeOff } from './scheduling/types.ts'
import type { HrEligibility } from './scheduling/candidates.ts'

// ---------------------------------------------------------------- form and field ids

const F = {
  shift: '1000001__FID_scheduleShift',
  payHistory: '1000001__FID_payHistory',
  differentials: '1000001__FID_setupDifferentials',
  agencyContracts: '1000001__FID_setupAgencyContracts',
  coverage: '1000001__FID_setupCoverageRules',
  budget: '1000001__FID_setupLaborBudget',
  settings: '1000001__FID_setupStaffingSettings',
  certifications: '1000001__FID_certifications',
}

const SHIFT_FIELDS = Array.from({ length: 17 }, (_, i) => `1000101___${3758789 + i}`)
const PAY_FIELDS = ['1000101___3758689', '1000101___3758690']
const DIFF_FIELDS = ['1000101___3758700', '1000101___3758701', '1000101___3758702', '1000101___3758706']
const AGENCY_FIELDS = ['1000101___3758723', '1000101___3758724', '1000101___3758725']
const COVERAGE_FIELDS = ['1000101___3758806', '1000101___3758807', '1000101___3758808', '1000101___3758849', '1000101___3758850']
const BUDGET_FIELDS = Array.from({ length: 6 }, (_, i) => `1000101___${3758851 + i}`)
const SETTINGS_FIELDS = Array.from({ length: 11 }, (_, i) => `1000101___${3758885 + i}`)
const CERT_FIELDS = ['1000101___185160', '1000101___226728', '1000101___185164']
const AVAILABILITY_FIELDS = ['1000101___3758715', '1000101___3758716', '1000101___3758717', '1000101___3758718']
const EXCLUSION_FIELDS = ['1000101___3758719', '1000101___3758720', '1000101___3758721', '1000101___3758722']
const TIME_OFF_FIELDS = ['1000101___313379', '1000101___313395', '1000101___313697', '1000101___313797', '1000101___313802', '1000101___313818']
const TEXT_NUMBER_FIELDS = Array.from({ length: 5 }, (_, i) => `1000101___${3758863 + i}`)
const TEXT_NUMBERS_FORM = '1000001__FID_setupTextNumbers'
const PERIOD_FORM = '1000001__FID_schedulePeriod'
const PERIOD_FIELDS = Array.from({ length: 6 }, (_, i) => `1000101___${3758857 + i}`)
const AVAILABILITY_FORM = '1000001__FID_availability'
const EXCLUSION_FORM = '1000001__FID_exclusionCheck'
const TIME_OFF_FORM = '1000001__FID_timeOffReq'

// ---------------------------------------------------------------- reading rows

export interface EntryRow {
  /** The form entry's own id (what a save refers to). */
  id: string
  /** The platform's row version, for the first-save-wins check. */
  version: number
  /** Base entry id, used to join forms of the same person (matches `Employee.recordId` in staff.ts). */
  recordId: string
  data: FormEntryDataItem[]
}

type EntryRowResult = { formEntry: { id: string; rowVersion: number; record: { baseEntry: { topId: string } } | null; data: FormEntryDataItem[] } }

const ENTRY_QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { id rowVersion record { baseEntry { topId } } data(fields: $fields) { name value valueAsString } } }
    }
  }
`

async function readForm(formId: string, fields: string[], unitId: string | null = DEMO_UNIT_ID): Promise<EntryRow[]> {
  const rows = await fetchAllPages<EntryRowResult>(ENTRY_QUERY, { formId, unitId, fields })
  return rows.map((r) => ({
    id: r.formEntry.id,
    version: r.formEntry.rowVersion,
    recordId: r.formEntry.record?.baseEntry.topId ?? '',
    data: r.formEntry.data,
  }))
}

/** Every Schedule Shift row, read fresh. Used by the claim step, which must see the live version. */
export async function readShiftRows(): Promise<EntryRow[]> {
  return readForm(F.shift, SHIFT_FIELDS)
}

async function readSafe(formId: string, fields: string[]): Promise<EntryRow[]> {
  try {
    return await readForm(formId, fields)
  } catch {
    return []
  }
}

// ---------------------------------------------------------------- value helpers

/** "6:00AM" or "11/30/2026 6:00 PM" -> minutes after midnight, or null. */
export function minutesOf(s: string | null): number | null {
  if (!s) return null
  const m = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(s)
  if (!m) return null
  const hour = Number(m[1])
  const suffix = m[3]?.toUpperCase()
  const hour24 = suffix ? (hour % 12) + (suffix === 'PM' ? 12 : 0) : hour
  return hour24 * 60 + Number(m[2])
}

function isoDate(s: string | null): string | null {
  const d = parseDate(s)
  if (!d) return null
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function statusOf(s: string | null): ShiftStatus {
  const v = (s ?? '').toLowerCase().replace(/\s+/g, '_')
  const known: ShiftStatus[] = ['scheduled', 'open', 'offered', 'filled', 'called_off', 'pto', 'cancelled']
  return (known as string[]).includes(v) ? (v as ShiftStatus) : 'scheduled'
}

function sourceOf(s: string | null): ShiftSource {
  const v = (s ?? '').toLowerCase().replace(/[-\s]+/g, '_')
  const known: ShiftSource[] = ['schedule', 'call_off', 'pto_release', 'no_show', 'manual']
  return (known as string[]).includes(v) ? (v as ShiftSource) : 'schedule'
}

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

// ---------------------------------------------------------------- roles

/** Which grid group a position belongs to. */
export function roleGroup(position: string): string {
  const p = position.toLowerCase()
  if (p === 'rn' || p === 'lpn' || p.includes('nurse')) return 'Nurses'
  if (p === 'cma' || p === 'med-tech') return 'Medication aides'
  if (p === 'cna' || p === 'caregiver') return 'Care staff'
  return position || 'Other'
}

export const ROLE_ORDER = ['Nurses', 'Medication aides', 'Care staff']

/** Positions that can also cover each other's open shifts (an RN can cover an LPN shift, a caregiver a CNA shift, ...). */
const COVERS: Record<string, string[]> = { RN: ['LPN'], CNA: ['Caregiver'], Caregiver: ['CNA'], CMA: ['Med-Tech'], 'Med-Tech': ['CMA'] }

// ---------------------------------------------------------------- the whole picture

export interface SchedEmployee extends Employee {
  /** The HR base-entry id the employee pages are addressed by (`/staff/:recordId`). */
  recordId: string
  payrollId: string | null
  /** Mobile number from the staff record (null until HR enters one). */
  mobilePhone: string | null
  position: string
  payTypeLabel: string
  rateLabel: string
  group: string
}

export interface ShiftMeta {
  name: string
  position: string
  unit: string | null
  employeeName: string | null
  notes: string | null
}

export interface CredentialInfo {
  employeeId: string
  name: string
  /** 'YYYY-MM-DD' or null when there is no expiry date. */
  expires: string | null
}

export interface TextingSetup {
  /** 'shared' (one BlueStep number for everyone) or 'per community'. */
  numberMode: string
  /** Texts are held between these times (minutes after midnight). */
  quietStartMin: number
  quietEndMin: number
  /** Wait this long for answers before asking the next group. */
  escalationMinutes: number
  /** A shift starting within this many hours is offered to everyone at once. */
  urgentHours: number
  numbers: Array<{ label: string; phone: string; community: string | null; campaignId: string | null; status: string }>
}

/** One week's Draft or Published state. */
export interface SchedulePeriod {
  id: string
  rowVersion: number
  start: string
  end: string
  status: 'draft' | 'published'
  version: number
  publishedAt: string | null
}

export interface ScheduleData {
  periods: SchedulePeriod[]
  texting: TextingSetup
  /** What the offer flow needs to decide who can take an open shift. */
  availability: Record<string, AvailabilityRule[]>
  timeOff: Record<string, TimeOff[]>
  hrEligibility: Record<string, HrEligibility>
  pickupsThisMonth: Record<string, number>
  employees: SchedEmployee[]
  shifts: Shift[]
  meta: Record<string, ShiftMeta>
  differentials: Differential[]
  rules: CoverageRule[]
  weekBudget: LaborBudget | null
  monthBudget: LaborBudget | null
  settings: Settings
  communityName: string
  census: number | null
  credentials: CredentialInfo[]
  /** True when the signed-in person could read pay history (HR); otherwise rates show as unavailable. */
  ratesAvailable: boolean
}

/** One Schedule Shift row as the plain Shift the calculations use, plus its display-only extras. */
export function mapShiftRow(r: EntryRow): { shift: Shift; meta: ShiftMeta } | null {
  const date = isoDate(text(r.data, 'Shift Date'))
  const startMin = minutesOf(text(r.data, 'Start Time'))
  const endMin = minutesOf(text(r.data, 'End Time'))
  if (!date || startMin === null || endMin === null) return null
  const name = text(r.data, 'Shift Name') ?? ''
  const position = text(r.data, 'Position') ?? ''
  return {
    shift: {
      id: r.id,
      date,
      startMin,
      endMin,
      breakMinutes: num(r.data, 'Break Minutes') ?? 0,
      positionId: position,
      unit: text(r.data, 'Unit or Hall'),
      employeeId: text(r.data, 'Employee ID'),
      status: statusOf(text(r.data, 'Status')),
      source: sourceOf(text(r.data, 'Source')),
      isSameDay: flag(r.data, 'Same-Day Shift') === true,
      pickupBonus: money(r.data, 'Pickup Bonus Per Hour') ?? 0,
      differentialTypes: (getOptionText(r.data.find((d) => d.name === 'Differentials')) ?? '').split(',').map((s) => s.trim()).filter(Boolean),
      templateId: name || null,
      version: r.version,
    },
    meta: { name, position, unit: text(r.data, 'Unit or Hall'), employeeName: text(r.data, 'Employee Name'), notes: text(r.data, 'Notes') },
  }
}

function employmentTypeOf(t: string | null): Employee['employmentType'] {
  const v = (t ?? '').toLowerCase()
  if (v.startsWith('part')) return 'PT'
  if (v === 'prn') return 'PRN'
  if (v === 'float') return 'float'
  if (v === 'agency') return 'agency'
  return 'FT'
}

function usd(n: number | null): string {
  return n === null ? '—' : `$${n.toFixed(2)}`
}

export async function fetchScheduleData(): Promise<ScheduleData> {
  const [hr, shiftRows, payRows, diffRows, agencyRows, coverageRows, budgetRows, settingsRows, certRows, rooms, availRows, exclusionRows, timeOffRows, numberRows, periodRows] = await Promise.all([
    fetchEmployees(),
    readForm(F.shift, SHIFT_FIELDS),
    readSafe(F.payHistory, PAY_FIELDS),
    readSafe(F.differentials, DIFF_FIELDS),
    readSafe(F.agencyContracts, AGENCY_FIELDS),
    readSafe(F.coverage, COVERAGE_FIELDS),
    readSafe(F.budget, BUDGET_FIELDS),
    readSafe(F.settings, SETTINGS_FIELDS),
    readSafe(F.certifications, CERT_FIELDS),
    fetchRooms().catch(() => []),
    readSafe(AVAILABILITY_FORM, AVAILABILITY_FIELDS),
    readSafe(EXCLUSION_FORM, EXCLUSION_FIELDS),
    readSafe(TIME_OFF_FORM, TIME_OFF_FIELDS),
    readSafe(TEXT_NUMBERS_FORM, TEXT_NUMBER_FIELDS),
    readSafe(PERIOD_FORM, PERIOD_FIELDS),
  ])

  // ---- employees
  const payByRecord = new Map<string, Array<{ effective: string; rate: number }>>()
  for (const r of payRows) {
    const effective = isoDate(text(r.data, 'Effective Date'))
    const rate = money(r.data, 'Base Hourly Rate')
    if (!effective || rate === null) continue
    const list = payByRecord.get(r.recordId) ?? []
    list.push({ effective, rate })
    payByRecord.set(r.recordId, list)
  }
  const contractRate = (position: string): number | null => {
    const row = agencyRows.find((r) => (text(r.data, 'Role') ?? '').toLowerCase() === position.toLowerCase())
    return row ? money(row.data, 'Hourly Rate') : null
  }

  const careRoles = new Set(ROLE_ORDER)
  const withShifts = new Set(shiftRows.map((r) => text(r.data, 'Employee ID')).filter((x): x is string => !!x))
  const employees: SchedEmployee[] = hr
    .filter((e: HrEmployee) => e.status === 'Active' && (withShifts.has(e.staffRecordId) || careRoles.has(roleGroup(e.position ?? ''))))
    .map((e) => {
      const position = e.position ?? ''
      const type = employmentTypeOf(e.employmentType)
      const exempt = /^exempt/i.test(e.flsa ?? '')
      const agencyRate = type === 'agency' ? contractRate(position) ?? e.hourlyRate : null
      return {
        id: e.staffRecordId,
        name: e.fullName,
        positionIds: [position, ...(COVERS[position] ?? [])],
        recordId: e.recordId,
        payrollId: e.payrollId,
        mobilePhone: e.mobilePhone,
        position,
        flsa: exempt ? 'exempt' : 'non_exempt',
        employmentType: type,
        status: e.status,
        payHistory: payByRecord.get(e.recordId) ?? [],
        baseRate: e.hourlyRate,
        agencyRate,
        smsOptIn: e.textsOk === true,
        maxHoursPerWeek: null,
        payTypeLabel: type === 'agency' ? 'Agency' : `Hourly · ${exempt ? 'exempt' : 'non-exempt'}`,
        rateLabel: type === 'agency' ? `${usd(agencyRate)} contract` : usd(e.hourlyRate),
        group: roleGroup(position),
      }
    })

  // ---- shifts
  const shifts: Shift[] = []
  const meta: Record<string, ShiftMeta> = {}
  for (const r of shiftRows) {
    const mapped = mapShiftRow(r)
    if (!mapped) continue
    shifts.push(mapped.shift)
    meta[r.id] = mapped.meta
  }

  // ---- setup
  const differentials: Differential[] = diffRows.map((r) => ({
    type: text(r.data, 'Type') ?? '',
    amountPerHour: money(r.data, 'Dollar Amount Per Hour'),
    multiplier: num(r.data, 'Multiplier'),
    positionOverride: text(r.data, 'Position Override'),
  }))

  const rules: CoverageRule[] = coverageRows
    .map((r): CoverageRule | null => {
      const dow = DAY_NAMES.indexOf((text(r.data, 'Day of Week') ?? '').toLowerCase())
      if (dow < 0) return null
      return {
        dayOfWeek: dow,
        templateId: text(r.data, 'Shift Name') ?? '',
        positionId: text(r.data, 'Position') ?? '',
        requiredCount: num(r.data, 'Required Count') ?? 0,
        residentsPer: num(r.data, 'Residents Per Staff', 'Residents Per Staff (optional)'),
      }
    })
    .filter((r): r is CoverageRule => r !== null)

  const budgetOf = (periodType: string): LaborBudget | null => {
    const row = budgetRows.find((r) => (text(r.data, 'Period Type') ?? '').toLowerCase() === periodType)
    if (!row) return null
    return { hours: num(row.data, 'Budgeted Hours') ?? 0, dollars: money(row.data, 'Budgeted Dollars') ?? 0, agencyCap: money(row.data, 'Agency Cap') }
  }

  const sRow = settingsRows[0]
  const sNum = (names: string[], fallback: number) => (sRow ? num(sRow.data, ...names) ?? fallback : fallback)
  const weekDay = sRow ? DAY_NAMES.indexOf((text(sRow.data, 'Week Starts On', 'Pay Week Starts On') ?? '').toLowerCase()) : -1
  const settings: Settings = {
    overtimeThreshold: sNum(['Overtime Threshold Hours', 'Overtime After (hours per week)'], DEFAULT_SETTINGS.overtimeThreshold),
    overtimeMultiplier: sNum(['Overtime Multiplier'], DEFAULT_SETTINGS.overtimeMultiplier),
    weekStartsOn: weekDay >= 0 ? weekDay : DEFAULT_SETTINGS.weekStartsOn,
    minRestHours: sNum(['Minimum Rest Hours', 'Minimum Rest Between Shifts (hours)'], DEFAULT_SETTINGS.minRestHours),
  }

  // ---- census and credentials
  const census = rooms.length > 0 ? rooms.reduce((sum, r) => sum + (r.residentsInRoomCount ?? r.residentNames.length), 0) : null

  const idByRecord = new Map(hr.map((e) => [e.recordId, e.staffRecordId]))
  const credentials: CredentialInfo[] = certRows
    .map((r): CredentialInfo | null => {
      const employeeId = idByRecord.get(r.recordId)
      if (!employeeId) return null
      return { employeeId, name: text(r.data, 'Certification', 'Certification/License/Permit') ?? text(r.data, 'Type') ?? 'Credential', expires: isoDate(text(r.data, 'Date Expires')) }
    })
    .filter((c): c is CredentialInfo => c !== null)

  // ---- who can be offered a shift (availability, time off, HR eligibility, fairness)
  const availability: Record<string, AvailabilityRule[]> = {}
  for (const r of availRows) {
    const id = idByRecord.get(r.recordId)
    const dow = DAY_NAMES.indexOf((text(r.data, 'Day of Week') ?? '').toLowerCase())
    if (!id || dow < 0) continue
    const types = (text(r.data, 'Shift Types Allowed') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    const hours = num(r.data, 'Max Hours Per Week')
    const emp = employees.find((e) => e.id === id)
    if (emp && hours !== null) emp.maxHoursPerWeek = emp.maxHoursPerWeek === null ? hours : Math.min(emp.maxHoursPerWeek, hours)
    const list = availability[id] ?? []
    const existing = list.find((x) => x.dayOfWeek === dow)
    if (existing) existing.shiftTypes = [...new Set([...existing.shiftTypes, ...types])]
    else list.push({ dayOfWeek: dow, shiftTypes: types })
    availability[id] = list
  }

  const timeOff: Record<string, TimeOff[]> = {}
  for (const r of timeOffRows) {
    const id = idByRecord.get(r.recordId)
    const from = isoDate(text(r.data, 'Beginning Date'))
    const to = isoDate(text(r.data, 'Ending Date')) ?? from
    if (!id || !from || !to) continue
    const raw = (text(r.data, 'Status') ?? '').toLowerCase()
    const status: TimeOff['status'] = raw.includes('approv') ? 'approved' : raw.includes('den') ? 'denied' : 'pending'
    ;(timeOff[id] ??= []).push({ from, to, status })
  }

  const todayIso = isoDate(new Date().toLocaleDateString('en-US')) ?? ''
  const hrEligibility: Record<string, HrEligibility> = {}
  for (const e of employees) {
    const expired = credentials.find((c) => c.employeeId === e.id && c.expires !== null && c.expires < todayIso)
    const lastCheck = exclusionRows
      .filter((r) => idByRecord.get(r.recordId) === e.id)
      .sort((a, b) => (isoDate(text(b.data, 'Date Run')) ?? '').localeCompare(isoDate(text(a.data, 'Date Run')) ?? ''))[0]
    const flagged = lastCheck ? /match/i.test(text(lastCheck.data, 'Result') ?? '') && !/no match|clear/i.test(text(lastCheck.data, 'Result') ?? '') : false
    hrEligibility[e.id] = flagged
      ? { eligible: false, reason: 'Possible exclusion list match' }
      : expired
        ? { eligible: false, reason: `${expired.name} has expired` }
        : { eligible: e.status === 'Active', reason: e.status === 'Active' ? null : 'Not active' }
  }

  const month = todayIso.slice(0, 7)
  const pickupsThisMonth: Record<string, number> = {}
  for (const s of shifts) {
    if (s.status === 'filled' && s.employeeId && s.date.startsWith(month)) pickupsThisMonth[s.employeeId] = (pickupsThisMonth[s.employeeId] ?? 0) + 1
  }

  const texting: TextingSetup = {
    numberMode: (sRow && text(sRow.data, 'Text Number Mode')) || 'Shared',
    quietStartMin: (sRow && minutesOf(text(sRow.data, 'Quiet Hours Start'))) ?? 22 * 60,
    quietEndMin: (sRow && minutesOf(text(sRow.data, 'Quiet Hours End'))) ?? 6 * 60,
    escalationMinutes: sNum(['Escalation Minutes', 'Escalation Timer (minutes)'], 120),
    urgentHours: sNum(['Urgent Hours', 'Urgent If Starting Within (hours)'], 4),
    numbers: numberRows.map((r) => ({
      label: text(r.data, 'Label') ?? '',
      phone: text(r.data, 'Phone Number') ?? '',
      community: text(r.data, 'Community', 'Community (blank = shared)'),
      campaignId: text(r.data, 'Campaign ID'),
      status: text(r.data, 'Status') ?? '',
    })),
  }

  const periods: SchedulePeriod[] = periodRows
    .map((r): SchedulePeriod | null => {
      const start = isoDate(text(r.data, 'Period Start'))
      const end = isoDate(text(r.data, 'Period End'))
      if (!start || !end) return null
      return { id: r.id, rowVersion: r.version, start, end, status: /publish/i.test(text(r.data, 'Status') ?? '') ? 'published' : 'draft', version: num(r.data, 'Version') ?? 1, publishedAt: text(r.data, 'Published At') }
    })
    .filter((p): p is SchedulePeriod => p !== null)

  return {
    periods,
    texting,
    availability,
    timeOff,
    hrEligibility,
    pickupsThisMonth,
    employees,
    shifts,
    meta,
    differentials,
    rules,
    weekBudget: budgetOf('week'),
    monthBudget: budgetOf('month'),
    settings,
    communityName: (sRow && text(sRow.data, 'Community Name', 'Community Name (used in texts)')) || 'Your community',
    census,
    credentials,
    ratesAvailable: payRows.length > 0,
  }
}
