// Time & Attendance — the time clock's reads and writes (phone and, later, kiosk). The rules themselves are in
// punchrules.ts; this file only loads the setup rows and saves what the person did.

import { createRow } from '../scheduleWrite.ts'
import { flag, num, text } from '../staff.ts'
import { FIELD, FORM, OPTION } from './forms.ts'
import { readRows } from './data.ts'
import { minuteToPlatform } from './format.ts'
import { DEFAULT_PUNCH_POLICY } from './punchrules.ts'
import type { PunchDevice, PunchPolicy, QueuedPunch } from './punchrules.ts'
import type { PunchType } from './types.ts'


export interface DeviceRow {
  id: string
  name: string
  kind: 'kiosk' | 'phone' | 'web'
  active: boolean
}

export interface ClockSetup {
  devices: DeviceRow[]
  policy: PunchPolicy
}

const lower = (s: string | null): string => (s ?? '').toLowerCase()

/** The registered devices and the punch policy. The first policy row is used for everyone for now. */
export async function fetchClockSetup(): Promise<ClockSetup> {
  const [deviceRows, policyRows] = await Promise.all([readRows(FORM.device, FIELD.device), readRows(FORM.policy, FIELD.policy)])
  const devices: DeviceRow[] = deviceRows.map((r) => {
    const t = lower(text(r.data, 'Device Type'))
    return { id: r.id, name: text(r.data, 'Device Name') ?? 'Device', kind: t.includes('kiosk') ? 'kiosk' : t.includes('web') ? 'web' : 'phone', active: flag(r.data, 'Active') !== false }
  })
  const p = policyRows[0]
  let policy: PunchPolicy = DEFAULT_PUNCH_POLICY
  if (p) {
    const d = p.data
    const allowed = lower(text(d, 'Allowed Device Types'))
    const lat = num(d, 'Geofence Latitude')
    const lng = num(d, 'Geofence Longitude')
    policy = {
      ...DEFAULT_PUNCH_POLICY,
      allowedDevices: allowed ? (['kiosk', 'phone', 'web'] as const).filter((k) => allowed.includes(k)) : DEFAULT_PUNCH_POLICY.allowedDevices,
      location: lat !== null && lng !== null ? { lat, lng } : null,
      radiusFeet: num(d, 'Geofence Radius Feet') ?? DEFAULT_PUNCH_POLICY.radiusFeet,
      earlyToleranceMin: num(d, 'Early Tolerance Minutes') ?? DEFAULT_PUNCH_POLICY.earlyToleranceMin,
      lateToleranceMin: num(d, 'Late Tolerance Minutes') ?? DEFAULT_PUNCH_POLICY.lateToleranceMin,
      stayLateToleranceMin: num(d, 'Stay Late Tolerance Minutes') ?? DEFAULT_PUNCH_POLICY.stayLateToleranceMin,
      photoRequired: flag(d, 'Photo Required') !== false,
    }
  }
  return { devices, policy }
}

/** The device an employee is punching on, as the rules see it. `kind` is what the screen is (a phone). */
export function deviceFor(setup: ClockSetup, kind: 'kiosk' | 'phone' | 'web', registeredOverride?: boolean): { device: PunchDevice; name: string } {
  const row = setup.devices.find((d) => d.kind === kind && d.active)
  return { device: { kind, registered: registeredOverride ?? !!row }, name: row?.name ?? 'Unregistered device' }
}

export interface PunchWrite {
  employeeId: string
  employeeName: string
  type: PunchType
  /** Recorded (server) time, minutes. */
  at: number
  /** The device's own clock (minutes). */
  deviceTime: number
  deviceName: string
  lat: number | null
  lng: number | null
  inside: boolean | null
  photoScore: number | null
  shiftId: string | null
  offline: boolean
}

/** Saves one punch. Punches are only ever added, never changed or removed (corrections are adjustments). */
export async function recordPunch(p: PunchWrite): Promise<string> {
  const F = FIELD.punch
  const values: Record<string, unknown> = {
    [F.employeeName]: p.employeeName,
    [F.employeeId]: p.employeeId,
    [F.type]: OPTION.punchType[p.type],
    [F.recordedAt]: minuteToPlatform(p.at),
    [F.deviceId]: p.deviceName,
    [F.deviceTime]: minuteToPlatform(p.deviceTime),
    [F.offline]: p.offline,
  }
  if (p.shiftId) values[F.shiftId] = p.shiftId
  if (p.lat !== null && p.lng !== null) {
    values[F.latitude] = String(p.lat)
    values[F.longitude] = String(p.lng)
  }
  if (p.inside !== null) values[F.inside] = p.inside
  if (p.photoScore !== null) {
    values[F.photoRef] = 'simulated-photo'
    values[F.photoScore] = String(Math.round(p.photoScore * 100) / 100)
  }
  const row = await createRow(FORM.punch, values)
  return row.id
}

/** Turns a queued (offline) punch into a saved one, moving its time by the clock difference found at sync time. */
export function queuedToWrite(q: QueuedPunch, serverAt: number, deviceName: string): PunchWrite {
  return {
    employeeId: q.employeeId,
    employeeName: q.employeeName,
    type: q.type,
    at: serverAt,
    deviceTime: q.deviceTime,
    deviceName,
    lat: q.lat,
    lng: q.lng,
    inside: q.inside,
    photoScore: q.photoScore,
    shiftId: q.shiftId,
    offline: true,
  }
}

export interface FixWrite {
  employeeId: string
  employeeName: string
  kind: 'change' | 'add'
  punchType: PunchType
  punchId: string | null
  oldValue: string | null
  newTime: number
  reason: string
  now: number
}

/** An employee's "Fix a punch" request: saved as a pending adjustment for the supervisor. Nothing changes until it is approved. */
export async function submitFixRequest(r: FixWrite): Promise<void> {
  const F = FIELD.adjustment
  await createRow(FORM.adjustment, {
    [F.employeeName]: r.employeeName,
    [F.employeeId]: r.employeeId,
    ...(r.punchId ? { [F.punchId]: r.punchId } : {}),
    [F.kind]: r.kind === 'add' ? OPTION.adjustmentKind.add : OPTION.adjustmentKind.change,
    [F.newType]: OPTION.punchType[r.punchType],
    ...(r.oldValue ? { [F.oldValue]: r.oldValue } : {}),
    [F.newValue]: minuteToPlatform(r.newTime),
    [F.newTime]: minuteToPlatform(r.newTime),
    [F.reason]: r.reason,
    [F.requestedBy]: r.employeeName,
    [F.requestedVia]: 'employee',
    [F.requestedAt]: minuteToPlatform(r.now),
    [F.status]: OPTION.adjustmentStatus.pending,
  })
}
