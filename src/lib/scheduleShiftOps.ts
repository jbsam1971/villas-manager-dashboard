// Staffing Calendar — whole-shift operations that save to the schedule forms: record a call-off, copy a
// week, publish a week. Kept apart from scheduleWrite.ts (offers, messages, the claim store) so each file
// stays small. The rules they follow are in scheduling/ (weekcopy.ts) and are tested there.

import { addDays } from './scheduling/calc.ts'
import type { MovePlan } from './scheduling/move.ts'
import { planWeekCopy } from './scheduling/weekcopy.ts'
import type { Shift, ShiftStatus } from './scheduling/types.ts'
import { mapShiftRow, readShiftRows } from './scheduleData.ts'
import type { EntryRow, SchedulePeriod } from './scheduleData.ts'
import { GqlError } from './gql.ts'
import { createRow, logChange, platformDateTime, updateRow } from './scheduleWrite.ts'

const P = '1000101___'
const OPT = (n: number) => `1000013___${n}`
const SHIFT_FIELD = (n: number) => `${P}${3758789 + n}`

/** Schedule Shift field positions (Shift Date = 0 ... Created By = 16). */
const SF = { date: 0, name: 1, start: 2, end: 3, brk: 4, position: 5, unit: 6, empName: 7, empId: 8, status: 9, source: 10, sameDay: 11, bonus: 12, diffs: 13, notes: 15, createdBy: 16 }

const SHIFT_FORM = '1000001__FID_scheduleShift'
const CALL_OFF_FORM = '1000001__FID_scheduleCallOff'
const PERIOD_FORM = '1000001__FID_schedulePeriod'

const STATUS_OPTION: Record<ShiftStatus, string> = {
  scheduled: OPT(1314124),
  open: OPT(1314125),
  offered: OPT(1314126),
  filled: OPT(1314127),
  called_off: OPT(1314128),
  pto: OPT(1314129),
  cancelled: OPT(1314130),
}
const SOURCE_OPTION = { schedule: OPT(1314144), call_off: OPT(1314145), pto_release: OPT(1314146), no_show: OPT(1314147), manual: OPT(1314148) }
const CALL_OFF_CHANNEL_MANAGER = OPT(1314133)

const CALL_OFF = { shiftId: `${P}3758816`, employeeName: `${P}3758817`, employeeId: `${P}3758818`, reportedAt: `${P}3758819`, reportedBy: `${P}3758820`, channel: `${P}3758821`, reason: `${P}3758822` }
const PERIOD = { start: `${P}3758857`, end: `${P}3758858`, status: `${P}3758859`, publishedBy: `${P}3758860`, publishedAt: `${P}3758861`, version: `${P}3758862` }
const PERIOD_STATUS = { draft: OPT(1314138), published: OPT(1314139) }

