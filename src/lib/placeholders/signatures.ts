// Placeholder electronic-signature layer for the eMAR med-pass sign-off flow.
//
// NOT real BlueStep data, and NOT a real auth backend. There is no PIN: every
// Give/Refused/Held/PRN action on the MAR (and every correction) opens a
// sign-off step where the signed-in person confirms with one click. The
// result is stored as a dose event's electronic signature (name, credential,
// time, signature id, device id, attestation version). There's no server
// here, so the "signed-in" person and the witness roster below are fixed
// demo data — when this is wired to real data, this module gets replaced by
// the real signed-in user and a server-side audit log, and the shapes below
// are kept close to what that will need to return.

export interface StaffMember {
  staffId: string
  fullName: string
  credential: string
  initials: string
}

export interface SignatureRecord {
  signatureId: string
  staffId: string
  fullName: string
  credential: string
  /** Display-formatted, e.g. "Nov 24, 2026 at 8:12 AM" — server clock, community time zone, once this is real. */
  signedAt: string
  method: 'Confirmed'
  deviceId: string
  attestationVersion: string
}

export const ATTESTATION_TEXT =
  'By selecting Sign I confirm I personally completed this action and that this entry is my electronic signature.'

export const WITNESS_ATTESTATION_TEXT =
  'By selecting Witness I confirm I personally watched this action and that this entry is my electronic signature.'

export const ATTESTATION_VERSION = 'v2'

export const DEMO_DEVICE_ID = 'cart-2-hallb-tablet'

export function getStaffRoster(): StaffMember[] {
  return [
    { staffId: 'st-lm', fullName: 'Luis Martinez', credential: 'Med tech', initials: 'LM' },
    { staffId: 'st-ar', fullName: 'Ana Ruiz', credential: 'Med tech', initials: 'AR' },
    { staffId: 'st-kw', fullName: 'Keisha Williams', credential: 'LPN', initials: 'KW' },
    { staffId: 'st-bo', fullName: 'Ben Okoro', credential: 'Med tech', initials: 'BO' },
  ]
}

/** The cart's currently signed-in user — matches getEmarCartInfo().signedInAs ("Luis Martinez, Med tech"). */
export function getSignedInStaff(): StaffMember {
  return getStaffRoster()[0]
}

/** Staff available to witness a controlled-substance count, excluding whoever is signing primarily. */
export function getWitnessOptions(excludeStaffId: string): StaffMember[] {
  return getStaffRoster().filter((s) => s.staffId !== excludeStaffId)
}

let signatureCounter = 100

export function nextSignatureId(): string {
  signatureCounter += 1
  return `ES-${String(signatureCounter).padStart(6, '0')}`
}

export function makeSignature(staff: StaffMember, signedAtDisplay: string): SignatureRecord {
  return {
    signatureId: nextSignatureId(),
    staffId: staff.staffId,
    fullName: staff.fullName,
    credential: staff.credential,
    signedAt: signedAtDisplay,
    method: 'Confirmed',
    deviceId: DEMO_DEVICE_ID,
    attestationVersion: ATTESTATION_VERSION,
  }
}
