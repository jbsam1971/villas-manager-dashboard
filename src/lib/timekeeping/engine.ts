// Time & Attendance — the calculation engine.
//
// One pure function, `calculateTimecard`, turns a person's punches, schedule and the community's rules into a
// timecard: lines, pay codes, hours and dollars, and exceptions. No platform calls, no clock, no randomness, so
// it gives the same answer in the browser, in tests and on a server. Tested in tests/timekeeping.test.ts.
//
// How a minute is paid. Every paid minute is looked at on its own: what day and time it falls on decides the
// weekend, holiday, evening and night premiums, and the running totals decide whether it is regular, overtime or
// double time. That is what makes overnight shifts, the workweek boundary and stacked premiums come out right
// without special cases. Dollars follow the same rule the Staffing Calendar uses, so a shift that is worked exactly
// as scheduled costs the same here as it did on the schedule: rate = base + premiums, and overtime minutes are
// paid at the overtime multiplier on that whole rate.

import { dayOfWeek, differentialPerHour, rateOn, round2, shiftHours, shiftWindow, weekStartOf } from '../scheduling/calc.ts'
import { WORKING_STATUSES } from '../scheduling/types.ts'
import type { Shift } from '../scheduling/types.ts'
import type {
  AgencyInvoiceLine,
  CalcInput,
  CodeTotals,
  EmployeeTimecard,
  ExceptionType,
  PayCode,
  Punch,
  PunchType,
  ResolutionKind,
  TimeException,
  TimecardLine,
} from './types.ts'

const DAY = 1440

// ---------------------------------------------------------------- minutes and dates

/** Minutes since 1970 for a date and a minute of that day (the same scale the schedule uses). */
export function minuteOfDate(date: string, minuteOfDay = 0): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / 60_000 + minuteOfDay
}

