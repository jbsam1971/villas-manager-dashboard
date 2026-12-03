// Saving a new resident to the platform (the rules and values are in addResident.ts).
//
// Three steps: create the record as a Lead (name), add its Resident Information entry (birth date, gender, ...), add the
// Admissions entry (the move-in), which is what makes BlueStep give the person the Resident type. A record cannot be deleted from here, so the form is checked fully first and a failure in a
// later step is reported with what was saved, so it can be finished by hand instead of adding the person twice.

import { admissionValues, residentInfoValues, residentRecordInput } from './addResident.ts'
import type { NewResident } from './addResident.ts'
import { gql } from './gql.ts'
import { DEMO_UNIT_ID } from './rooms.ts'

const CREATE_RECORD = `mutation($i: [CreateRecordInput!]!) { createRecord(inputs: $i) { id displayName } }`
const CREATE_ROW = `mutation($f: String!, $r: String!, $v: JSON) { createFormRow(formId: $f, recordId: $r, fieldValues: $v) { id } }`

const INFO_FORM = '1000001__FID_clientInfo'
const ADMISSIONS_FORM = '1000001__FID_admissions'

/** The resident's record was created but a later step failed. */
export class PartialResidentError extends Error {
  recordId: string
  constructor(message: string, recordId: string) {
    super(message)
    this.recordId = recordId
  }
}

/** Creates the resident. Returns the new record's own id. */
export async function createResident(r: NewResident): Promise<{ recordId: string }> {
  const created = await gql<{ createRecord: Array<{ id: string }> }>(CREATE_RECORD, { i: [residentRecordInput(r, DEMO_UNIT_ID)] })
  const id = created.createRecord[0]?.id
  if (!id) throw new Error('The platform did not return the new record.')
  const who = `${r.firstName.trim()} ${r.lastName.trim()}`
  const info = residentInfoValues(r)
  try {
    if (Object.keys(info).length > 0) await gql(CREATE_ROW, { f: INFO_FORM, r: id, v: info })
  } catch (e) {
    throw new PartialResidentError(`${who}'s record was created, but the personal details could not be saved: ${e instanceof Error ? e.message : String(e)}`, id)
  }
  try {
    await gql(CREATE_ROW, { f: ADMISSIONS_FORM, r: id, v: admissionValues(r) })
  } catch (e) {
    throw new PartialResidentError(`${who}'s record was created, but the move-in could not be saved: ${e instanceof Error ? e.message : String(e)}`, id)
  }
  return { recordId: id }
}
