// Past Entries: reading a form's entries from the platform and turning them into `Entry` values (see entryLogic.ts).
//
// One reader for every form: it asks the platform what fields the form has (and what kind each is), narrows by date on the
// platform's side, then reads the matching rows page by page.

import { gql } from '../gql.ts'
import { PAGE_SIZE } from '../formRows.ts'
import { DEMO_UNIT_ID } from '../rooms.ts'
import { COMMUNITY_RECORD_ID } from '../scheduleWrite.ts'
import { dateFilter, entryDay, kindOfType, plainText, valueText } from './entryLogic.ts'
import { controlOf } from './entryForm.ts'
import type { Choice, Control } from './entryForm.ts'
import type { Entry, EntryField, FieldKind } from './entryLogic.ts'
import type { EntrySource } from './sources.ts'

/** The most entries read at once. Past this the page says so and asks for a narrower date range. */
export const MAX_ENTRIES = 1000

export interface FormField {
  id: string
  name: string
  kind: FieldKind
  /** The kind of box this field gets when adding or changing an entry; null when it cannot be typed in. */
  control: Control | null
  required: boolean
  choices: Choice[]
}

export interface FormInfo {
  label: string
  /** Every field a person can read, in the form's order (no passwords, headers or the like). */
  fields: FormField[]
  /** Names of the fields the form shows as its summary. */
  summaryNames: string[]
}

interface RelateFormResponse {
  relateForm: {
    hasMoreFields: boolean
    fieldTotal: number
    form: {
      label: string
      summaryFields: Array<{ name: string }>
      allFields: Array<{ topId: string; __typename: string; name?: string; required?: boolean; listOptions?: { listItems: Array<{ id: string; displayName: string }> } | null }>
    }
  } | null
}

const FORM_QUERY = `
  query($id: String!, $count: Int) {
    relateForm(id: $id, fieldCount: $count) {
      hasMoreFields
      fieldTotal
      form {
        label
        summaryFields { name }
        allFields {
          topId
          __typename
          ... on RelateFieldInterface { name }
          ... on RelateSingleSelectDropDownField { required listOptions { listItems { id displayName } } }
          ... on RelateSingleSelectRadioButtonsField { required listOptions { listItems { id displayName } } }
          ... on RelateMultiSelectCheckBoxesField { required listOptions { listItems { id displayName } } }
        }
      }
    }
  }
`

const formCache = new Map<string, Promise<FormInfo>>()

/** The fields of a form and how each is shown. Read once per form per visit. */
export function fetchFormInfo(formId: string): Promise<FormInfo> {
  let p = formCache.get(formId)
  if (!p) {
    p = loadFormInfo(formId).catch((e) => {
      formCache.delete(formId)
      throw e
    })
    formCache.set(formId, p)
  }
  return p
}

async function loadFormInfo(formId: string): Promise<FormInfo> {
  let r = await gql<RelateFormResponse>(FORM_QUERY, { id: formId, count: 300 })
  if (r.relateForm?.hasMoreFields && r.relateForm.fieldTotal > 300) r = await gql<RelateFormResponse>(FORM_QUERY, { id: formId, count: r.relateForm.fieldTotal })
  const f = r.relateForm?.form
  if (!f) throw new Error('This form could not be found.')
  const fields: FormField[] = []
  for (const x of f.allFields) {
    const name = (x.name ?? '').trim()
    const kind = kindOfType(x.__typename)
    if (!name || kind === 'hidden') continue
    const choices = (x.listOptions?.listItems ?? []).map((i) => ({ id: i.id, label: plainText(i.displayName) }))
    fields.push({ id: shortFieldId(x.topId), name, kind, control: controlOf(x.__typename, choices.length > 0), required: x.required === true, choices })
  }
  return { label: f.label, fields, summaryNames: f.summaryFields.map((s) => s.name) }
}

