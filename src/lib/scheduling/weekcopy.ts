// Staffing Calendar — copying one week's schedule onto another.
//
// Pure planning only: it says which shifts to create and how, the screen then saves them. What is copied:
// people's regular shifts (scheduled or filled) and shifts still open from the regular schedule. What is
// not: called-off shifts, time off, cancelled shifts, and the extra open shifts a call-off created, since
// those belong to that one week.

import { addDays, weekStartOf } from './calc.ts'
import type { Shift } from './types.ts'

export interface PlannedCopy {
  sourceId: string
  date: string
  employeeId: string | null
  status: 'scheduled' | 'open'
}

export interface WeekCopyPlan {
  copies: PlannedCopy[]
  /** Set when the target week already has shifts: copying onto it would double them up. */
  blocked: string | null
}

export function planWeekCopy(shifts: Shift[], fromWeekStart: string, toWeekStart: string, weekStartsOn = 0): WeekCopyPlan {
  const inWeek = (s: Shift, start: string) => s.date >= start && s.date <= addDays(start, 6)
  const target = shifts.filter((s) => inWeek(s, toWeekStart) && s.status !== 'cancelled')
  if (weekStartOf(fromWeekStart, weekStartsOn) === weekStartOf(toWeekStart, weekStartsOn)) return { copies: [], blocked: 'Pick a different week to copy from.' }
  if (target.length > 0) return { copies: [], blocked: `That week already has ${target.length} shift${target.length === 1 ? '' : 's'}. Copying onto it would double them up.` }

  const offset = Math.round((Date.parse(`${toWeekStart}T00:00:00Z`) - Date.parse(`${fromWeekStart}T00:00:00Z`)) / 86_400_000)
  const copies: PlannedCopy[] = []
  for (const s of shifts.filter((x) => inWeek(x, fromWeekStart))) {
    const regular = s.source === 'schedule'
    if (s.employeeId && (s.status === 'scheduled' || s.status === 'filled')) {
      copies.push({ sourceId: s.id, date: addDays(s.date, offset), employeeId: s.employeeId, status: 'scheduled' })
    } else if (!s.employeeId && regular && (s.status === 'open' || s.status === 'offered')) {
      copies.push({ sourceId: s.id, date: addDays(s.date, offset), employeeId: null, status: 'open' })
    }
  }
  return { copies, blocked: copies.length === 0 ? 'There is nothing to copy from that week.' : null }
}
