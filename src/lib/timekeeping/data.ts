// Time & Attendance — reading and saving to the platform forms (see forms.ts for the ids).
//
// One read of every form the Timecards screens need, parsed into the plain shapes the engine uses, and the few writes a
// manager makes there: resolving an exception, and correcting a punch (as an adjustment: the original punch is never changed).

import { fetchAllPages } from '../formRows.ts'
import { DEMO_UNIT_ID } from '../rooms.ts'
import { fetchScheduleData, minutesOf } from '../scheduleData.ts'
import type { ScheduleData } from '../scheduleData.ts'
import { createRow, updateRow } from '../scheduleWrite.ts'
import { flag, num, text } from '../staff.ts'
import type { FormEntryDataItem } from '../formData.ts'
import { addDays, weekStartOf } from '../scheduling/calc.ts'
import { applyAdjustments, calculateTimecard, dateOfMinute } from './engine.ts'
import type { PunchAdjustment } from './engine.ts'
import { FIELD, FORM, OPTION } from './forms.ts'
import { isoToUs, minuteToPlatform, platformToMinute } from './format.ts'
import { DEFAULT_TIMEKEEPING } from './types.ts'
import type { EmployeeTimecard, ExceptionType, HolidayRule, Punch, PunchType, Resolution, ResolutionKind, TimekeepingSettings } from './types.ts'

// ---------------------------------------------------------------- reading rows

export interface Row {
  id: string
  version: number
  data: FormEntryDataItem[]
}

type RowResult = { formEntry: { id: string; rowVersion: number; data: FormEntryDataItem[] } }

const QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { id rowVersion data(fields: $fields) { name value valueAsString } } }
    }
  }