/** A field id written twice over ("1000101__GID_1000101__GID_2645348") is refused by the data reader; the short form ("1000101___2645348") works. Single-GID ids are fine as they are. */
export function shortFieldId(id: string): string {
  const m = /^(\d+)__GID_\1__GID_(\d+)$/.exec(id)
  return m ? `${m[1]}___${m[2]}` : id
}

const norm = (s: string): string => s.trim().toLowerCase()

/** The field to filter and date by: the first of the source's date names the form really has, or null (then the day it was created is used). */
export function pickDateField(info: FormInfo, source: EntrySource): FormField | null {
  for (const want of source.dates) {
    const hit = info.fields.find((f) => norm(f.name) === norm(want))
    if (hit) return hit
  }
  return null
}

/**
 * What an entry is about, in a line: the form's summary fields as "Label: value", leaving out dates (the date has its own column).
 * When the form's summary is only dates or is empty, the first two filled-in fields stand in.
 */
export function summaryText(fields: EntryField[], summaryNames: string[]): string {
  const part = (f: EntryField) => `${f.label}: ${f.text}`
  const chosen = summaryNames.map((n) => fields.find((f) => f.label === n)).filter((f): f is EntryField => !!f && !!f.text && f.kind !== 'date')
  const use = chosen.length > 0 ? chosen : fields.filter((f) => f.text && f.kind !== 'date').slice(0, 2)
  return use.map(part).join(' · ')
}

const CREATED_NAMES = new Set(['creation datetime', 'modified datetime'])

interface RawRow {
  formEntry: {
    id: string
    rowVersion: number
    createDate: string | null
    modifyDate: string | null
    creator: { displayName: string } | null
    modifier: { displayName: string } | null
    record: { id: string; displayName: string } | null
    data: Array<{ name: string; value: unknown; valueAsString: string }>
  }
}

/** One platform row as an entry. `dateField` is the field the entry's day comes from (null: the day it was created). */
export function toEntry(row: RawRow['formEntry'], info: FormInfo, dateField: FormField | null): Entry {
  const byName = new Map(row.data.map((d) => [d.name, d]))
  const fields: EntryField[] = []
  for (const f of info.fields) {
    if (CREATED_NAMES.has(norm(f.name))) continue
    const d = byName.get(f.name)
    const text = d ? valueText(f.kind, d) : ''
    fields.push({ label: f.name, text, kind: f.kind })
  }
  const textOf = (name: string): string => fields.find((f) => f.label === name)?.text ?? ''
  const summary = summaryText(fields, info.summaryNames)
  const dateText = dateField ? textOf(dateField.name) : ''
  return {
    id: row.id,
    version: row.rowVersion,
    dateIso: entryDay(CREATED_NAMES.has(norm(dateField?.name ?? '')) ? '' : dateText, row.createDate),
    summary,
    // Community-wide forms hang off the community itself; naming it on every row would only be noise.
    record: row.record && row.record.id !== COMMUNITY_RECORD_ID ? row.record.displayName : '',
    createdBy: row.creator?.displayName ?? '',
    createdAt: row.createDate ?? '',
    modifiedBy: row.modifier?.displayName ?? '',
    modifiedAt: row.modifyDate ?? '',
    fields,
  }
}

const ENTRIES_QUERY = `
  query($formId: String!, $unitId: String, $recordId: String, $fields: [String!], $filter: [QueryFilterInput!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, recordId: $recordId, start: $start, count: 100, filter: $filter) {
      totalSize
      rows {
        formEntry {
          id
          rowVersion
          createDate
          modifyDate
          creator { displayName }
          modifier { displayName }
          record { id displayName }
          data(fields: $fields) { name value valueAsString }
        }
      }
    }
  }
`

interface EntriesResponse {
  formEntries: { totalSize?: number | null; rows: RawRow[] }
}

export interface Loaded {
  info: FormInfo
  dateField: FormField | null
  entries: Entry[]
  /** How many entries match the dates chosen on the platform (may be more than were read). */
  total: number
}

