// Staff onboarding checklist and employee documents — reading and saving them on the staff record (sandbox org U142196).
//
// The forms (Onboarding Task and Employee Document) hang off the Staff record and only Human Resources can edit them, so a
// signed-in person without that permission gets a plain "needs Human Resources permission" message from the platform.
// The rules (overdue, expiring, required papers) are in onboarding.ts.

import { fetchAllPages } from './formRows.ts'
import type { FormEntryDataItem } from './formData.ts'
import { gql } from './gql.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { deleteRow, updateRow } from './scheduleWrite.ts'
import { flag, parseDate, text } from './staff.ts'
import type { EmployeeDocument, OnboardingTask, TaskStatus } from './onboarding.ts'

const P = '1000101___'
const O = (n: number) => `1000013___${n}`

export const ONBOARDING_FORM = '1000001__FID_onboardingTask'
export const DOCUMENT_FORM = '1000001__FID_employeeDocument'
export const MOBILE_PHONE_FIELD = `${P}3759429`

const TASK = { task: `${P}3759449`, due: `${P}3759450`, status: `${P}3759451`, completedOn: `${P}3759452`, completedBy: `${P}3759453`, notes: `${P}3759454` }
const DOC = { type: `${P}3759430`, title: `${P}3759431`, file: `${P}3759432`, addedOn: `${P}3759433`, expiresOn: `${P}3759434`, visibleTo: `${P}3759435`, signed: `${P}3759436`, signedOn: `${P}3759437`, notes: `${P}3759438` }

/** Option ids of the Onboarding Task, Onboarding Status, Employee Document Type and Document Visibility lists. */
export const TASK_OPTIONS: Record<string, string> = {
  'offer letter signed': O(1314584),
  'background check': O(1314585),
  'exclusion list check': O(1314586),
  'i-9 employment verification': O(1314587),
  'w-4 tax form': O(1314588),
  'direct deposit form': O(1314589),
  'photo id copy': O(1314590),
  'employee handbook acknowledged': O(1314591),
  'emergency contact confirmed': O(1314592),
  orientation: O(1314593),
  'competency check-off': O(1314594),
  'dementia care training': O(1314595),
  'medication delegation training': O(1314596),
  other: O(1314597),
}
export const TASK_NAMES = ['Offer letter signed', 'Background check', 'Exclusion list check', 'I-9 employment verification', 'W-4 tax form', 'Direct deposit form', 'Photo ID copy', 'Employee handbook acknowledged', 'Emergency contact confirmed', 'Orientation', 'Competency check-off', 'Dementia care training', 'Medication delegation training', 'Other']

const STATUS_OPTION: Record<TaskStatus, string> = { not_started: O(1314604), in_progress: O(1314605), done: O(1314606), waived: O(1314607) }
const STATUS_BY_NAME: Record<string, TaskStatus> = { 'not started': 'not_started', 'in progress': 'in_progress', done: 'done', waived: 'waived' }

export const DOCUMENT_TYPES: Record<string, string> = {
  'Offer letter': O(1314598),
  'I-9': O(1314599),
  'W-4': O(1314600),
  'Direct deposit form': O(1314601),
  'Handbook acknowledgment': O(1314602),
  'Certificate or license': O(1314603),
  'Photo ID': O(1314624),
  'Background check result': O(1314625),
  'Performance review': O(1314626),
  'Counseling or discipline': O(1314627),
  Other: O(1314628),
}
export const VISIBILITY: Record<string, string> = { 'HR only': O(1314608), 'Supervisors and HR': O(1314609), 'Employee and HR': O(1314610) }

// ---------------------------------------------------------------- reading

interface RowResult {
  formEntry: {
    id: string
    rowVersion: number
    record: { id: string; baseEntry: { topId: string } } | null
    data: FormEntryDataItem[]
  }
}

const QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { id rowVersion record { id baseEntry { topId } } data(fields: $fields) { name value valueAsString } } }
    }
  }
`

const isoOf = (s: string | null): string | null => {
  const d = parseDate(s)
  return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null
}
/** 'YYYY-MM-DD' -> the platform's 'MM/DD/YYYY'. */
export const usDate = (iso: string): string => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`

async function rowsFor(formId: string, fields: string[], recordId: string): Promise<RowResult[]> {
  const rows = await fetchAllPages<RowResult>(QUERY, { formId, unitId: DEMO_UNIT_ID, fields })
  return rows.filter((r) => r.formEntry.record?.baseEntry.topId === recordId)
}

/** Every onboarding task for one staff member (`recordId` is the HR base entry id the employee pages use). */
export async function fetchOnboarding(recordId: string): Promise<OnboardingTask[]> {
  const rows = await rowsFor(ONBOARDING_FORM, Object.values(TASK), recordId)
  return rows
    .map(({ formEntry: r }): OnboardingTask => ({
      id: r.id,
      version: r.rowVersion,
      task: text(r.data, 'Task') ?? 'Task',
      due: isoOf(text(r.data, 'Due Date')),
      status: STATUS_BY_NAME[(text(r.data, 'Status') ?? 'Not started').toLowerCase()] ?? 'not_started',
      completedOn: isoOf(text(r.data, 'Completed On')),
      completedBy: text(r.data, 'Completed By'),
      notes: text(r.data, 'Notes'),
    }))
    .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.task.localeCompare(b.task))
}

