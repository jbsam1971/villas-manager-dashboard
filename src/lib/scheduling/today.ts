// Staffing Calendar — the numbers behind the Executive Dashboard's "Staffing today" panel.
//
// Same rules and same coverage math as the schedule screen, so the dashboard and the schedule can never
// disagree. Pure: give it the schedule and today's date.

import { coverageForDay, shiftHours } from './calc.ts'
import { clockLabel } from './sms.ts'
import type { CoverageRule, Employee, Shift } from './types.ts'

export interface StaffingTodayShift {
  shift: string
  time: string
  required: number
  scheduled: number
  status: string
  tone: 'ok' | 'high'
}

export interface StaffingToday {
  shifts: StaffingTodayShift[]
  callOffsToday: number
  agencyHoursMtd: string
  certsExpiringIn30Days: number
}

const SHIFT_ORDER = ['Day', 'Evening', 'Night']

/** "Evening 2–10p" -> "Evening": setup names often carry the hours, which the panel shows separately. */
const plainName = (templateId: string): string => templateId.trim().split(/\s+/)[0] ?? templateId

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

export function buildStaffingToday(input: {
  today: string
  shifts: Shift[]
  employees: Employee[]
  rules: CoverageRule[]
  census: number | null
  credentials: Array<{ employeeId: string; name: string; expires: string | null }>
}): StaffingToday {
  const { today, shifts, employees, rules, census, credentials } = input

  const byShift = new Map<string, { required: number; scheduled: number }>()
  for (const row of coverageForDay(shifts, rules, today, census)) {
    const cur = byShift.get(row.templateId) ?? { required: 0, scheduled: 0 }
    cur.required += row.required
    // A shortage in one role cannot be made up by a surplus in another.
    cur.scheduled += Math.min(row.scheduled, row.required)
    byShift.set(row.templateId, cur)
  }

  const timeOf = (name: string): string => {
    const s = shifts.find((x) => x.templateId === name)
    return s ? `${clockLabel(s.startMin)} – ${clockLabel(s.endMin)}` : ''
  }

  const names = [...byShift.keys()].sort((a, b) => (SHIFT_ORDER.indexOf(plainName(a)) + 1 || 99) - (SHIFT_ORDER.indexOf(plainName(b)) + 1 || 99))
  const rows: StaffingTodayShift[] = names.map((name) => {
    const { required, scheduled } = byShift.get(name)!
    const open = Math.max(0, required - scheduled)
    return { shift: plainName(name), time: timeOf(name), required, scheduled, status: open === 0 ? 'Covered' : `${open} open`, tone: open === 0 ? 'ok' : 'high' }
  })

  const callOffsToday = shifts.filter((s) => s.date === today && s.status === 'called_off').length

  const monthStart = `${today.slice(0, 7)}-01`
  const agencyIds = new Set(employees.filter((e) => e.employmentType === 'agency').map((e) => e.id))
  const agencyHours = shifts
    .filter((s) => s.employeeId && agencyIds.has(s.employeeId) && (s.status === 'scheduled' || s.status === 'filled') && s.date >= monthStart && s.date <= today)
    .reduce((sum, s) => sum + shiftHours(s), 0)

  const expiring = new Set(
    credentials
      .filter((c) => c.expires !== null && daysBetween(today, c.expires) >= 0 && daysBetween(today, c.expires) <= 30)
      .map((c) => `${c.employeeId}|${c.name}`),
  )

  return { shifts: rows, callOffsToday, agencyHoursMtd: `${Math.round(agencyHours * 10) / 10} h`, certsExpiringIn30Days: expiring.size }
}