export function dateOfMinute(t: number): string {
  const d = new Date(Math.floor(t / DAY) * DAY * 60_000)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

const minuteInDay = (t: number): number => ((t % DAY) + DAY) % DAY

function inWindow(mod: number, start: number, end: number): boolean {
  return start < end ? mod >= start && mod < end : mod >= start || mod < end
}

// ---------------------------------------------------------------- adjustments

export type PunchAdjustment =
  | { kind: 'edit'; punchId: string; field: 'at'; newValue: number; approved: boolean }
  | { kind: 'add'; punch: Punch; approved: boolean }
  /** Ignore a punch (it stays on record; it just stops counting). */
  | { kind: 'void'; punchId: string; approved: boolean }

/**
 * The punches the engine should use: the originals with approved adjustments applied. The originals are never
 * changed. An adjustment that is not approved yet has no effect.
 */
export function applyAdjustments(punches: Punch[], adjustments: PunchAdjustment[]): Punch[] {
  const approved = adjustments.filter((a) => a.approved)
  const voided = new Set(approved.filter((a) => a.kind === 'void').map((a) => (a as { punchId: string }).punchId))
  const edited = new Map(approved.filter((a) => a.kind === 'edit').map((a) => [(a as { punchId: string }).punchId, (a as { newValue: number }).newValue]))
  const out = punches.filter((p) => !voided.has(p.id)).map((p) => (edited.has(p.id) ? { ...p, at: edited.get(p.id)! } : p))
  for (const a of approved) if (a.kind === 'add') out.push(a.punch)
  return out
}

// ---------------------------------------------------------------- pairing punches into segments

interface Segment {
  inPunch: Punch | null
  outPunch: Punch | null
  breaks: Array<{ s: number; e: number }>
  openBreak: boolean
  punches: Punch[]
}

const ORDER: Record<PunchType, number> = { out: 0, break_end: 1, in: 2, break_start: 3 }

/** Pairs a person's punches into worked segments. An "in" with no "out" or an "out" with no "in" becomes its own segment. */
function pairPunches(sorted: Punch[]): Segment[] {
  const segments: Segment[] = []
  let cur: Segment | null = null
  let breakStart: number | null = null
  const close = () => {
    if (cur) {
      if (breakStart !== null) cur.openBreak = true
      segments.push(cur)
    }
    cur = null
    breakStart = null
  }
  for (const p of sorted) {
    if (p.type === 'in') {
      close()
      cur = { inPunch: p, outPunch: null, breaks: [], openBreak: false, punches: [p] }
    } else if (p.type === 'out') {
      if (cur) {
        cur.outPunch = p
        cur.punches.push(p)
        close()
      } else {
        segments.push({ inPunch: null, outPunch: p, breaks: [], openBreak: false, punches: [p] })
      }
    } else if (p.type === 'break_start') {
      if (cur) {
        breakStart = p.at
        cur.punches.push(p)
      }
    } else if (p.type === 'break_end') {
      if (cur && breakStart !== null) {
        cur.breaks.push({ s: breakStart, e: p.at })
        breakStart = null
        cur.punches.push(p)
      }
    }
  }
  close()
  return segments
}

// ---------------------------------------------------------------- the engine

interface Piece {
  start: number
  end: number
  /** The date used for the pay rate: the shift's (or clock-in) date. */
  date: string
  owner: TimecardLine | null
  shift: Shift | null
}

interface Acc {
  hours: number
  amount: number
}

const emptyCodes = (): Record<PayCode, Acc> => ({ REG: { hours: 0, amount: 0 }, OT: { hours: 0, amount: 0 }, DT: { hours: 0, amount: 0 }, EVE: { hours: 0, amount: 0 }, NIGHT: { hours: 0, amount: 0 }, WKND: { hours: 0, amount: 0 }, HOL: { hours: 0, amount: 0 }, HOL_WORKED: { hours: 0, amount: 0 }, SICK: { hours: 0, amount: 0 }, PTO: { hours: 0, amount: 0 }, BONUS: { hours: 0, amount: 0 } })

export function calculateTimecard(input: CalcInput): EmployeeTimecard {
  const { employee, settings: S, differentials, periodStart, periodEnd, asOf } = input
  const isAgency = employee.employmentType === 'agency'
  const noOvertime = employee.flsa === 'exempt' || isAgency
  const resolutions = new Map((input.resolutions ?? []).map((r) => [r.key, r]))
  const position = (shift: Shift | null): string => shift?.positionId ?? employee.positionIds[0] ?? ''
  const inPeriod = (date: string): boolean => date >= periodStart && date <= periodEnd

  const punches = input.punches.filter((p) => p.employeeId === employee.id).sort((a, b) => a.at - b.at || ORDER[a.type] - ORDER[b.type])
  const segments = pairPunches(punches)
  const working = input.shifts
    .filter((s) => s.employeeId === employee.id && WORKING_STATUSES.includes(s.status))
    .sort((a, b) => shiftWindow(a).start - shiftWindow(b).start)
  const matched = new Set<string>()

  const exceptions: TimeException[] = []
  const lines: TimecardLine[] = []
  const pieces: Piece[] = []

  const makeException = (owned: boolean, type: ExceptionType, date: string, shiftId: string | null, anchor: string, details: string): ResolutionKind | null => {
    const key = `${employee.id}|${date}|${type}|${anchor}`
    const res = resolutions.get(key)
    if (owned) {
      exceptions.push({ key, employeeId: employee.id, date, shiftId, type, details, status: res ? 'resolved' : 'open', resolution: res?.resolution ?? null, resolvedBy: res?.resolvedBy ?? null })
    }
    return res?.resolution ?? null
  }

  /** The nearest scheduled shift not yet matched, by start (or by end when only a clock-out exists). */
  const findShift = (seg: Segment): Shift | null => {
    const byStart = seg.inPunch !== null
    const ref = (seg.inPunch ?? seg.outPunch)!.at
    let best: Shift | null = null
    let bestGap = Infinity
    for (const s of working) {
      if (matched.has(s.id)) continue
      const w = shiftWindow(s)
      const gap = Math.abs(ref - (byStart ? w.start : w.end))
      if (gap <= S.matchWindowMin && gap < bestGap) {
        best = s
        bestGap = gap
      }
    }
    if (best) matched.add(best.id)
    return best
  }

  const roundPay = (t: number): number => (S.roundingMinutes > 0 ? Math.round(t / S.roundingMinutes) * S.roundingMinutes : t)

  for (const seg of segments) {
    const clockIn = seg.inPunch?.at ?? null
    const clockOut = seg.outPunch?.at ?? null
    const anchorPunch = (seg.inPunch ?? seg.outPunch)!
    const refTime = anchorPunch.at
    const shift = findShift(seg)
    const lineDate = shift?.date ?? dateOfMinute(refTime)
    const owned = inPeriod(lineDate)
    const anchor = shift?.id ?? anchorPunch.id
    const sched = shift ? shiftWindow(shift) : null
    const keys: string[] = []
    const add = (type: ExceptionType, details: string, suffix = ''): ResolutionKind | null => {
      const key = `${employee.id}|${lineDate}|${type}|${anchor}${suffix ? `:${suffix}` : ''}`
      keys.push(key)
      return makeException(owned, type, lineDate, shift?.id ?? null, `${anchor}${suffix ? `:${suffix}` : ''}`, details)
    }

    const onClock = clockIn !== null && clockOut === null && asOf !== undefined && asOf >= clockIn && asOf - clockIn < S.maxShiftHours * 60

    const startRule = (): number | null => {
      if (!sched || clockIn === null) return null
      if (sched.start - clockIn > S.earlyToleranceMin) {
        const r = add('early_in', `Clocked in ${sched.start - clockIn} minutes before the shift`)
        return r === 'extra_time_approved' ? clockIn : sched.start
      }
      if (clockIn - sched.start > S.lateToleranceMin) {
        const r = add('late', `Clocked in ${clockIn - sched.start} minutes late`)
        return r === 'excused' ? sched.start : clockIn
      }
      return sched.start
    }
    const endRule = (): number | null => {
      if (!sched || clockOut === null) return null
      if (clockOut - sched.end > S.stayLateToleranceMin) {
        const r = add('stayed_late', `Clocked out ${clockOut - sched.end} minutes after the shift ended`)
        return r === 'extra_time_approved' ? clockOut : sched.end
      }
      return clockOut
    }

    const line: TimecardLine = {
      date: lineDate,
      kind: 'worked',
      shiftId: shift?.id ?? null,
      scheduledStart: sched?.start ?? null,
      scheduledEnd: sched?.end ?? null,
      clockIn,
      clockOut,
      inPunchId: seg.inPunch?.id ?? null,
      outPunchId: seg.outPunch?.id ?? null,
      paidStart: null,
      paidEnd: null,
      breakMinutes: 0,
      paidHours: 0,
      codes: {},
      exceptionKeys: keys,
      onTheClock: onClock,
    }
    const owner = owned ? line : null

    let paidStart: number | null = null
    let paidEnd: number | null = null

    if (clockIn === null && clockOut !== null) {
      const r = add('missed_in', 'Clocked out with no clock-in')
      if (sched && r === 'attested') {
        paidStart = sched.start
        paidEnd = endRule()
      }
    } else if (clockIn !== null && clockOut === null) {
      if (!onClock) {
        const r = add('missed_out', 'Clocked in with no clock-out')
        if (sched && r === 'attested') {
          paidStart = startRule()
          paidEnd = sched.end
        }
      }
    } else if (clockIn !== null && clockOut !== null) {
      let usable = true
      if (clockOut - clockIn > S.maxShiftHours * 60) {
        const r = add('invalid_time', `Longer than ${S.maxShiftHours} hours`, 'long')
        usable = r !== null
      }
      if (usable) {
        if (sched) {
          paidStart = startRule()
          paidEnd = endRule()
        } else {
          const r = add('unscheduled', 'Worked with no scheduled shift')
          if (r === 'unscheduled_approved') {
            paidStart = clockIn
            paidEnd = clockOut
          }
        }
      }
    }

    // Checks that flag a segment without changing its pay.
    if (seg.punches.some((p) => p.insideGeofence === false)) add('off_geofence', 'A punch was outside the location', 'geo')
    if (seg.punches.some((p) => p.isOfflineSync && p.deviceTime != null && Math.abs(p.deviceTime - p.at) > S.offlineGapMin)) add('invalid_time', 'An offline punch has a device time far from the server time', 'gap')
    if (seg.openBreak) add('invalid_time', 'A break was started but never ended', 'break')

    // Pay: apply rounding (pay only), take out the breaks.
    let breakMinutes = 0
    if (paidStart !== null && paidEnd !== null) {
      paidStart = roundPay(paidStart)
      paidEnd = roundPay(paidEnd)
    }
    if (paidStart !== null && paidEnd !== null && paidEnd > paidStart) {
      const breaks = seg.breaks.map((b) => ({ s: Math.max(b.s, paidStart!), e: Math.min(b.e, paidEnd!) })).filter((b) => b.e > b.s)
      const recorded = seg.breaks.reduce((sum, b) => sum + (b.e - b.s), 0)
      const span = clockIn !== null && clockOut !== null ? clockOut - clockIn : 0
      if (span >= S.breakAfterHours * 60 && recorded < S.breakMinutes) {
        if (S.autoDeductBreak && seg.breaks.length === 0) {
          const mid = Math.floor((paidStart + paidEnd) / 2 - S.breakMinutes / 2)
          breaks.push({ s: mid, e: mid + S.breakMinutes })
        } else {
          add('short_break', `${recorded} minute break; ${S.breakMinutes} required`)
        }
      }
      breaks.sort((a, b) => a.s - b.s)
      let cursor = paidStart
      for (const b of breaks) {
        if (b.s > cursor) pieces.push({ start: cursor, end: b.s, date: lineDate, owner, shift })
        cursor = Math.max(cursor, b.e)
        breakMinutes += b.e - b.s
      }
      if (paidEnd > cursor) pieces.push({ start: cursor, end: paidEnd, date: lineDate, owner, shift })
    }

    const paid = paidStart !== null && paidEnd !== null && paidEnd > paidStart
    line.paidStart = paid ? paidStart : null
    line.paidEnd = paid ? paidEnd : null
    line.breakMinutes = breakMinutes
    if (owned) lines.push(line)
  }

  // Scheduled shifts nobody clocked in for.
  const leaveLines: TimecardLine[] = []
  const rateFor = (date: string): number => (isAgency ? employee.agencyRate ?? rateOn(employee, date) : rateOn(employee, date))
  const leaveLine = (date: string, kind: TimecardLine['kind'], shift: Shift | null, code: 'SICK' | 'PTO' | null, hours: number, keys: string[]): TimecardLine => ({
    date,
    kind,
    shiftId: shift?.id ?? null,
    scheduledStart: shift ? shiftWindow(shift).start : null,
    scheduledEnd: shift ? shiftWindow(shift).end : null,
    clockIn: null,
    clockOut: null,
    inPunchId: null,
    outPunchId: null,
    paidStart: null,
    paidEnd: null,
    breakMinutes: 0,
    paidHours: 0,
    codes: code && !isAgency ? { [code]: { hours: round2(hours), amount: round2(hours * rateFor(date)) } } : {},
    exceptionKeys: keys,
    onTheClock: false,
  })

  for (const s of working) {
    if (matched.has(s.id) || !inPeriod(s.date)) continue
    const w = shiftWindow(s)
    if (asOf !== undefined && asOf < w.start + S.noShowAfterMin) continue
    const key = `${employee.id}|${s.date}|no_show|${s.id}`
    const r = makeException(true, 'no_show', s.date, s.id, s.id, 'Scheduled but never clocked in')
    leaveLines.push(leaveLine(s.date, r === 'sick' ? 'leave' : 'absent', s, r === 'sick' ? 'SICK' : null, shiftHours(s), [key]))
  }
  for (const s of input.shifts) {
    if (s.employeeId !== employee.id || !inPeriod(s.date)) continue
    if (s.status === 'called_off') {
      const key = `${employee.id}|${s.date}|call_off|${s.id}`
      const r = makeException(true, 'call_off', s.date, s.id, s.id, 'Called off')
      leaveLines.push(leaveLine(s.date, r === 'sick' ? 'leave' : 'absent', s, r === 'sick' ? 'SICK' : null, shiftHours(s), [key]))
    } else if (s.status === 'pto') {
      leaveLines.push(leaveLine(s.date, 'leave', s, 'PTO', shiftHours(s), []))
    }
  }
  for (const l of input.leave ?? []) {
    if (!l.approved || !inPeriod(l.date)) continue
    if (leaveLines.some((x) => x.date === l.date && x.codes[l.code])) continue
    leaveLines.push(leaveLine(l.date, 'leave', null, l.code, l.hours, []))
  }

  // ---- pay every worked minute, in order
  pieces.sort((a, b) => a.start - b.start)
  const dayCount = new Map<string, number>()
  let weekKey = ''
  let weeklyRegular = 0
  const weeklyHours: Record<string, number> = {}
  const raw = new Map<TimecardLine, Record<PayCode, Acc>>()
  const holidays = new Map(S.holidays.map((h) => [h.date, h]))
  const weeklyCap = S.weeklyOtThresholdHours * 60
  const dailyCap = S.dailyOt.thresholdHours * 60
  const dtCap = S.dailyOt.dtThresholdHours * 60


  for (const piece of pieces) {
    const owner = piece.owner
    const base = rateOn(employee, piece.date)
    const pos = position(piece.shift)
    const eveAmt = differentialPerHour(base, differentials, ['Evening'], pos)
    const nightAmt = differentialPerHour(base, differentials, ['Night'], pos)
    const wkndAmt = differentialPerHour(base, differentials, ['Weekend'], pos)
    const bonusAmt = piece.shift?.isSameDay ? piece.shift.pickupBonus : 0
    const acc = owner ? raw.get(owner) ?? emptyCodes() : null
    if (owner && acc) raw.set(owner, acc)

    for (let t = piece.start; t < piece.end; t++) {
      const date = dateOfMinute(t)
      const mod = minuteInDay(t)
      const wk = weekStartOf(date, S.weekStartsOn)
      if (wk !== weekKey) {
        weekKey = wk
        weeklyRegular = 0
      }
      const dc = (dayCount.get(date) ?? 0) + 1
      dayCount.set(date, dc)
      weeklyHours[wk] = (weeklyHours[wk] ?? 0) + 1 / 60

      let code: 'REG' | 'OT' | 'DT' = 'REG'
      let mult = 1
      if (!noOvertime) {
        if (S.dailyOt.enabled && S.dailyOt.dtEnabled && dc > dtCap) {
          code = 'DT'
          mult = S.dailyOt.dtMultiplier
        } else if (S.dailyOt.enabled && dc > dailyCap) {
          code = 'OT'
          mult = S.otMultiplier
        } else if (weeklyRegular >= weeklyCap) {
          code = 'OT'
          mult = S.otMultiplier
        } else {
          weeklyRegular++
        }
      }
      if (!acc) continue
      acc[code].hours += 1 / 60
      acc[code].amount += (base / 60) * mult

      if (inWindow(mod, S.evening.startMin, S.evening.endMin) && eveAmt > 0) {
        acc.EVE.hours += 1 / 60
        acc.EVE.amount += (eveAmt / 60) * mult
      }
      if (inWindow(mod, S.night.startMin, S.night.endMin) && nightAmt > 0) {
        acc.NIGHT.hours += 1 / 60
        acc.NIGHT.amount += (nightAmt / 60) * mult
      }
      if (S.weekendDays.includes(dayOfWeek(date)) && wkndAmt > 0) {
        acc.WKND.hours += 1 / 60
        acc.WKND.amount += (wkndAmt / 60) * mult
      }
      const holiday = holidays.get(date)
      if (holiday) {
        acc.HOL_WORKED.hours += 1 / 60
        acc.HOL_WORKED.amount += ((base * (holiday.multiplier - 1)) / 60) * mult
      }
      if (bonusAmt > 0) {
        acc.BONUS.hours += 1 / 60
        acc.BONUS.amount += (bonusAmt / 60) * mult
      }
    }
  }

  // ---- finish each line: round, and turn minutes into hours
  const agencyLines: AgencyInvoiceLine[] = []
  for (const l of lines) {
    const acc = raw.get(l)
    const worked = acc ? acc.REG.hours + acc.OT.hours + acc.DT.hours : 0
    l.paidHours = round2(worked)
    if (isAgency) {
      if (worked > 0) {
        const rate = rateFor(l.date)
        agencyLines.push({ employeeId: employee.id, date: l.date, hours: round2(worked), rate, amount: round2(worked * rate) })
      }
      continue
    }
    if (!acc) continue
    const codes: CodeTotals = {}
    for (const c of Object.keys(acc) as PayCode[]) {
      if (acc[c].hours > 1e-9) codes[c] = { hours: round2(acc[c].hours), amount: round2(acc[c].amount) }
    }
    l.codes = codes
  }

  const allLines = [...lines, ...leaveLines].sort((a, b) => a.date.localeCompare(b.date) || (a.clockIn ?? a.scheduledStart ?? 0) - (b.clockIn ?? b.scheduledStart ?? 0))

  // Leave lines for agency staff carry no pay; worked lines already hold their codes.
  const totals: CodeTotals = {}
  let paidHours = 0
  let grossPay = 0
  if (!isAgency) {
    for (const l of allLines) {
      paidHours += l.paidHours
      for (const c of Object.keys(l.codes) as PayCode[]) {
        const v = l.codes[c]!
        const t = totals[c] ?? { hours: 0, amount: 0 }
        t.hours = round2(t.hours + v.hours)
        t.amount = round2(t.amount + v.amount)
        totals[c] = t
        grossPay += v.amount
      }
    }
  } else {
    for (const l of allLines) paidHours += l.paidHours
  }

  for (const k of Object.keys(weeklyHours)) weeklyHours[k] = round2(weeklyHours[k])

  return {
    employeeId: employee.id,
    isAgency,
    lines: allLines,
    exceptions: exceptions.sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type)),
    totals,
    weeklyHours,
    paidHours: round2(paidHours),
    grossPay: round2(grossPay),
    blocking: exceptions.filter((e) => e.status === 'open').length,
    agencyLines,
  }
}
