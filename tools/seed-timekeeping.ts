// One-off seed for the Time & Attendance module (sandbox test data only, fictional staff).
//
// Bundled and run from the signed-in browser pane (it writes through the same /gql the dashboard uses):
//   node_modules/.bin/rolldown tools/seed-timekeeping.ts --format iife --minify --platform browser --file <out>.js
// then `window.__seed.setup()`, `.schedule()`, `.scenarios()`, `.punches()` in order. Each step is safe to look at on its own;
// `window.__seed.created` lists every row written so a run can be undone with `.undo()`.

import { fetchScheduleData } from '../src/lib/scheduleData.ts'
import { copyWeek, createShiftFrom } from '../src/lib/scheduleShiftOps.ts'
import { readShiftRows } from '../src/lib/scheduleData.ts'
import { createRow, deleteRow, updateRow } from '../src/lib/scheduleWrite.ts'
import { addDays } from '../src/lib/scheduling/calc.ts'
import { minuteOfDate } from '../src/lib/timekeeping/engine.ts'
import { FIELD, FORM, OPTION } from '../src/lib/timekeeping/forms.ts'
import { isoToUs, minuteOfDayToPlatform, minuteToPlatform } from '../src/lib/timekeeping/format.ts'
import { gql } from '../src/lib/gql.ts'

const created: Array<{ form: string; id: string }> = []
const log: string[] = []

async function add(form: string, values: Record<string, unknown>): Promise<string> {
  const row = await createRow(form, values)
  created.push({ form, id: row.id })
  return row.id
}

const PERIOD_START = '2026-11-15'
const PERIOD_END = '2026-11-28'

// ---------------------------------------------------------------- setup rows