const usDate = (iso: string): string => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`

/** A new Schedule Shift row built from an existing one (same times, position, unit, bonus, differentials). */
export async function createShiftFrom(
  row: EntryRow,
  o: { date: string; status: ShiftStatus; source: keyof typeof SOURCE_OPTION; employee: { id: string; name: string } | null; sameDay: boolean; createdBy: string; notes?: string },
): Promise<string> {
  const raw = (label: string): string | null => {
    const v = row.data.find((d) => d.name === label)?.valueAsString
    return v === undefined || v === null || v === '' ? null : String(v)
  }
  const values: Record<string, unknown> = {
    [SHIFT_FIELD(SF.date)]: usDate(o.date),
    [SHIFT_FIELD(SF.status)]: STATUS_OPTION[o.status],
    [SHIFT_FIELD(SF.source)]: SOURCE_OPTION[o.source],
    [SHIFT_FIELD(SF.sameDay)]: o.sameDay,
    [SHIFT_FIELD(SF.createdBy)]: o.createdBy,
    [SHIFT_FIELD(SF.empName)]: o.employee?.name ?? null,
    [SHIFT_FIELD(SF.empId)]: o.employee?.id ?? null,
  }
  const copied: Array<[string, number]> = [
    ['Shift Name', SF.name],
    ['Start Time', SF.start],
    ['End Time', SF.end],
    ['Break Minutes', SF.brk],
    ['Position', SF.position],
    ['Unit or Hall', SF.unit],
    ['Pickup Bonus Per Hour', SF.bonus],
  ]
  for (const [label, idx] of copied) {
    const v = raw(label)
    if (v !== null) values[SHIFT_FIELD(idx)] = v
  }
  const diffs = raw('Differentials')
  if (diffs) values[SHIFT_FIELD(SF.diffs)] = diffs.split(/,\s*/)
  if (o.notes) values[SHIFT_FIELD(SF.notes)] = o.notes
  return (await createRow(SHIFT_FORM, values)).id
}

async function shiftRowById(id: string): Promise<EntryRow> {
  const row = (await readShiftRows()).find((r) => r.id === id)
  if (!row) throw new Error('That shift no longer exists.')
  return row
}

export interface CallOffResult {
  /** The new open shift created from the call-off, ready to fill. */
  openShiftId: string
}

/**
 * Records that a scheduled person is not coming: the shift is marked "Called off", the call-off and the change are
 * logged, and the same hours reappear as an open shift (same-day if it is today) so the open-shift flow can fill it.
 */
export async function recordCallOff(shiftId: string, args: { reportedBy: string; reason: string; today: string; employeeName: (id: string) => string }): Promise<CallOffResult> {
  const row = await shiftRowById(shiftId)
  const mapped = mapShiftRow(row)
  if (!mapped) throw new Error('That shift could not be read.')
  const shift = mapped.shift
  if (!shift.employeeId || (shift.status !== 'scheduled' && shift.status !== 'filled')) throw new Error('Only a shift someone is scheduled to work can be called off.')
  const name = args.employeeName(shift.employeeId)
  const now = new Date()

  // The version check means a shift that changed a moment ago is refused instead of overwritten.
  await updateRow(shiftId, { [SHIFT_FIELD(SF.status)]: STATUS_OPTION.called_off }, shift.version)
  await createRow(CALL_OFF_FORM, {
    [CALL_OFF.shiftId]: shiftId,
    [CALL_OFF.employeeName]: name,
    [CALL_OFF.employeeId]: shift.employeeId,
    [CALL_OFF.reportedAt]: platformDateTime(now),
    [CALL_OFF.reportedBy]: args.reportedBy,
    [CALL_OFF.channel]: CALL_OFF_CHANNEL_MANAGER,
    [CALL_OFF.reason]: args.reason,
  })
  const openShiftId = await createShiftFrom(row, {
    date: shift.date,
    status: 'open',
    source: 'call_off',
    employee: null,
    sameDay: shift.date === args.today,
    createdBy: 'Call-off',
    notes: `Covers ${name}'s call-off`,
  })
  await logChange({ shiftId, changeType: 'Updated', oldEmployee: name, newEmployee: null, changedBy: args.reportedBy, reason: `Called off: ${args.reason}`, at: now.toISOString() })
  return { openShiftId }
}

export interface CopyWeekResult {
  created: number
  blocked: string | null
}

/** Copies one week's regular schedule onto an empty week (see scheduling/weekcopy.ts for exactly what is copied). */
export async function copyWeek(args: {
  shifts: Shift[]
  fromWeekStart: string
  toWeekStart: string
  weekStartsOn: number
  createdBy: string
  employeeName: (id: string) => string
}): Promise<CopyWeekResult> {
  const plan = planWeekCopy(args.shifts, args.fromWeekStart, args.toWeekStart, args.weekStartsOn)
  if (plan.blocked) return { created: 0, blocked: plan.blocked }
  const rows = await readShiftRows()
  let created = 0
  for (const c of plan.copies) {
    const source = rows.find((r) => r.id === c.sourceId)
    if (!source) continue
    await createShiftFrom(source, {
      date: c.date,
      status: c.status,
      source: 'schedule',
      employee: c.employeeId ? { id: c.employeeId, name: args.employeeName(c.employeeId) } : null,
      sameDay: false,
      createdBy: args.createdBy,
      notes: `Copied from week of ${args.fromWeekStart}`,
    })
    created++
  }
  return { created, blocked: null }
}

/** Marks a week Published (creating its period row if it has none); each re-publish of a published week bumps the version. */
export async function publishWeek(args: { weekStart: string; period: SchedulePeriod | null; publishedBy: string }): Promise<number> {
  const at = platformDateTime(new Date())
  if (args.period) {
    const version = args.period.status === 'published' ? args.period.version + 1 : args.period.version
    await updateRow(
      args.period.id,
      { [PERIOD.status]: PERIOD_STATUS.published, [PERIOD.publishedBy]: args.publishedBy, [PERIOD.publishedAt]: at, [PERIOD.version]: String(version) },
      args.period.rowVersion,
    )
    return version
  }
  await createRow(PERIOD_FORM, {
    [PERIOD.start]: usDate(args.weekStart),
    [PERIOD.end]: usDate(addDays(args.weekStart, 6)),
    [PERIOD.status]: PERIOD_STATUS.published,
    [PERIOD.publishedBy]: args.publishedBy,
    [PERIOD.publishedAt]: at,
    [PERIOD.version]: '1',
  })
  return 1
}

/** Puts a published week back to Draft (used when the schedule is being reworked). */
export async function unpublishWeek(period: SchedulePeriod): Promise<void> {
  await updateRow(period.id, { [PERIOD.status]: PERIOD_STATUS.draft }, period.rowVersion)
}

