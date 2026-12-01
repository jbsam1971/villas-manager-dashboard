// Time & Attendance — sign-off on timecards (employee confirms, supervisor approves, director signs off).
//
// There is no PIN. Signing is one deliberate click on a confirmation that shows who is signing and what they are agreeing
// to. What is saved is the record of it: who, in what role, when, a signature id, and the version of the wording they
// agreed to. Which person is signing comes from the screen today (a demo supervisor and director); when the signed-in
// person can be read from the platform, only `signer` changes.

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
  /** Minutes (the engine's scale) when it was signed. */
  signedAt: number
  attestationVersion: string
}

export interface SignOffService {
  /** Records the sign-off for this person and returns its record. */
  signOff(signer: Signer, now: number): Promise<SignatureRecord>
}

export const ATTESTATION_VERSION = 'tc-v2'

export const ATTESTATION: Record<Signer['role'], string> = {
  Employee: 'By selecting Confirm I state that these hours are correct. This is my electronic signature.',
  Supervisor: 'By selecting Approve I state that I reviewed this timecard and approve it. This is my electronic signature.',
  Director: 'By selecting Sign off I approve this timecard for payroll. This is my electronic signature.',
}

/** Records a sign-off with a unique id. Nothing to remember or look up: no PIN, no lockout. */
export class DirectSignOffService implements SignOffService {
  private counter = 0

  async signOff(signer: Signer, now: number): Promise<SignatureRecord> {
    this.counter += 1
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase()
    return { signatureId: `ES-${rand}${String(this.counter).padStart(2, '0')}`, signerId: signer.id, signerName: signer.name, role: signer.role, signedAt: now, attestationVersion: ATTESTATION_VERSION }
  }
}

/** One service for the whole app. */
export const signOffService: SignOffService = new DirectSignOffService()

/**
 * Who signs for the supervisor and director steps in the sandbox. The real roles come from the platform's groups
 * (Edit Staff Scheduling for supervisors, Administration for directors) once the signed-in person can be read.
 */
export const DEMO_SUPERVISOR: Signer = { id: 'demo-supervisor', name: 'Cara Crane', role: 'Supervisor' }
export const DEMO_DIRECTOR: Signer = { id: 'demo-director', name: 'Community Director', role: 'Director' }
