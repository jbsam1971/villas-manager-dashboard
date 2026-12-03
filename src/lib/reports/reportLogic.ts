// Reports — small pure helpers shared by several reports: dates, ages, birthdays and day counts (tested in tests/reports.test.ts).

/** 'MM/DD/YYYY' (with or without a time after it) or 'YYYY-MM-DD' -> a Date at local noon, or null. */
export function parseDay(s: string | null | undefined): Date | null {
  if (!s) return null
  const us = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s)
  if (us) return validDate(Number(us[3]), Number(us[1]), Number(us[2]))
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (iso) return validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  return null
}

function validDate(y: number, m: number, d: number): Date | null {
  const date = new Date(y, m - 1, d, 12)
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date : null
}

/** Whole days from `from` to `to` (negative when `to` is earlier), ignoring the time of day. */
export function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate())
  return Math.round((b - a) / 86_400_000)
}

/** Age in whole years on a given day. */
export function ageOn(birth: Date, on: Date): number {
  let age = on.getFullYear() - birth.getFullYear()
  const beforeBirthday = on.getMonth() < birth.getMonth() || (on.getMonth() === birth.getMonth() && on.getDate() < birth.getDate())
  if (beforeBirthday) age--
  return age
}

export interface NextBirthday {
  date: Date
  turning: number
  daysUntil: number
}

/** The next birthday on or after `now` (a Feb 29 birthday is celebrated on Feb 28 in other years). */
export function nextBirthday(birth: Date, now: Date): NextBirthday {
  const month = birth.getMonth()
  const day = birth.getDate()
  const build = (year: number): Date => {
    const leapOk = month !== 1 || day !== 29 || new Date(year, 1, 29).getDate() === 29
    return new Date(year, month, leapOk ? day : 28, 12)
  }
  let date = build(now.getFullYear())
  if (daysBetween(now, date) < 0) date = build(now.getFullYear() + 1)
  return { date, turning: date.getFullYear() - birth.getFullYear(), daysUntil: daysBetween(now, date) }
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "5 months", "2 years 3 months", "12 days": a stay or a tenure in words. */
export function stayText(days: number): string {
  if (days < 0) return ''
  if (days < 60) return `${days} day${days === 1 ? '' : 's'}`
  const months = Math.floor(days / 30.4375)
  if (months < 24) return `${months} months`
  const years = Math.floor(months / 12)
  const rest = months % 12
  return `${years} year${years === 1 ? '' : 's'}${rest ? ` ${rest} month${rest === 1 ? '' : 's'}` : ''}`
}

/** The most common values, most frequent first: [['Hypertension', 4], ...]. Blank values are skipped. */
export function topCounts(values: Array<string | null | undefined>, limit = 3): Array<[string, number]> {
  const counts = new Map<string, number>()
  for (const v of values) {
    const k = (v ?? '').trim()
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit)
}

/** The average of numbers, rounded to one decimal place; null for an empty list. */
export function average(nums: number[]): number | null {
  return nums.length === 0 ? null : Math.round((nums.reduce((s, n) => s + n, 0) / nums.length) * 10) / 10
}