`

export async function readRows(form: string, fields: Record<string, string>): Promise<Row[]> {
  try {
    const rows = await fetchAllPages<RowResult>(QUERY, { formId: form, unitId: DEMO_UNIT_ID, fields: Object.values(fields) })
    return rows.map((r) => ({ id: r.formEntry.id, version: r.formEntry.rowVersion, data: r.formEntry.data }))
  } catch {
    return []
  }
}

// ---------------------------------------------------------------- parsing

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

const PUNCH_BY_NAME: Record<string, PunchType> = { in: 'in', out: 'out', 'break start': 'break_start', 'break end': 'break_end' }
const EXCEPTION_BY_NAME: Record<string, ExceptionType> = {
  'missed clock-in': 'missed_in',
  'missed clock-out': 'missed_out',
  'no-show': 'no_show',
  late: 'late',
  'early clock-in': 'early_in',
  'stayed late': 'stayed_late',
  unscheduled: 'unscheduled',
  'short break': 'short_break',
  'off location': 'off_geofence',
  'invalid time': 'invalid_time',
  'call-off': 'call_off',
}
const RESOLUTION_BY_NAME: Record<string, ResolutionKind> = {
  excused: 'excused',
  adjusted: 'adjusted',
  'extra time approved': 'extra_time_approved',
  'unscheduled approved': 'unscheduled_approved',
  attested: 'attested',
  sick: 'sick',
  unpaid: 'unpaid',
  absent: 'absent',
}

const lower = (s: string | null): string => (s ?? '').toLowerCase()

export interface SavedHoliday extends HolidayRule {}

export interface PeriodRow {
  id: string
  version: number
  start: string
  end: string
  status: 'open' | 'closed' | 'exported'
  deadline: string | null
}

export interface AdjustmentRow {
  id: string
  version: number
  employeeName: string
  /** Where the request came from: "phone", "manager" and so on. */
  via: string
  requestedAt: number | null
  employeeId: string
  punchId: string | null
  kind: 'change' | 'add' | 'void'
  newType: PunchType | null
  newTime: number | null
  oldValue: string | null
  newValue: string | null
  reason: string
  requestedBy: string
  status: 'pending' | 'approved' | 'denied'
  approvedBy: string | null
  decidedAt: number | null
}

export interface ResolutionRow extends Resolution {
  id: string
  employeeId: string
  date: string
  type: ExceptionType | null
  resolvedAt: number | null
}

export interface SavedTimecard {
  id: string
  version: number
  employeeId: string
  periodId: string
  status: 'open' | 'employee_confirmed' | 'supervisor_approved' | 'director_approved' | 'exported'
  /** The hours and pay saved when it was last signed: used to notice if punches changed afterwards. */
  paidHours: number | null
  grossPay: number | null
  confirmedAt: number | null
  confirmedSig: string | null
  supervisorBy: string | null
  supervisorAt: number | null
  supervisorSig: string | null
  directorBy: string | null
  directorAt: number | null
  directorSig: string | null
  reopened: number
  /** JSON list of what happened to this card (see approvals.ts parseLog). */
  changeLog: string | null
}

export interface BalanceRow {
  id: string
  periodId: string | null
  employeeId: string
  type: 'pto' | 'sick'
  entry: string
  date: string | null
  hours: number
}

export interface PeriodSettings {
  periodDays: number
  firstPeriodStart: string
  approvalDeadlineDays: number
  sickAccrualHours: number
  ptoAccrualHours: number
}

export interface TimekeepingData {
  schedule: ScheduleData
  settings: TimekeepingSettings
  periodSettings: PeriodSettings
  periods: PeriodRow[]
  punches: Punch[]
  /** Approved adjustments applied, the originals untouched. */
  effectivePunches: Punch[]
  adjustments: AdjustmentRow[]
  resolutions: ResolutionRow[]
  savedTimecards: SavedTimecard[]
  balances: BalanceRow[]
}

function isoOf(s: string | null): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s ?? '')
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null
}

function parseSettings(row: Row | undefined, holidays: HolidayRule[]): { settings: TimekeepingSettings; period: PeriodSettings } {
  const S = DEFAULT_TIMEKEEPING
  if (!row) return { settings: { ...S, holidays }, period: { periodDays: 14, firstPeriodStart: '2026-11-15', approvalDeadlineDays: 5, sickAccrualHours: 30, ptoAccrualHours: 30 } }
  const d = row.data
  const n = (names: string[], fallback: number): number => num(d, ...names) ?? fallback
  const weekDay = DAYS.indexOf(lower(text(d, 'Workweek Starts On')))
  const rounding = lower(text(d, 'Rounding'))
  const settings: TimekeepingSettings = {
    weekStartsOn: weekDay >= 0 ? weekDay : S.weekStartsOn,
    weeklyOtThresholdHours: n(['Weekly OT Hours'], S.weeklyOtThresholdHours),
    otMultiplier: n(['OT Multiplier'], S.otMultiplier),
    dailyOt: {
      enabled: flag(d, 'Daily OT On') === true,
      thresholdHours: n(['Daily OT Hours'], S.dailyOt.thresholdHours),
      dtEnabled: flag(d, 'Double Time On') === true,
      dtThresholdHours: n(['Double Time Hours'], S.dailyOt.dtThresholdHours),
      dtMultiplier: n(['Double Time Multiplier'], S.dailyOt.dtMultiplier),
    },
    breakAfterHours: n(['Break After Hours'], S.breakAfterHours),
    breakMinutes: n(['Break Minutes'], S.breakMinutes),
    autoDeductBreak: flag(d, 'Auto Deduct Break') === true,
    roundingMinutes: rounding.includes('15') ? 15 : rounding.includes('6') ? 6 : 0,
    earlyToleranceMin: n(['Early Tolerance Minutes'], S.earlyToleranceMin),
    lateToleranceMin: n(['Late Tolerance Minutes'], S.lateToleranceMin),
    stayLateToleranceMin: n(['Stay Late Tolerance Minutes'], S.stayLateToleranceMin),
    matchWindowMin: n(['Match Window Minutes'], S.matchWindowMin),
    noShowAfterMin: n(['No Show Minutes'], S.noShowAfterMin),
    missedOutAfterMin: n(['Missed Clock Out Minutes', 'Missed Clock-out Minutes'], S.missedOutAfterMin),
    maxShiftHours: n(['Max Shift Hours'], S.maxShiftHours),
    offlineGapMin: n(['Offline Gap Minutes'], S.offlineGapMin),
    evening: { startMin: minutesOf(text(d, 'Evening Start')) ?? S.evening.startMin, endMin: minutesOf(text(d, 'Evening End')) ?? S.evening.endMin },
    night: { startMin: minutesOf(text(d, 'Night Start')) ?? S.night.startMin, endMin: minutesOf(text(d, 'Night End')) ?? S.night.endMin },
    weekendDays: S.weekendDays,
    holidays: holidays.length > 0 ? holidays : S.holidays,
    holidayPaidHours: n(['Paid Holiday Hours'], S.holidayPaidHours),
  }
  return {
    settings,
    period: {
      periodDays: n(['Pay Period Days'], 14),
      firstPeriodStart: isoOf(text(d, 'First Pay Period Start')) ?? '2026-11-15',
      approvalDeadlineDays: n(['Approval Deadline Days'], 5),
      sickAccrualHours: n(['Sick Accrual Hours'], 30),
      ptoAccrualHours: n(['PTO Accrual Hours'], 30),
    },
  }
}

export async function fetchTimekeepingData(): Promise<TimekeepingData> {
  const [schedule, settingsRows, holidayRows, periodRows, punchRows, adjustmentRows, exceptionRows, timecardRows, balanceRows] = await Promise.all([
    fetchScheduleData(),
    readRows(FORM.settings, FIELD.settings),
    readRows(FORM.holidays, FIELD.holiday),
    readRows(FORM.period, FIELD.period),
    readRows(FORM.punch, FIELD.punch),
    readRows(FORM.adjustment, FIELD.adjustment),
    readRows(FORM.exception, FIELD.exception),
    // Everything except the cached lines (large, and only needed when exporting).
    readRows(FORM.timecard, Object.fromEntries(Object.entries(FIELD.timecard).filter(([k]) => k !== 'lines'))),
    readRows(FORM.balance, FIELD.balance),
  ])

  const holidays: HolidayRule[] = holidayRows
    .map((r): HolidayRule | null => {
      const date = isoOf(text(r.data, 'Holiday Date'))
      return date ? { date, name: text(r.data, 'Holiday Name') ?? 'Holiday', multiplier: num(r.data, 'Pay Multiplier') ?? 1.5 } : null
    })
    .filter((h): h is HolidayRule => h !== null)
  const { settings, period: periodSettings } = parseSettings(settingsRows[0], holidays)

  const periods: PeriodRow[] = periodRows
    .map((r): PeriodRow | null => {
      const start = isoOf(text(r.data, 'Period Start'))
      const end = isoOf(text(r.data, 'Period End'))
      if (!start || !end) return null
      const st = lower(text(r.data, 'Status'))
      return { id: r.id, version: r.version, start, end, status: st.startsWith('export') ? 'exported' : st.startsWith('clos') ? 'closed' : 'open', deadline: isoOf(text(r.data, 'Approval Deadline')) }
    })
    .filter((p): p is PeriodRow => p !== null)
    .sort((a, b) => a.start.localeCompare(b.start))

  const punches: Punch[] = punchRows
    .map((r): Punch | null => {
      const type = PUNCH_BY_NAME[lower(text(r.data, 'Punch Type'))]
      const at = platformToMinute(text(r.data, 'Recorded At'))
      const employeeId = text(r.data, 'Employee ID')
      if (!type || at === null || !employeeId) return null
      const hasLocation = text(r.data, 'Latitude') !== null
      return {
        id: r.id,
        employeeId,
        type,
        at,
        deviceTime: platformToMinute(text(r.data, 'Device Time')),
        insideGeofence: hasLocation ? flag(r.data, 'Inside Location') : null,
        isOfflineSync: flag(r.data, 'Offline Sync') === true,
      }
    })
    .filter((p): p is Punch => p !== null)

  const adjustments: AdjustmentRow[] = adjustmentRows
    .map((r): AdjustmentRow | null => {
      const employeeId = text(r.data, 'Employee ID')
      if (!employeeId) return null
      const kind = lower(text(r.data, 'Kind'))
      const st = lower(text(r.data, 'Status'))
      return {
        id: r.id,
        version: r.version,
        employeeName: text(r.data, 'Employee Name') ?? '',
        via: lower(text(r.data, 'Requested Via')),
        requestedAt: platformToMinute(text(r.data, 'Requested At')),
        employeeId,
        punchId: text(r.data, 'Punch ID'),
        kind: kind.startsWith('add') ? 'add' : kind.startsWith('void') ? 'void' : 'change',
        newType: PUNCH_BY_NAME[lower(text(r.data, 'New Punch Type'))] ?? null,
        newTime: platformToMinute(text(r.data, 'New Time')),
        oldValue: text(r.data, 'Old Value'),
        newValue: text(r.data, 'New Value'),
        reason: text(r.data, 'Reason') ?? '',
        requestedBy: text(r.data, 'Requested By') ?? '',
        status: st.startsWith('approv') ? 'approved' : st.startsWith('den') ? 'denied' : 'pending',
        approvedBy: text(r.data, 'Approved By'),
        decidedAt: platformToMinute(text(r.data, 'Decided At')),
      }
    })
    .filter((a): a is AdjustmentRow => a !== null)
    .sort((a, b) => (a.decidedAt ?? 0) - (b.decidedAt ?? 0))

  const resolutions: ResolutionRow[] = exceptionRows
    .map((r): ResolutionRow | null => {
      const key = text(r.data, 'Exception Key')
      const resolution = RESOLUTION_BY_NAME[lower(text(r.data, 'Resolution'))]
      if (!key || !resolution || !lower(text(r.data, 'Status')).startsWith('resolved')) return null
      return {
        id: r.id,
        key,
        resolution,
        resolvedBy: text(r.data, 'Resolved By') ?? '',
        employeeId: text(r.data, 'Employee ID') ?? '',
        date: isoOf(text(r.data, 'Exception Date')) ?? '',
        type: EXCEPTION_BY_NAME[lower(text(r.data, 'Exception Type'))] ?? null,
        resolvedAt: platformToMinute(text(r.data, 'Resolved At')),
      }
    })
    .filter((r): r is ResolutionRow => r !== null)

  const savedTimecards: SavedTimecard[] = timecardRows
    .map((r): SavedTimecard | null => {
      const employeeId = text(r.data, 'Employee ID')
      const periodId = text(r.data, 'Pay Period ID')
      if (!employeeId || !periodId) return null
      const st = lower(text(r.data, 'Status'))
      const status: SavedTimecard['status'] = st.startsWith('export') ? 'exported' : st.startsWith('director') ? 'director_approved' : st.startsWith('supervisor') ? 'supervisor_approved' : st.startsWith('employee') ? 'employee_confirmed' : 'open'
      return {
        id: r.id,
        version: r.version,
        employeeId,
        periodId,
        status,
        paidHours: num(r.data, 'Paid Hours'),
        grossPay: num(r.data, 'Gross Pay'),
        confirmedAt: platformToMinute(text(r.data, 'Confirmed At')),
        confirmedSig: text(r.data, 'Confirmed Signature ID'),
        supervisorBy: text(r.data, 'Supervisor Approved By'),
        supervisorAt: platformToMinute(text(r.data, 'Supervisor Approved At')),
        supervisorSig: text(r.data, 'Supervisor Signature ID'),
        directorBy: text(r.data, 'Director Approved By'),
        directorAt: platformToMinute(text(r.data, 'Director Approved At')),
        directorSig: text(r.data, 'Director Signature ID'),
        reopened: num(r.data, 'Reopened Count') ?? 0,
        changeLog: text(r.data, 'Change Log'),
      }
    })
    .filter((t): t is SavedTimecard => t !== null)

  const balances: BalanceRow[] = balanceRows
    .map((r): BalanceRow | null => {
      const employeeId = text(r.data, 'Employee ID')
      if (!employeeId) return null
      return { id: r.id, periodId: text(r.data, 'Pay Period ID'), employeeId, type: lower(text(r.data, 'Balance Type')) === 'sick' ? 'sick' : 'pto', entry: lower(text(r.data, 'Entry Type')), date: isoOf(text(r.data, 'Entry Date')), hours: num(r.data, 'Hours') ?? 0 }
    })
    .filter((b): b is BalanceRow => b !== null)

  return { schedule, settings, periodSettings, periods, punches, effectivePunches: applyAdjustments(punches, toEngineAdjustments(adjustments)), adjustments, resolutions, savedTimecards, balances }
}

/** Approved adjustments as the engine understands them. */
export function toEngineAdjustments(rows: AdjustmentRow[]): PunchAdjustment[] {
  const out: PunchAdjustment[] = []
  for (const a of rows) {
    const approved = a.status === 'approved'
    if (a.kind === 'change' && a.punchId && a.newTime !== null) out.push({ kind: 'edit', punchId: a.punchId, field: 'at', newValue: a.newTime, approved })
    else if (a.kind === 'add' && a.newType && a.newTime !== null) out.push({ kind: 'add', punch: { id: `adj-${a.id}`, employeeId: a.employeeId, type: a.newType, at: a.newTime }, approved })
    else if (a.kind === 'void' && a.punchId) out.push({ kind: 'void', punchId: a.punchId, approved })
  }
  return out
}

// ---------------------------------------------------------------- computing a period

export interface PeriodCards {
  cards: EmployeeTimecard[]
  employees: ScheduleData['employees']
}

/** The wall-clock "now" in minutes (the engine's scale). */
export function nowMinutes(): number {
  const d = new Date()
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 60_000) + d.getHours() * 60 + d.getMinutes()
}

/**
 * Builds every employee's timecard for one pay period from the saved punches, schedule and rules. Employees with
 * no shifts and no punches in the range are left out. The calculation looks one day back and two days ahead so a
 * shift spilling across the period edge is seen.
 */
export function computePeriod(data: TimekeepingData, start: string, end: string, asOf?: number): PeriodCards {
  const lookStart = addDays(weekStartOf(start, data.settings.weekStartsOn), -1)
  const lookEnd = addDays(end, 2)
  const inRange = (date: string) => date >= lookStart && date <= lookEnd
  const cards: EmployeeTimecard[] = []
  const employees: ScheduleData['employees'] = []
  for (const e of data.schedule.employees) {
    const shifts = data.schedule.shifts.filter((s) => s.employeeId === e.id && inRange(s.date))
    const punches = data.effectivePunches.filter((p) => p.employeeId === e.id && inRange(dateOfMinute(p.at)))
    const hasWork = shifts.some((s) => s.date >= start && s.date <= end) || punches.some((p) => dateOfMinute(p.at) >= start && dateOfMinute(p.at) <= end)
    if (!hasWork) continue
    const resolutions: Resolution[] = data.resolutions.filter((r) => r.employeeId === e.id || r.key.startsWith(`${e.id}|`))
    cards.push(
      calculateTimecard({
        employee: e,
        punches,
        shifts,
        periodStart: start,
        periodEnd: end,
        settings: data.settings,
        differentials: data.schedule.differentials,
        resolutions,
        asOf,
      }),
    )
    employees.push(e)
  }
  return { cards, employees }
}

// ---------------------------------------------------------------- saving

const OPTION_EXCEPTION: Record<ExceptionType, string> = OPTION.exceptionType

/** Resolves an exception by saving a "resolved" row for its key. The engine reads it on the next calculation. */
export async function resolveException(args: { key: string; employeeId: string; employeeName: string; date: string; shiftId: string | null; type: ExceptionType; details: string; resolution: ResolutionKind; resolvedBy: string; periodId?: string }): Promise<void> {
  const F = FIELD.exception
  await createRow(FORM.exception, {
    [F.employeeName]: args.employeeName,
    [F.employeeId]: args.employeeId,
    [F.key]: args.key,
    [F.date]: isoToUs(args.date),
    ...(args.shiftId ? { [F.shiftId]: args.shiftId } : {}),
    [F.type]: OPTION_EXCEPTION[args.type],
    [F.details]: args.details,
    [F.status]: OPTION.exceptionStatus.resolved,
    [F.resolution]: OPTION.resolution[args.resolution],
    [F.resolvedBy]: args.resolvedBy,
    // A manager resolving an exception: there is no separate signature on this action.
    [F.signatureId]: 'manager-action',
    [F.resolvedAt]: minuteToPlatform(nowMinutes()),
    ...(args.periodId ? { [F.periodId]: args.periodId } : {}),
  })
}

/** Saves a correction to a punch as an approved adjustment (manager edit). The original punch row is never touched. */
export async function saveAdjustment(args: {
  employeeId: string
  employeeName: string
  punchId: string | null
  kind: 'change' | 'add'
  newType?: PunchType
  oldValue: string | null
  newTime: number
  reason: string
  by: string
}): Promise<void> {
  const F = FIELD.adjustment
  const now = minuteToPlatform(nowMinutes())
  await createRow(FORM.adjustment, {
    [F.employeeName]: args.employeeName,
    [F.employeeId]: args.employeeId,
    ...(args.punchId ? { [F.punchId]: args.punchId } : {}),
    [F.kind]: args.kind === 'add' ? OPTION.adjustmentKind.add : OPTION.adjustmentKind.change,
    ...(args.newType ? { [F.newType]: OPTION.punchType[args.newType] } : {}),
    ...(args.oldValue ? { [F.oldValue]: args.oldValue } : {}),
    [F.newValue]: minuteToPlatform(args.newTime),
    [F.newTime]: minuteToPlatform(args.newTime),
    [F.reason]: args.reason,
    [F.requestedBy]: args.by,
    [F.requestedVia]: 'manager',
    [F.requestedAt]: now,
    [F.status]: OPTION.adjustmentStatus.approved,
    [F.approvedBy]: args.by,
    [F.signatureId]: 'manager-action',
    [F.decidedAt]: now,
  })
}

/** A manager approves or denies a punch fix an employee asked for. Approving makes it count (the original punch stays). */
export async function decideAdjustment(row: { id: string; version: number }, approve: boolean, by: string): Promise<void> {
  const F = FIELD.adjustment
  await updateRow(
    row.id,
    {
      [F.status]: approve ? OPTION.adjustmentStatus.approved : OPTION.adjustmentStatus.denied,
      [F.approvedBy]: by,
      [F.signatureId]: 'manager-action',
      [F.decidedAt]: minuteToPlatform(nowMinutes()),
    },
    row.version,
  )
}