async function setup(): Promise<string[]> {
  const S = FIELD.settings
  const existing = await gql<{ formEntries: { rows: Array<{ formEntry: { id: string } }> } }>('query($f:String!,$u:String){ formEntries(formId:$f, unitId:$u, count:5){ rows{ formEntry{ id } } } }', { f: FORM.settings, u: '111000___148502' })
  if (existing.formEntries.rows.length > 0) return ['settings already exist: setup skipped']

  await add(FORM.settings, {
    [S.weekStartsOn]: OPTION.dayOfWeek.sun,
    [S.periodDays]: '14',
    [S.firstPeriodStart]: isoToUs(PERIOD_START),
    [S.weeklyOt]: '40',
    [S.otMultiplier]: '1.5',
    [S.dailyOtOn]: false,
    [S.dailyOtHours]: '8',
    [S.dtOn]: false,
    [S.dtHours]: '12',
    [S.dtMultiplier]: '2',
    [S.breakAfterHours]: '6',
    [S.breakMinutes]: '30',
    [S.autoDeductBreak]: false,
    [S.rounding]: OPTION.rounding.none,
    [S.early]: '7',
    [S.late]: '7',
    [S.stayLate]: '15',
    [S.matchWindow]: '180',
    [S.noShow]: '15',
    [S.missedOut]: '60',
    [S.offlineGap]: '30',
    [S.maxShift]: '20',
    [S.eveningStart]: minuteOfDayToPlatform(14 * 60),
    [S.eveningEnd]: minuteOfDayToPlatform(22 * 60),
    [S.nightStart]: minuteOfDayToPlatform(22 * 60),
    [S.nightEnd]: minuteOfDayToPlatform(6 * 60),
    [S.paidHolidayHours]: '0',
    [S.approvalDeadlineDays]: '5',
    [S.sickAccrual]: '30',
    [S.ptoAccrual]: '30',
  })

  const holidays: Array<[string, string]> = [
    ["New Year's Day", '2026-01-01'],
    ['Memorial Day', '2026-05-25'],
    ['Independence Day', '2026-07-04'],
    ['Labor Day', '2026-09-07'],
    ['Thanksgiving', '2026-11-26'],
    ['Christmas', '2026-12-25'],
  ]
  for (const [name, date] of holidays) await add(FORM.holidays, { [FIELD.holiday.name]: name, [FIELD.holiday.date]: isoToUs(date), [FIELD.holiday.multiplier]: '1.5' })

  // Test location only: a made-up point, not a real community address.
  const lat = '45.7833'
  const lng = '-108.5007'
  await add(FORM.device, { [FIELD.device.name]: 'Main kiosk', [FIELD.device.type]: OPTION.deviceType.kiosk, [FIELD.device.location]: 'Front desk', [FIELD.device.latitude]: lat, [FIELD.device.longitude]: lng, [FIELD.device.active]: true })
  await add(FORM.device, { [FIELD.device.name]: 'Staff phones', [FIELD.device.type]: OPTION.deviceType.phone, [FIELD.device.location]: 'Anywhere inside the community', [FIELD.device.active]: true })
  const P = FIELD.policy
  await add(FORM.policy, {
    [P.name]: 'Everyone (default)',
    [P.devices]: [OPTION.deviceType.kiosk, OPTION.deviceType.phone],
    [P.lat]: lat,
    [P.lng]: lng,
    [P.radiusFeet]: '300',
    [P.early]: '7',
    [P.late]: '7',
    [P.stayLate]: '15',
    [P.breakAfterHours]: '6',
    [P.breakMinutes]: '30',
    [P.rounding]: OPTION.rounding.none,
    [P.photoRequired]: true,
  })

  await add(FORM.provider, { [FIELD.provider.name]: 'Generic CSV', [FIELD.provider.method]: OPTION.exportMethod.file, [FIELD.provider.auto]: false, [FIELD.provider.contactName]: 'Payroll contact (test)', [FIELD.provider.contactEmail]: 'payroll@example.com', [FIELD.provider.notes]: 'Plain CSV for any payroll system. Use an export profile to match a provider once we have its import template.', [FIELD.provider.active]: true })

  const codeNames: Record<string, string> = { REG: 'Regular hours', OT: 'Overtime', DT: 'Double time', EVE: 'Evening differential', NIGHT: 'Night differential', WKND: 'Weekend differential', HOL: 'Holiday pay', HOL_WORKED: 'Holiday worked premium', SICK: 'Sick time', PTO: 'Paid time off', BONUS: 'Pickup bonus' }
  for (const code of Object.keys(codeNames) as Array<keyof typeof OPTION.payCode>) {
    await add(FORM.codeMap, { [FIELD.codeMap.ourCode]: OPTION.payCode[code], [FIELD.codeMap.earningCode]: code, [FIELD.codeMap.earningName]: codeNames[code], [FIELD.codeMap.provider]: 'Generic CSV', [FIELD.codeMap.active]: true })
  }

  const columns = [
    { key: 'employee_id', header: 'Employee ID' },
    { key: 'payroll_id', header: 'Payroll ID' },
    { key: 'employee_name', header: 'Employee Name' },
    { key: 'period_start', header: 'Period Start' },
    { key: 'period_end', header: 'Period End' },
    { key: 'pay_code', header: 'Pay Code' },
    { key: 'earning_code', header: 'Earning Code' },
    { key: 'hours', header: 'Hours' },
    { key: 'amount', header: 'Amount' },
  ]
  await add(FORM.profile, {
    [FIELD.profile.name]: 'Generic CSV',
    [FIELD.profile.provider]: 'Generic CSV',
    [FIELD.profile.format]: OPTION.fileFormat.csv,
    [FIELD.profile.granularity]: OPTION.granularity.per_employee,
    [FIELD.profile.valueType]: OPTION.valueType.both,
    [FIELD.profile.columns]: JSON.stringify(columns),
    [FIELD.profile.dateFormat]: 'MM/DD/YYYY',
    [FIELD.profile.numberFormat]: '0.00',
    [FIELD.profile.fileNamePattern]: 'payroll_{period_start}_{period_end}_v{version}.csv',
    [FIELD.profile.encoding]: 'UTF-8',
    [FIELD.profile.delimiter]: ',',
    [FIELD.profile.headerRow]: true,
    [FIELD.profile.active]: true,
  })

  const R = FIELD.period
  await add(FORM.period, { [R.start]: isoToUs(PERIOD_START), [R.end]: isoToUs(PERIOD_END), [R.status]: OPTION.periodStatus.open, [R.deadline]: isoToUs('2026-12-03') })
  await add(FORM.period, { [R.start]: isoToUs('2026-11-29'), [R.end]: isoToUs('2026-12-12'), [R.status]: OPTION.periodStatus.open, [R.deadline]: isoToUs('2026-12-17') })

  const data = await fetchScheduleData()
  for (const e of data.employees.filter((x) => x.employmentType !== 'agency' && x.baseRate !== null)) {
    const B = FIELD.balance
    await add(FORM.balance, { [B.employeeName]: e.name, [B.employeeId]: e.id, [B.balanceType]: OPTION.balanceType.pto, [B.entryType]: OPTION.balanceEntry.carry_over, [B.date]: isoToUs(PERIOD_START), [B.hours]: '40', [B.note]: 'Starting balance (test data)' })
    await add(FORM.balance, { [B.employeeName]: e.name, [B.employeeId]: e.id, [B.balanceType]: OPTION.balanceType.sick, [B.entryType]: OPTION.balanceEntry.carry_over, [B.date]: isoToUs(PERIOD_START), [B.hours]: '24', [B.note]: 'Starting balance (test data)' })
  }
  return [`setup rows created: ${created.length}`]
}