/**
 * A scheduled person has not clocked in: the same hours reappear as an open shift (source "No-show") so the offers can start,
 * while the original shift stays on the schedule until a supervisor decides (the person may still arrive).
 */
export async function startNoShowCoverage(shiftId: string, args: { today: string; employeeName: string }): Promise<string> {
  const row = await shiftRowById(shiftId)
  const mapped = mapShiftRow(row)
  if (!mapped) throw new Error('That shift could not be read.')
  const shift = mapped.shift
  const openId = await createShiftFrom(row, {
    date: shift.date,
    status: 'open',
    source: 'no_show',
    employee: null,
    sameDay: shift.date === args.today,
    createdBy: 'No-show check',
    notes: `Covers ${args.employeeName}, who has not clocked in`,
  })
  await logChange({ shiftId, changeType: 'Updated', oldEmployee: args.employeeName, newEmployee: null, changedBy: 'No-show check', reason: 'No clock-in: an open shift was started to cover it', at: new Date().toISOString() })
  return openId
}

// ---------------------------------------------------------------- moving a shift (drag and drop, the Move form, Undo)

/** Differential Type option ids (Setup: Differentials rows in the sandbox). Keyed by lower-case name. */
const DIFFERENTIAL_OPTION: Record<string, string> = { evening: OPT(1314037), night: OPT(1314038), weekend: OPT(1314039), holiday: OPT(1314040), 'pickup bonus': OPT(1314041) }

/** The saved values for a shift's date, person, status, same-day flag and (optionally) differentials. */
function placementValues(s: Pick<Shift, 'date' | 'employeeId' | 'status' | 'isSameDay' | 'differentialTypes'>, employeeName: string | null, includeDifferentials: boolean): Record<string, unknown> {
  const values: Record<string, unknown> = {
    [SHIFT_FIELD(SF.date)]: usDate(s.date),
    [SHIFT_FIELD(SF.empName)]: s.employeeId ? employeeName : null,
    [SHIFT_FIELD(SF.empId)]: s.employeeId,
    [SHIFT_FIELD(SF.status)]: STATUS_OPTION[s.status],
    [SHIFT_FIELD(SF.sameDay)]: s.isSameDay,
  }
  // The platform wants the option ids of the Differential Type list (not the names).
  if (includeDifferentials) values[SHIFT_FIELD(SF.diffs)] = s.differentialTypes.map((t) => DIFFERENTIAL_OPTION[t.toLowerCase()]).filter((id): id is string => Boolean(id))
  return values
}

async function saveWithVersion(shiftId: string, values: Record<string, unknown>, expectedVersion: number): Promise<number> {
  try {
    return (await updateRow(shiftId, values, expectedVersion)).rowVersion
  } catch (err) {
    // The platform's version check: somebody else saved this shift after it was read here.
    if (err instanceof GqlError && err.code === 'CONCURRENT_MODIFICATION') throw new Error('Someone changed this shift a moment ago, so nothing was saved. The schedule has been refreshed: look again and retry.')
    throw err
  }
}

export interface MoveResult {
  /** The shift's version after saving (needed to undo). */
  version: number
}

/**
 * Saves a planned move (see scheduling/move.ts): new day and/or person, and the Weekend pay tag if the day changed. The
 * version check refuses the save if the shift changed since it was read. The change is written to the Shift Change Log.
 */
export async function moveShift(args: { plan: MovePlan; original: Shift; fromName: string | null; toName: string | null; changedBy: string }): Promise<MoveResult> {
  const { plan, original } = args
  const diffsChanged = plan.moved.differentialTypes.join('|') !== original.differentialTypes.join('|')
  const version = await saveWithVersion(original.id, placementValues(plan.moved, args.toName, diffsChanged), original.version)
  await logChange({
    shiftId: original.id,
    changeType: plan.kind === 'assign_open' ? 'Assigned' : 'Updated',
    oldEmployee: args.fromName,
    newEmployee: args.toName,
    changedBy: args.changedBy,
    reason: plan.summary,
    at: new Date().toISOString(),
  })
  return { version }
}

/** Puts a just-moved shift back exactly as it was (the Undo button). Refused if the shift changed again in between. */
export async function undoMove(args: { original: Shift; originalName: string | null; currentName: string | null; savedVersion: number; changedBy: string }): Promise<void> {
  const { original } = args
  await saveWithVersion(original.id, placementValues(original, args.originalName, true), args.savedVersion)
  await logChange({
    shiftId: original.id,
    changeType: 'Updated',
    oldEmployee: args.currentName,
    newEmployee: args.originalName,
    changedBy: args.changedBy,
    reason: 'Move undone: the shift is back where it was.',
    at: new Date().toISOString(),
  })
}
