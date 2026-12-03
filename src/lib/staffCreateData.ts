// Saving a new staff member to the platform (see addStaff.ts for the rules and the values).
//
// Two steps: create the Staff record (name and email), then add its Employment Information entry. The platform has no way to
// delete a record from here, so the form is checked completely first and a failure in step two is reported plainly, with the
// record's id, so it can be finished by hand instead of creating a second copy.

import { employmentValues, recordInput } from './addStaff.ts'
import type { NewStaff } from './addStaff.ts'
import { gql } from './gql.ts'
import { DEMO_UNIT_ID } from './rooms.ts'

const CREATE_RECORD = `mutation($i: [CreateRecordInput!]!) { createRecord(inputs: $i) { id displayName } }`
const CREATE_EMPLOYMENT = `mutation($r: String!, $v: JSON) { createFormRow(formId: "1000001__FID_empInfo", recordId: $r, fieldValues: $v) { id } }`

/** The person's record was created but their job details could not be saved. */
export class PartialStaffError extends Error {
  staffRecordId: string
  constructor(message: string, staffRecordId: string) {
    super(message)
    this.staffRecordId = staffRecordId
  }
}

/** Creates the record and its employment details. Returns the new record's own id (the `staffRecordId` the schedule and time clock use). */
export async function createStaff(s: NewStaff): Promise<{ staffRecordId: string }> {
  const created = await gql<{ createRecord: Array<{ id: string; displayName: string }> }>(CREATE_RECORD, { i: [recordInput(s, DEMO_UNIT_ID)] })
  const id = created.createRecord[0]?.id
  if (!id) throw new Error('The platform did not return the new record.')
  try {
    await gql<{ createFormRow: { id: string } }>(CREATE_EMPLOYMENT, { r: id, v: employmentValues(s) })
  } catch (e) {
    throw new PartialStaffError(`${s.firstName.trim()} ${s.lastName.trim()}'s record was created, but the job details could not be saved: ${e instanceof Error ? e.message : String(e)}`, id)
  }
  return { staffRecordId: id }
}