export async function fetchDocuments(recordId: string): Promise<EmployeeDocument[]> {
  const rows = await rowsFor(DOCUMENT_FORM, Object.values(DOC), recordId)
  return rows
    .map(({ formEntry: r }): EmployeeDocument => ({
      id: r.id,
      version: r.rowVersion,
      type: text(r.data, 'Document Type') ?? 'Other',
      title: text(r.data, 'Title'),
      file: text(r.data, 'File'),
      addedOn: isoOf(text(r.data, 'Added On')),
      expiresOn: isoOf(text(r.data, 'Expires On')),
      visibleTo: text(r.data, 'Visible To'),
      signed: flag(r.data, 'Signed'),
      signedOn: isoOf(text(r.data, 'Signed On')),
      notes: text(r.data, 'Notes'),
    }))
    .sort((a, b) => a.type.localeCompare(b.type) || (a.title ?? '').localeCompare(b.title ?? ''))
}

// ---------------------------------------------------------------- saving

const CREATE_ROW = `mutation($f: String!, $r: String!, $v: JSON) { createFormRow(formId: $f, recordId: $r, fieldValues: $v) { id rowVersion } }`

/** Adds a row to a form on one staff record (`staffRecordId` is the platform record's own id). */
async function createRowOn(formId: string, staffRecordId: string, values: Record<string, unknown>): Promise<void> {
  await gql<{ createFormRow: { id: string } }>(CREATE_ROW, { f: formId, r: staffRecordId, v: values })
}

const taskValues = (t: { task: string; due: string | null; status?: TaskStatus; notes?: string | null }): Record<string, unknown> => {
  const v: Record<string, unknown> = { [TASK.task]: TASK_OPTIONS[t.task.toLowerCase()] ?? TASK_OPTIONS.other, [TASK.status]: STATUS_OPTION[t.status ?? 'not_started'] }
  if (t.due) v[TASK.due] = usDate(t.due)
  if (t.notes) v[TASK.notes] = t.notes
  return v
}

/** Creates the given tasks one after another (so a failure part-way leaves a clean partial list, not a jumble). */
export async function createOnboardingTasks(staffRecordId: string, tasks: Array<{ task: string; due: string | null }>): Promise<number> {
  let n = 0
  for (const t of tasks) {
    await createRowOn(ONBOARDING_FORM, staffRecordId, taskValues(t))
    n++
  }
  return n
}

/** Saves a new status for one task (and who finished it and when). The platform's version check refuses an out-of-date save. */
export async function saveTaskStatus(t: Pick<OnboardingTask, 'id' | 'version'>, patch: { status: TaskStatus; completedOn: string | null; completedBy: string | null }): Promise<void> {
  await updateRow(
    t.id,
    { [TASK.status]: STATUS_OPTION[patch.status], [TASK.completedOn]: patch.completedOn ? usDate(patch.completedOn) : '', [TASK.completedBy]: patch.completedBy ?? '' },
    t.version,
  )
}

export async function addDocument(
  staffRecordId: string,
  d: { type: string; title: string; expiresOn: string | null; visibleTo: string; signed: boolean; notes: string | null },
  today: string,
): Promise<void> {
  const v: Record<string, unknown> = {
    [DOC.type]: DOCUMENT_TYPES[d.type] ?? DOCUMENT_TYPES.Other,
    [DOC.title]: d.title,
    [DOC.addedOn]: usDate(today),
    [DOC.visibleTo]: VISIBILITY[d.visibleTo] ?? VISIBILITY['HR only'],
    [DOC.signed]: d.signed,
  }
  if (d.expiresOn) v[DOC.expiresOn] = usDate(d.expiresOn)
  if (d.signed) v[DOC.signedOn] = usDate(today)
  if (d.notes) v[DOC.notes] = d.notes
  await createRowOn(DOCUMENT_FORM, staffRecordId, v)
}

export async function markDocumentSigned(d: Pick<EmployeeDocument, 'id' | 'version'>, today: string): Promise<void> {
  await updateRow(d.id, { [DOC.signed]: true, [DOC.signedOn]: usDate(today) }, d.version)
}

export async function removeRow(row: { id: string; version: number }): Promise<void> {
  await deleteRow(row.id, row.version)
}

/** Saves the mobile phone number on the staff member's Employment Information. An empty string clears it. */
export async function saveMobilePhone(entry: { id: string; version: number }, phone: string): Promise<void> {
  await updateRow(entry.id, { [MOBILE_PHONE_FIELD]: phone.trim() }, entry.version)
}
