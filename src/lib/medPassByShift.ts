// Real "Med pass by shift" data for the Executive Dashboard, replacing
// placeholders/morningHuddle.ts's getMedPassByShift() sample numbers.
//
// Reads YESTERDAY's MAR rows for the whole Demo Unit (the same MAR form
// EmarMedPass/emarData.ts writes to) and buckets each dose into Day
// (6a-2p), Evening (2p-10p) or Night (10p-6a) by its Sched Admin Time, then
// reports what fraction in each shift was given on time, given late,
// refused, or missed.
//
// JUDGMENT CALLS below (no real data backs these distinctions — documented
// so a reviewer can see exactly what was assumed, not presented as fact):
//
// - Sched Admin Time is often a loose label (AM, Breakfast, Bedtime...), not
//   an exact clock time. Each label is mapped to an approximate expected
//   clock time (LABEL_ANCHOR_MINUTES below) so "on time" vs "late" can be
//   judged at all. A specific clock-time option (e.g. "7:30am") is its own
//   exact anchor — no guessing needed there.
// - "On time" = administered at or within 60 minutes after that anchor (an
//   early dose is never counted late). "Late" = more than 60 minutes after.
// - Only "Refused" gets its own bucket, matching the dashboard tile's 4
//   categories. The MAR form's other exception options (Med on hold,
//   Absent, Sleeping, Medication unavailable, PRN not needed, Other) are
//   folded into "missed" — none of them mean the dose was actually given.
// - `prnChecksDue` approximates "a PRN effectiveness follow-up is still
//   open" as: administered yesterday, a Pre Pain Level was recorded, and no
//   Post Pain Level yet. This is a proxy, not a real "due" rule (no real
//   follow-up-deadline field exists on this form) — it may overcount checks
//   that genuinely aren't due yet.

import { fetchAllAsResponse } from './formRows.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { getField, getOptionText } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'

const MAR_FORM_ID = '1000001___1115023'

const FIELD_CREATION_DATE = '1000101___199797' // "Creation Date"
const FIELD_SCHED_ADMIN_TIME = '1000101___199799' // "Sched Admin Time"
const FIELD_DATE_TIME_ADMINISTERED = '1000101___199803' // "Date/Time Administered"
const FIELD_EXCEPTION = '1000101___2200798' // "Exception"
const FIELD_PRE_PAIN_LEVEL = '1000101___2609162' // "Pre Pain Level"
const FIELD_POST_PAIN_LEVEL = '1000101___2609182' // "Post Pain Level"

const FIELD_IDS = [
  FIELD_CREATION_DATE,
  FIELD_SCHED_ADMIN_TIME,
  FIELD_DATE_TIME_ADMINISTERED,
  FIELD_EXCEPTION,
  FIELD_PRE_PAIN_LEVEL,
  FIELD_POST_PAIN_LEVEL,
]

const MAR_QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $filter: [QueryFilterInput!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, count: 100, start: $start, filter: $filter) {
      totalSize
      rows { formEntry { data(fields: $fields) { name value valueAsString } } }
    }
  }
`

interface MarRow {
  formEntry: { data: FormEntryDataItem[] }
}

/** `MM/DD/YYYY`, zero-padded — the format `QueryFilterInput.value` requires for a DATE field (confirmed live in emarData.ts). */
function formatDateForFilter(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${mm}/${dd}/${date.getFullYear()}`
}

export type ShiftKey = 'Day' | 'Evening' | 'Night'

const SHIFT_ORDER: ShiftKey[] = ['Day', 'Evening', 'Night']
const SHIFT_WINDOW_LABEL: Record<ShiftKey, string> = { Day: '6a–2p', Evening: '2p–10p', Night: '10p–6a' }

/** Anchor clock time (minutes since midnight) for each loose Sched Admin Time label — see module header. */
const LABEL_ANCHOR_MINUTES: Record<string, number> = {
  AM: 8 * 60,
  Breakfast: 8 * 60,
  Morning: 9 * 60,
  Lunch: 12 * 60,
  PM: 17 * 60,
  Afternoon: 15 * 60,
  Dinner: 17 * 60,
  Bedtime: 21 * 60,
  Graveyard: 2 * 60,
}

