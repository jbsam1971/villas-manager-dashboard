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
  // Stage 2, batch A. Files (scanned cards, records) cannot be attached from here yet; they are left alone on a change.
  immunizations: {
    formId: '1000001___1112517',
    noun: 'immunization',
    multi: true,
    titleNames: ['Immunization', 'Date'],
    names: ['Immunization', 'Date', 'Follow-up Date', 'Immunization Notes'],
    labels: { 'Immunization Notes': 'Notes', 'Follow-up Date': 'Follow-up date (next dose due)' },
  },
  /** One set of insurance answers per resident: primary, secondary, prescription, Medicare/Medicaid and the insurance contact. */
  insurance: {
    formId: '1000001___1112369',
    noun: 'insurance',
    multi: false,
    names: [
      'Insurance Company', 'Policy/Identification Number', 'Subscriber/Group Number', 'Insurance Phone', 'Insurance Effective Date',
      'sec Insurance Company', 'sec Policy/Identification Number', 'sec Subscriber/Group Number', 'sec Insurance Phone', 'sec Insurance Effective Date',
      'Prescript Ins Co', 'Policy/ID #', 'Subscr/Group #', 'Bin #', 'Prescript Phone', 'Prescription Effective Date',
      'Medicare #', 'Has Medicaid', 'Medicaid #', 'Insurance Rep', 'Insurance Rep Phone',
    ],
    labels: {
      'Insurance Company': 'Primary insurance company',
      'Policy/Identification Number': 'Primary policy number',
      'Subscriber/Group Number': 'Primary group number',
      'Insurance Phone': 'Primary insurance phone',
      'Insurance Effective Date': 'Primary effective date',
      'sec Insurance Company': 'Secondary insurance company',
      'sec Policy/Identification Number': 'Secondary policy number',
      'sec Subscriber/Group Number': 'Secondary group number',
      'sec Insurance Phone': 'Secondary insurance phone',
      'sec Insurance Effective Date': 'Secondary effective date',
      'Prescript Ins Co': 'Prescription insurance company',
      'Policy/ID #': 'Prescription policy number',
      'Subscr/Group #': 'Prescription group number',
      'Bin #': 'Prescription BIN number',
      'Prescript Phone': 'Prescription insurance phone',
      'Prescription Effective Date': 'Prescription effective date',
      'Medicare #': 'Medicare number',
      'Has Medicaid': 'Has Medicaid?',
      'Medicaid #': 'Medicaid number',
      'Insurance Rep': 'Insurance contact (name)',
      'Insurance Rep Phone': 'Insurance contact phone',
    },
  },
  /** The Resident Documents form made for expiry checks (2026-12-08). */
  documents: {
    formId: fid('residentDocuments'),
    noun: 'document',
    multi: true,
    titleNames: ['Document type', 'Date on document'],
    names: ['Document type', 'Date on document', 'Expires on', 'Notes'],
  },
} satisfies Record<string, EditSpec>