/** Reads the entries of one source for a range of days ('' = no limit on that side). */
export async function loadEntries(source: EntrySource, from: string, to: string, recordId?: string): Promise<Loaded> {
  const info = await fetchFormInfo(source.formId)
  const dateField = pickDateField(info, source)
  const variables = {
    formId: source.formId,
    // The platform takes a record or a unit, never both.
    unitId: recordId ? null : DEMO_UNIT_ID,
    recordId: recordId ?? null,
    fields: info.fields.map((f) => f.id),
    filter: dateField ? dateFilter(dateField.id, from, to) : [],
  }
  const first = await gql<EntriesResponse>(ENTRIES_QUERY, { ...variables, start: 0 })
  const rows = [...first.formEntries.rows]
  const total = first.formEntries.totalSize ?? rows.length
  if (rows.length >= PAGE_SIZE && rows.length < total) {
    const starts: number[] = []
    for (let s = PAGE_SIZE; s < total && s < MAX_ENTRIES; s += PAGE_SIZE) starts.push(s)
    const pages = await Promise.all(starts.map((s) => gql<EntriesResponse>(ENTRIES_QUERY, { ...variables, start: s })))
    for (const p of pages) rows.push(...p.formEntries.rows)
  }
  const entries = rows.slice(0, MAX_ENTRIES).map((r) => toEntry(r.formEntry, info, dateField))
  return { info, dateField, entries, total }
}

/** One entry by its id (for a link straight to it). Null when it cannot be found. */
export async function loadOneEntry(source: EntrySource, id: string): Promise<Entry | null> {
  const info = await fetchFormInfo(source.formId)
  const dateField = pickDateField(info, source)
  const r = await gql<{ remoteObject: RawRow['formEntry'] | null }>(
    `query($id: String!, $fields: [String!]) {
       remoteObject(id: $id) {
         ... on FormRow {
           id rowVersion createDate modifyDate
           creator { displayName } modifier { displayName } record { id displayName }
           data(fields: $fields) { name value valueAsString }
         }
       }
     }`,
    { id, fields: info.fields.map((f) => f.id) },
  )
  return r.remoteObject?.id ? toEntry(r.remoteObject, info, dateField) : null
}

// ------------------------------------------------------------------ adding, changing and removing

/** The record (a resident, a staff member) an entry's "top" id belongs to. Null when it cannot be found. */
export async function resolveRecordId(entryTopId: string): Promise<string | null> {
  const r = await gql<{ remoteObject: { record?: { id: string } | null } | null }>(`query($id: String!) { remoteObject(id: $id) { ... on FormRow { record { id } } } }`, { id: entryTopId })
  return r.remoteObject?.record?.id ?? null
}

const CREATE_ROW = `mutation($f: String!, $r: String!, $v: JSON) { createFormRow(formId: $f, recordId: $r, fieldValues: $v) { id rowVersion } }`
const UPDATE_ROW = `mutation($id: String!, $v: JSON!, $ver: Int) { updateFormRow(id: $id, fieldValues: $v, expectedVersion: $ver) { id rowVersion } }`
const DELETE_ROW = `mutation($id: String!, $ver: Int) { deleteFormRow(id: $id, expectedVersion: $ver) }`

/** Adds an entry to a form on a record (the community itself when none is given). Returns its id. */
export async function createEntry(formId: string, values: Record<string, unknown>, recordId?: string): Promise<string> {
  const r = await gql<{ createFormRow: { id: string } }>(CREATE_ROW, { f: formId, r: recordId ?? COMMUNITY_RECORD_ID, v: values })
  return r.createFormRow.id
}

/** Changes an entry. The platform refuses it if someone else changed the entry since it was read (the version no longer matches). */
export async function updateEntry(id: string, values: Record<string, unknown>, version: number): Promise<void> {
  await gql<unknown>(UPDATE_ROW, { id, v: values, ver: version })
}

export async function deleteEntry(id: string, version: number): Promise<void> {
  await gql<unknown>(DELETE_ROW, { id, ver: version })
}