function minutesFromClockLabel(label: string): number | null {
  const m = label.match(/^(\d{1,2}):(\d{2})(am|pm)$/i)
  if (!m) return null
  let hour = Number.parseInt(m[1], 10) % 12
  if (m[3].toLowerCase() === 'pm') hour += 12
  return hour * 60 + Number.parseInt(m[2], 10)
}

function anchorMinutesFor(schedLabel: string | null): number | null {
  if (!schedLabel) return null
  const clock = minutesFromClockLabel(schedLabel)
  if (clock !== null) return clock
  return LABEL_ANCHOR_MINUTES[schedLabel] ?? null
}

function shiftForMinutes(minutes: number): ShiftKey {
  if (minutes >= 6 * 60 && minutes < 14 * 60) return 'Day'
  if (minutes >= 14 * 60 && minutes < 22 * 60) return 'Evening'
  return 'Night'
}

/** Parses the trailing clock time off BlueStep's own "11/25/2026 3:07PM" format. */
function minutesFromAdministeredString(valueAsString: string): number | null {
  const m = valueAsString.match(/(\d{1,2}):(\d{2})(AM|PM)\s*$/i)
  if (!m) return null
  let hour = Number.parseInt(m[1], 10) % 12
  if (m[3].toUpperCase() === 'PM') hour += 12
  return hour * 60 + Number.parseInt(m[2], 10)
}

