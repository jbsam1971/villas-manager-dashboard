// Staffing Calendar — "first YES wins".
//
// The platform has no database locks, but it does have a version check on a single record: a save
// that says "I read version 7" is refused if the record is no longer at version 7. This file turns
// that into the claim rule. Two people answering YES at the same moment both read the shift as open
// at the same version, both try to save, and the platform accepts only the first. The loser is told
// the shift is already filled.
//
// The real store (in the dashboard or a server script) wraps the platform's `updateFormRow` with
// `expectedVersion`. Tests use an in-memory store that behaves the same way.

import type { Shift } from './types.ts'

export interface ShiftStore {
  get(id: string): Promise<Shift | null>
  /** Saves `patch` only if the stored version is still `expectedVersion`; the version goes up by one. */
  compareAndSet(id: string, expectedVersion: number, patch: Partial<Shift>): Promise<{ ok: true; shift: Shift } | { ok: false }>
}

export type ClaimResult =
  | { ok: true; shift: Shift }
  | { ok: false; reason: 'NOT_FOUND' | 'ALREADY_FILLED' | 'NOT_OPEN' | 'NOT_ELIGIBLE' | 'CONFLICT'; message: string }

export interface ClaimOptions {
  /** Last-moment check (eligibility, overlap, rest). Return a plain reason to refuse, or null to allow. */
  validate?: (shift: Shift) => string | null
  /** How many times to re-read and retry when an unrelated edit changed the version. */
  maxAttempts?: number
}

/**
 * Tries to give an open shift to `employeeId`. Safe to call from two places at once: exactly one call
 * for a given shift can succeed.
 */
export async function claimShift(store: ShiftStore, shiftId: string, employeeId: string, options: ClaimOptions = {}): Promise<ClaimResult> {
  const attempts = options.maxAttempts ?? 3

  for (let i = 0; i < attempts; i++) {
    const shift = await store.get(shiftId)
    if (!shift) return { ok: false, reason: 'NOT_FOUND', message: 'That shift no longer exists.' }
    if (shift.employeeId !== null || shift.status === 'filled') return { ok: false, reason: 'ALREADY_FILLED', message: 'Sorry, that shift was already filled.' }
    if (shift.status !== 'open' && shift.status !== 'offered') return { ok: false, reason: 'NOT_OPEN', message: 'That shift is not open any more.' }

    const refusal = options.validate?.(shift) ?? null
    if (refusal) return { ok: false, reason: 'NOT_ELIGIBLE', message: refusal }

    const saved = await store.compareAndSet(shiftId, shift.version, { employeeId, status: 'filled' })
    if (saved.ok) return { ok: true, shift: saved.shift }

    // Someone else saved first. Look again: if they filled it, we lost the race; otherwise it was an unrelated edit, so retry.
    const now = await store.get(shiftId)
    if (now && (now.employeeId !== null || now.status === 'filled')) {
      return { ok: false, reason: 'ALREADY_FILLED', message: 'Sorry, that shift was already filled.' }
    }
  }
  return { ok: false, reason: 'CONFLICT', message: 'The shift changed while you were claiming it. Please try again.' }
}