// ---------------------------------------------------------------- schedule for the two earlier weeks

async function schedule(): Promise<string[]> {
  const out: string[] = []
  for (const to of ['2026-11-22', '2026-11-15']) {
    const data = await fetchScheduleData()
    const nameOf = (id: string) => data.employees.find((e) => e.id === id)?.name ?? id
    const r = await copyWeek({ shifts: data.shifts, fromWeekStart: '2026-11-29', toWeekStart: to, weekStartsOn: 0, createdBy: 'Seed (test data)', employeeName: nameOf })
    out.push(`week ${to}: copied ${r.created}${r.blocked ? ' blocked: ' + r.blocked : ''}`)
  }
  return out
}

/** Re-creates the week-of-11/29 shifts for people whose original rows are missing, from the identical shifts a week earlier. */
async function restoreWeek(): Promise<string[]> {
  const data = await fetchScheduleData()
  const rows = await readShiftRows()
  const byId = new Map(rows.map((r) => [r.id, r]))
  const name = (id: string | null) => data.employees.find((e) => e.id === id)?.name ?? ''
  const have = new Set(data.shifts.filter((s) => s.date >= '2026-11-29' && s.date <= '2026-12-05' && s.employeeId).map((s) => s.employeeId + '|' + s.date))
  let n = 0
  for (const s of data.shifts.filter((x) => x.date >= '2026-11-22' && x.date <= '2026-11-28' && x.employeeId && (x.status === 'scheduled' || x.status === 'filled'))) {
    const who = name(s.employeeId)
    if (!['Ana Ruiz', 'Ben Okoro', 'Luis Martinez'].includes(who)) continue
    const date = addDays(s.date, 7)
    if (have.has(s.employeeId + '|' + date)) continue
    // Luis only works Mon to Thu on nights: copy the same weekdays the other weeks have.
    const src = byId.get(s.id)
    if (!src) continue
    await createShiftFrom(src, { date, status: 'scheduled', source: 'schedule', employee: { id: s.employeeId!, name: who }, sameDay: false, createdBy: 'Seed data' })
    n++
  }
  return ['restored ' + n + ' shifts for the week of 11/29']
}

// ---------------------------------------------------------------- scenarios on the schedule

const STATUS_CALLED_OFF = '1000013___1314128'
const SHIFT_STATUS_FIELD = '1000101___3758798'

async function scenarios(): Promise<string[]> {
  const data = await fetchScheduleData()
  const name = (id: string | null) => data.employees.find((e) => e.id === id)?.name ?? ''
  // Keisha Williams calls off her Thursday 11/19 evening shift.
  const keisha = data.shifts.find((s) => s.date === '2026-11-19' && name(s.employeeId) === 'Keisha Williams' && s.status === 'scheduled')
  if (!keisha) return ["Keisha's 11/19 shift not found"]
  await updateRow(keisha.id, { [SHIFT_STATUS_FIELD]: STATUS_CALLED_OFF }, keisha.version)
  return ['Keisha Williams 11/19 evening marked called off']
}

// ---------------------------------------------------------------- punches

function hash(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return h
}

interface P {
  type: keyof typeof OPTION.punchType
  at: number
  inside?: boolean | null
  offline?: boolean
  deviceTime?: number
  device?: 'kiosk' | 'phone'
}

