// What each card on a resident's record can change: the platform form and which of its fields. Add a card's entry here to give it an Edit button.

import type { EditSpec } from './recordEdit.ts'

const fid = (name: string): string => `1000001__FID_${name}`

export const EDIT = {
  allergies: { formId: fid('allergies'), noun: 'allergy', multi: true, endName: 'End Date', titleNames: ['Allergy Name', 'Severity'], names: ['Allergy Name', 'Severity', 'Reaction', 'Reaction Other', 'Onset Date', 'End Date'] },
  diagnoses: {
    formId: fid('diagnoses'),
    noun: 'diagnosis',
    multi: true,
    titleNames: ['Diagnosis'],
    // The platform fills "Diagnosis" in from "Other Diagnosis" when "Diagnosis Type" is No (typed in rather than picked from the ICD-10 list).
    names: ['Other Diagnosis', 'Primary Diagnosis', 'Start', 'End (Display & Edit)'],
    labels: { 'Other Diagnosis': 'Diagnosis' },
    // The platform will not delete a diagnosis, only discontinue it.
    endName: 'End (Display & Edit)',
    endAlso: [{ name: 'Discontinue Diagnosis', value: true }],
    alsoSet: [{ when: 'Other Diagnosis', name: 'Diagnosis Type', value: 'no' }],
  },
  contacts: {
    formId: fid('priContacts'),
    noun: 'contact',
    multi: true,
    titleNames: ['Full Name', 'Relationship to Resident'],
    names: ['First Name', 'Last Name', 'Relationship to Resident', 'Type of Contact', 'Home Phone', 'Cell Phone', 'Work Phone', 'E-mail', 'Address', 'City', 'State', 'Zip', 'Contact Order'],
  },
  /** Code status is one answer on the Individual Worksheet (Yes = DNR, No = full code). */
  codeStatus: { formId: fid('indWork'), noun: 'code status', multi: false, fieldIds: ['1000101__GID_248241'] },
} satisfies Record<string, EditSpec>
