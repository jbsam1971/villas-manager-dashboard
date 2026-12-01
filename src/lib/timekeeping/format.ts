// Time & Attendance — converting between the engine's "minutes since 1970" and the platform's text formats.
//
// The platform shows date-times as "11/30/2026 9:05AM" and dates as "11/30/2026". The engine works in minutes on the wall
// clock (no time zone), so reading and writing is just a matter of splitting those strings.

import { dateOfMinute, minuteOfDate } from './engine.ts'

/** 1_000 minutes since 1970 -> "MM/DD/YYYY h:mmAM". */
export function minuteToPlatform(t: number): string {
  const date = dateOfMinute(t)
  const mod = ((t % 1440) + 1440) % 1440
  const h24 = Math.floor(mod / 60)
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(0, 4)} ${h12}:${String(mod % 60).padStart(2, '0')}${h24 >= 12 ? 'PM' : 'AM'}`
}

/** "11/30/2026 9:05AM" (or "9:05 AM") -> minutes since 1970, or null if it does not read as a date-time. */
export function platformToMinute(s: string | null | undefined): number | null {
  if (!s) return null
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})\s*(AM|PM)?)?/i.exec(s.trim())
  if (!m) return null
  const date = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
  if (m[4] === undefined) return minuteOfDate(date, 0)
  const suffix = m[6]?.toUpperCase()
  const hour = suffix ? (Number(m[4]) % 12) + (suffix === 'PM' ? 12 : 0) : Number(m[4])
  return minuteOfDate(date, hour * 60 + Number(m[5]))
}

/** 'YYYY-MM-DD' -> "MM/DD/YYYY". */
export function isoToUs(date: string): string {
  return `${date.slice(5, 7)}/${date.slice(8, 10)}/${date.slice(0, 4)}`
}

/** 840 (minutes after midnight) -> "2:00PM", the platform's time-only format. */
export function minuteOfDayToPlatform(mod: number): string {
  const h24 = Math.floor(mod / 60) % 24
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(mod % 60).padStart(2, '0')}${h24 >= 12 ? 'PM' : 'AM'}`
}