/** Minutes between two clock times, normalized across midnight (e.g. anchor 2:00am vs given 11:55pm is ~5 min, not ~22h). */
function minutesAfter(givenMinutes: number, anchorMinutes: number): number {
  let diff = givenMinutes - anchorMinutes
  if (diff > 720) diff -= 1440
  if (diff < -720) diff += 1440
  return diff
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

/** How one MAR row counts: given on time, given late, refused, or missed; null when its scheduled time can't be read. */
export type DoseOutcome = 'onTime' | 'late' | 'refused' | 'missed'

export function doseOutcome(schedLabel: string | null, exceptionText: string | null, administeredAt: string | null): DoseOutcome | null {
  const anchor = anchorMinutesFor(schedLabel)
  if (anchor === null) return null
  if (exceptionText === 'Refused') return 'refused'
  if (!administeredAt) return 'missed'
  const givenMinutes = minutesFromAdministeredString(administeredAt)
  const lateBy = givenMinutes === null ? 0 : minutesAfter(givenMinutes, anchor)
  return lateBy <= 60 ? 'onTime' : 'late'
}

/** Doses and doses given on time, per day ("YYYY-MM-DD", by the MAR row's Creation Date), from `from` up to (not including) `until`. */
export async function fetchMedPassDaily(from: Date, until: Date): Promise<Map<string, { doses: number; onTime: number }>> {
  const data = await fetchAllAsResponse<MarRow>(MAR_QUERY, {
    formId: MAR_FORM_ID,
    unitId: DEMO_UNIT_ID,
    fields: FIELD_IDS,
    filter: [
      { fieldId: FIELD_CREATION_DATE, operation: '>=', value: formatDateForFilter(from) },
      { fieldId: FIELD_CREATION_DATE, operation: '<', value: formatDateForFilter(until) },
    ],
  })
  const out = new Map<string, { doses: number; onTime: number }>()
  for (const row of data.formEntries.rows) {
    const d = row.formEntry.data
    const outcome = doseOutcome(getOptionText(getField(d, 'Sched Admin Time')), getOptionText(getField(d, 'Exception')), getField(d, 'Date/Time Administered')?.valueAsString || null)
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(getField(d, 'Creation Date')?.valueAsString ?? '')
    if (outcome === null || !m) continue
    const day = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
    const t = out.get(day) ?? { doses: 0, onTime: 0 }
    t.doses++
    if (outcome === 'onTime') t.onTime++
    out.set(day, t)
  }
  return out
}

/**
 * Minutes a dose is overdue right now, or null when it isn't: not given, no exception recorded, and more than 60 minutes past
 * its scheduled time (the same anchor and 60-minute window as "on time" above). For today's doses only.
 */
export function minutesOverdue(schedLabel: string | null, exceptionText: string | null, administeredAt: string | null, nowMinutes: number): number | null {
  const anchor = anchorMinutesFor(schedLabel)
  if (anchor === null || administeredAt || exceptionText) return null
  const late = nowMinutes - anchor
  return late > 60 ? late : null
}

/** Today's doses that are overdue right now: how many, and the longest wait in minutes. */
export async function fetchOverdueToday(now: Date): Promise<{ count: number; oldestMinutes: number }> {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
  const data = await fetchAllAsResponse<MarRow>(MAR_QUERY, {
    formId: MAR_FORM_ID,
    unitId: DEMO_UNIT_ID,
    fields: FIELD_IDS,
    filter: [
      { fieldId: FIELD_CREATION_DATE, operation: '>=', value: formatDateForFilter(today) },
      { fieldId: FIELD_CREATION_DATE, operation: '<', value: formatDateForFilter(tomorrow) },
    ],
  })
  const nowMin = now.getHours() * 60 + now.getMinutes()
  let count = 0
  let oldestMinutes = 0
  for (const row of data.formEntries.rows) {
    const d = row.formEntry.data
    const late = minutesOverdue(getOptionText(getField(d, 'Sched Admin Time')), getOptionText(getField(d, 'Exception')), getField(d, 'Date/Time Administered')?.valueAsString || null, nowMin)
    if (late === null) continue
    count++
    oldestMinutes = Math.max(oldestMinutes, late)
  }
  return { count, oldestMinutes }
}

interface ShiftTally {
  doses: number
  onTime: number
  late: number
  missed: number
  refused: number
}

function emptyTally(): ShiftTally {
  return { doses: 0, onTime: 0, late: 0, missed: 0, refused: 0 }
}

export interface ShiftMedPass {
  shift: ShiftKey
  time: string
  doses: number
  onTimePercent: number
  latePercent: number
  missedPercent: number
  refusedPercent: number
}

export interface MedPassByShiftResult {
  shifts: ShiftMedPass[]
  prnChecksDue: number
}

/** Fetches and buckets yesterday's real med-pass doses for the Demo Unit. See module header for the judgment calls. */
export async function fetchMedPassByShiftYesterday(): Promise<MedPassByShiftResult> {
  const now = new Date()
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())

  const data = await fetchAllAsResponse<MarRow>(MAR_QUERY, {
    formId: MAR_FORM_ID,
    unitId: DEMO_UNIT_ID,
    fields: FIELD_IDS,
    filter: [
      { fieldId: FIELD_CREATION_DATE, operation: '>=', value: formatDateForFilter(yesterday) },
      { fieldId: FIELD_CREATION_DATE, operation: '<', value: formatDateForFilter(today) },
    ],
  })

  const tallies: Record<ShiftKey, ShiftTally> = { Day: emptyTally(), Evening: emptyTally(), Night: emptyTally() }
  let prnChecksDue = 0

  for (const row of data.formEntries.rows) {
    const d = row.formEntry.data
    const schedLabel = getOptionText(getField(d, 'Sched Admin Time'))
    const anchor = anchorMinutesFor(schedLabel)
    if (anchor === null) continue // no recognizable scheduled time to bucket this row by shift

    const shift = shiftForMinutes(anchor)
    const tally = tallies[shift]
    tally.doses += 1

    const exceptionText = getOptionText(getField(d, 'Exception'))
    const administeredAt = getField(d, 'Date/Time Administered')?.valueAsString || null

    if (exceptionText === 'Refused') {
      tally.refused += 1
    } else if (administeredAt) {
      const givenMinutes = minutesFromAdministeredString(administeredAt)
      const lateBy = givenMinutes === null ? 0 : minutesAfter(givenMinutes, anchor)
      if (lateBy <= 60) tally.onTime += 1
      else tally.late += 1

      const prePain = getField(d, 'Pre Pain Level')?.value
      const postPain = getField(d, 'Post Pain Level')?.value
      if (prePain != null && postPain == null) prnChecksDue += 1
    } else {
      tally.missed += 1
    }
  }

  const shifts: ShiftMedPass[] = SHIFT_ORDER.map((key) => {
    const t = tallies[key]
    const total = t.doses || 1
    return {
      shift: key,
      time: SHIFT_WINDOW_LABEL[key],
      doses: t.doses,
      onTimePercent: round1((t.onTime / total) * 100),
      latePercent: round1((t.late / total) * 100),
      missedPercent: round1((t.missed / total) * 100),
      refusedPercent: round1((t.refused / total) * 100),
    }
  })

  return { shifts, prnChecksDue }
}
