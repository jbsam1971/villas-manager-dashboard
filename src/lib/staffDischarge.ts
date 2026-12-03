// Discharging and reinstating a staff member (tested in tests/staffDischarge.test.ts).
//
// "Discharged" is the Staff Status "Terminated" on their Employment Information, with the last day of employment and the reason.
// Discharged people leave the Active Staff list and the schedule, and appear under Discharged Staff. Their whole record stays.

import { STATUS_ACTIVE, usDate } from './addStaff.ts'
import { updateRow } from './scheduleWrite.ts'

const P = '1000101___'
export const STATUS_TERMINATED = '1000013___1313987'

const STATUS = `${P}3758670`
const LAST_DAY = `${P}185207`
const REASON = `${P}3758679`

/** What is wrong with the discharge form, or null when it can be saved. `hireDate` is 'YYYY-MM-DD' when known. */
export function validateDischarge(lastDay: string, reason: string, hireDate: string | null): string | null {
  if (!lastDay) return 'Enter the last day of employment.'
  const t = new Date(`${lastDay}T00:00:00Z`)
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(lastDay) && !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === lastDay
  if (!valid) return 'That date is not valid.'
  if (hireDate && lastDay < hireDate) return 'The last day cannot be before the hire date.'
  if (!reason.trim()) return 'Enter the reason for leaving.'
  return null
}

/** The values saved on Employment Information when someone is discharged. */
export function dischargeValues(lastDay: string, reason: string): Record<string, unknown> {
  return { [STATUS]: STATUS_TERMINATED, [LAST_DAY]: usDate(lastDay), [REASON]: reason.trim() }
}

/** Reinstating makes them Active again and clears the last day and the reason (writing an empty string clears a field). */
export function reinstateValues(): Record<string, unknown> {
  return { [STATUS]: STATUS_ACTIVE, [LAST_DAY]: '', [REASON]: '' }
}

export async function dischargeStaff(entry: { id: string; version: number }, lastDay: string, reason: string): Promise<void> {
  await updateRow(entry.id, dischargeValues(lastDay, reason), entry.version)
}

export async function reinstateStaff(entry: { id: string; version: number }): Promise<void> {
  await updateRow(entry.id, reinstateValues(), entry.version)
}
