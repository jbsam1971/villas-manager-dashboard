// Time & Attendance — PIN e-signatures for timecard approvals.
//
// Every signing step (employee confirms, supervisor approves, director signs off) goes through a SignatureService.
// The real one is a server check of a hashed PIN (the "staff PIN" work, waiting on BlueStep to create its endpoint). Until
// then DemoSignatureService stands in: ONE shared demo PIN and a lockout, nothing stored, nothing secret. Swapping in the
// real service changes this file only; the screens call `verify` and show what it says.

export interface Signer {
  /** The person's staff id (or "demo-director" for the demo director). */
  id: string
  name: string
  role: 'Employee' | 'Supervisor' | 'Director'
}

export interface SignatureRecord {
  signatureId: string
  signerId: string
  signerName: string
  role: Signer['role']
  /** "yyyy-mm-dd hh:mm" demo clock; the real service returns the server's time. */
  signedAt: number
  method: 'PIN verified'
  attestationVersion: string
}

export type SignResult = { ok: true; record: SignatureRecord } | { ok: false; message: string; locked: boolean; attemptsLeft: number }

export interface SignatureService {
  /** Checks the PIN for this person. Must never reveal the PIN or how close a wrong one was. */
  verify(signer: Signer, pin: string, now: number): Promise<SignResult>
  /** True for the demo stand-in, so the screen says so plainly. */
  readonly isDemo: boolean
}

export const ATTESTATION_VERSION = 'tc-v1'

export const ATTESTATION: Record<Signer['role'], string> = {
  Employee: 'By entering my PIN I confirm that these hours are correct and that this is my electronic signature.',
  Supervisor: "By entering my PIN I confirm I reviewed this timecard and approve it. This is my electronic signature.",
  Director: 'By entering my PIN I sign off on this timecard for payroll. This is my electronic signature.',
}

export const DEMO_PIN = '1234'
export const MAX_ATTEMPTS = 5
export const LOCK_MINUTES = 15

/** The sandbox stand-in. Replace with the server-checked service when BlueStep provides it. */
export class DemoSignatureService implements SignatureService {
  readonly isDemo = true
  private failures = new Map<string, { count: number; lockedUntil: number }>()
  private counter = 0

  async verify(signer: Signer, pin: string, now: number): Promise<SignResult> {
    const state = this.failures.get(signer.id) ?? { count: 0, lockedUntil: 0 }
    if (state.lockedUntil > now) return { ok: false, message: `Too many wrong PINs. Try again in ${state.lockedUntil - now} minutes, or ask HR to reset it.`, locked: true, attemptsLeft: 0 }
    if (!/^\d{4,6}$/.test(pin)) return { ok: false, message: 'Enter your 4 to 6 digit PIN.', locked: false, attemptsLeft: MAX_ATTEMPTS - state.count }
    if (pin !== DEMO_PIN) {
      const count = state.count + 1
      if (count >= MAX_ATTEMPTS) {
        this.failures.set(signer.id, { count: 0, lockedUntil: now + LOCK_MINUTES })
        return { ok: false, message: `That PIN is wrong. It is locked for ${LOCK_MINUTES} minutes.`, locked: true, attemptsLeft: 0 }
      }
      this.failures.set(signer.id, { count, lockedUntil: 0 })
      const left = MAX_ATTEMPTS - count
      return { ok: false, message: `That PIN is wrong. ${left} ${left === 1 ? 'try' : 'tries'} left.`, locked: false, attemptsLeft: left }
    }
    this.failures.delete(signer.id)
    this.counter += 1
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase()
    return { ok: true, record: { signatureId: `ES-${rand}${String(this.counter).padStart(2, '0')}`, signerId: signer.id, signerName: signer.name, role: signer.role, signedAt: now, method: 'PIN verified', attestationVersion: ATTESTATION_VERSION } }
  }
}

/** One service for the whole app, so a lockout survives moving between screens. */
export const signatureService: SignatureService = new DemoSignatureService()

/**
 * Who signs for the supervisor and director steps in the sandbox. The real roles come from the platform's groups
 * (Edit Staff Scheduling for supervisors, Administration for directors) once the signed-in person can be read.
 */
export const DEMO_SUPERVISOR: Signer = { id: 'demo-supervisor', name: 'Cara Crane', role: 'Supervisor' }
export const DEMO_DIRECTOR: Signer = { id: 'demo-director', name: 'Community Director', role: 'Director' }
