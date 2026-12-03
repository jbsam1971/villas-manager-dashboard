// Saving a new provider to the platform (the rules and values are in addProvider.ts).
//
// Three steps: create the Provider record (name, email), add its Provider Information entry (active, type, numbers), add its
// Contact Information entry (practice, phones, address). A record cannot be deleted from here, so the form is checked fully first and
// a failure in a later step is reported with what was saved, so it can be finished by hand instead of adding the provider twice.

import { providerContactValues, providerInfoValues, providerRecordInput } from './addProvider.ts'
import type { NewProvider } from './addProvider.ts'
import { gql } from './gql.ts'
import { DEMO_UNIT_ID } from './rooms.ts'

const CREATE_RECORD = `mutation($i: [CreateRecordInput!]!) { createRecord(inputs: $i) { id displayName } }`
const CREATE_ROW = `mutation($f: String!, $r: String!, $v: JSON) { createFormRow(formId: $f, recordId: $r, fieldValues: $v) { id } }`

/** The provider's record was created but a later step failed. */
export class PartialProviderError extends Error {
  recordId: string
  constructor(message: string, recordId: string) {
    super(message)
    this.recordId = recordId
  }
}

/** Creates the provider. Returns the new record's own id. */
export async function createProvider(p: NewProvider): Promise<{ recordId: string }> {
  const created = await gql<{ createRecord: Array<{ id: string }> }>(CREATE_RECORD, { i: [providerRecordInput(p, DEMO_UNIT_ID)] })
  const id = created.createRecord[0]?.id
  if (!id) throw new Error('The platform did not return the new record.')
  const who = `${p.firstName.trim()} ${p.lastName.trim()}`
  try {
    await gql(CREATE_ROW, { f: '1000001__FID_provInfo', r: id, v: providerInfoValues(p) })
  } catch (e) {
    throw new PartialProviderError(`${who}'s record was created, but the provider details could not be saved: ${e instanceof Error ? e.message : String(e)}`, id)
  }
  const contact = providerContactValues(p)
  try {
    if (Object.keys(contact).length > 0) await gql(CREATE_ROW, { f: '1000001__FID_contactInfo', r: id, v: contact })
  } catch (e) {
    throw new PartialProviderError(`${who}'s record was created, but the contact details could not be saved: ${e instanceof Error ? e.message : String(e)}`, id)
  }
  return { recordId: id }
}
