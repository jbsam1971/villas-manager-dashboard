// Dates as the resident record shows them. The platform hands dates over as "04/11/2017 2:27PM"; the Timeline writes
// "Apr 11, 2017 · 2:27PM". These helpers make every date on the record read the second way. Pure rules, tested in
// tests/dateText.test.ts.

import { daysBetween, parseDay } from './reports/reportLogic.ts'

/** Vital signs older than this many days are flagged as possibly out of date. A choice for the record, not a platform rule. */
export const VITALS_STALE_DAYS = 30

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// 04/11/2017, optionally followed by a time: 2:27PM, 2:27 PM, 14:05.
const DATE_PATTERN = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T]+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?)?/g

/** Every platform date in the text becomes "Apr 11, 2017" (plus " · 2:27PM" when it has a time). Anything else is left alone. */
export function friendlyDates(text: string): string
export function friendlyDates(text: string | null | undefined): string | null
export function friendlyDates(text: string | null | undefined): string | null {
  if (text === null || text === undefined) return null
  return text.replace(DATE_PATTERN, (whole, m: string, d: string, y: string, hh?: string, mm?: string, ap?: string) => {
    if (!parseDay(`${m}/${d}/${y}`)) return whole
    const day = `${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}`
    if (hh === undefined || mm === undefined) return day
    let hour = Number(hh)
    let suffix = ap?.toUpperCase()
    if (!suffix) {
      // A 24-hour time: show it the way the Timeline does.
      suffix = hour >= 12 ? 'PM' : 'AM'
      hour = hour % 12 === 0 ? 12 : hour % 12
    }
    return `${day} · ${hour}:${mm}${suffix}`
  })
}

/** True when an end date ("12/08/2026") has come: today or earlier. No date, or one that cannot be read, means not ended. */
export function hasEnded(end: string | null | undefined, today: string): boolean {
  const day = parseDay(end)
  const now = parseDay(today)
  return !!day && !!now && daysBetween(day, now) >= 0
}

/** How long ago, in plain words: "today", "3 days ago", "5 months ago", "9 years ago". */
export function agoText(days: number): string {
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 60) return `${days} days ago`
  if (days < 730) return `${Math.round(days / 30.4375)} months ago`
  return `${Math.floor(days / 365.25)} years ago`
}

export interface Freshness {
  /** "Taken Apr 11, 2017 · 2:27PM · 9 years ago" */
  text: string
  /** True when the reading is old enough to need a warning. */
  stale: boolean
}

/** The caption under the latest vital signs. A reading with no readable date is called stale, never fine. */
export function vitalsFreshness(taken: string | null | undefined, today: string, staleDays: number = VITALS_STALE_DAYS): Freshness {
  const day = parseDay(taken)
  const now = parseDay(today) ?? new Date()
  if (!day) return { text: taken ? `Taken ${friendlyDates(taken)}` : 'Date taken not recorded', stale: true }
  const age = daysBetween(day, now)
  return { text: `Taken ${friendlyDates(taken)} · ${agoText(age)}`, stale: age > staleDays }
}