async function punches(): Promise<string[]> {
  const data = await fetchScheduleData()
  const name = (id: string | null) => data.employees.find((e) => e.id === id)?.name ?? ''
  const from = PERIOD_START
  const to = PERIOD_END
  const working = data.shifts.filter((s) => s.date >= from && s.date <= to && s.employeeId && (s.status === 'scheduled' || s.status === 'filled'))
  let rows = 0

  const write = async (empId: string, empName: string, shiftId: string | null, p: P) => {
    const phone = (p.device ?? 'kiosk') === 'phone'
    const F = FIELD.punch
    const values: Record<string, unknown> = {
      [F.employeeName]: empName,
      [F.employeeId]: empId,
      [F.type]: OPTION.punchType[p.type],
      [F.recordedAt]: minuteToPlatform(p.at),
      [F.deviceId]: phone ? 'Staff phones' : 'Main kiosk',
      [F.deviceTime]: minuteToPlatform(p.deviceTime ?? p.at),
      [F.photoRef]: 'demo-photo',
      [F.photoScore]: String(0.95 + (hash(empId + p.at) % 5) / 100),
      [F.offline]: p.offline === true,
    }
    if (shiftId) values[F.shiftId] = shiftId
    if (phone) {
      values[F.latitude] = '45.7834'
      values[F.longitude] = '-108.5006'
      values[F.inside] = p.inside !== false
    }
    await add(FORM.punch, values)
    rows++
  }

  for (const s of working) {
    const who = name(s.employeeId)
    const day = minuteOfDate(s.date, 0)
    const start = day + s.startMin
    const end = start + (s.endMin > s.startMin ? s.endMin - s.startMin : s.endMin + 1440 - s.startMin)
    const h = hash(s.id)
    const device: 'kiosk' | 'phone' = h % 3 === 0 ? 'phone' : 'kiosk'
    const long = end - start >= 360
    const breakStart = start + 240
    let plan: P[] = [
      { type: 'in', at: start - 4 + (h % 8), device },
      ...(long ? ([{ type: 'break_start', at: breakStart, device }, { type: 'break_end', at: breakStart + 30, device }] as P[]) : []),
      { type: 'out', at: end + (h % 9), device },
    ]
    const key = `${who}|${s.date}`
    if (key === 'Maria Torres|2026-11-17') plan = plan.filter((p) => p.type !== 'out') // missed clock-out
    if (key === 'Ben Okoro|2026-11-16') plan[0] = { type: 'in', at: start + 20, device } // late
    if (key === 'Dana Price|2026-11-18') plan[plan.length - 1] = { type: 'out', at: end + 40, device } // stays late
    if (key === 'Dana Price|2026-11-19') plan = [] // no-show
    if (key === 'Luis Martinez|2026-11-17') plan = plan.map((p) => (p.type === 'break_end' ? { ...p, at: breakStart + 10 } : p)) // short break
    if (key === 'Priya Nair|2026-11-20') plan[0] = { type: 'in', at: start - 20, device } // clocked in early
    if (key === 'Luis Martinez|2026-11-18') plan[0] = { type: 'in', at: start - 2, device: 'phone', inside: false } // outside the location
    if (key === 'Ana Ruiz|2026-11-24') plan[plan.length - 1] = { type: 'out', at: end + 5, device: 'phone', offline: true, deviceTime: end + 5 - 45 } // offline punch with a far-off device clock
    for (const p of plan) await write(s.employeeId!, who, s.id, p)
  }

  // Sam Patel works an unscheduled 8:00 to 2:00 on Wed 11/18.
  const sam = data.employees.find((e) => e.name === 'Sam Patel')
  if (sam) {
    const d = minuteOfDate('2026-11-18', 0)
    for (const p of [
      { type: 'in', at: d + 480 },
      { type: 'break_start', at: d + 660 },
      { type: 'break_end', at: d + 690 },
      { type: 'out', at: d + 840 },
    ] as P[]) await write(sam.id, sam.name, null, p)
  }
  return [`punches written: ${rows} for ${working.length} shifts, plus Sam Patel's unscheduled shift`]
}

async function undo(): Promise<string> {
  let n = 0
  for (const c of [...created].reverse()) {
    try {
      await deleteRow(c.id)
      n++
    } catch {
      /* already gone */
    }
  }
  created.length = 0
  return `removed ${n} rows`
}

;(window as unknown as { __seed: unknown }).__seed = {
  setup: () => setup().catch((e) => ['ERROR ' + (e?.message ?? e)]),
  schedule: () => schedule().catch((e) => ['ERROR ' + (e?.message ?? e)]),
  restore: () => restoreWeek().catch((e) => ['ERROR ' + (e?.message ?? e)]),
  scenarios: () => scenarios().catch((e) => ['ERROR ' + (e?.message ?? e)]),
  punches: () => punches().catch((e) => ['ERROR ' + (e?.message ?? e)]),
  undo,
  created,
  log,
  addDays,
}
