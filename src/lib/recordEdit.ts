// Editing a resident's information from the record page: which boxes a card's editor shows, what they start with, and how its entries are read.
// The logic is pure and tested in tests/recordEdit.test.ts; the screen is components/RecordEditor.tsx.

import { fetchFormInfo, loadEntries } from './entries/entryData.ts'
import type { FormInfo } from './entries/entryData.ts'
import { inputFromText, platformValue } from './entries/entryForm.ts'
import type { FormBox, Inputs } from './entries/entryForm.ts'
import type { Entry } from './entries/entryLogic.ts'
import type { EntrySource } from './entries/sources.ts'

/** What one card can change: which platform form, and which of its fields. */
export interface EditSpec {
  formId: string
  /** What one entry is called, singular and lower case ("allergy"). */
  noun: string
  /** True when a resident can have several (allergies, contacts); false when there is one set of answers (code status). */
  multi: boolean
  /** Fields (by name) that make up the line naming each saved entry in the list. */
  titleNames?: string[]
  /** On-screen names for fields whose platform names are confusing, by platform name. */
  labels?: Record<string, string>
  /** Extra answers the platform needs whenever the field `when` is being saved (by field name; box values such as 'no'). */
  alsoSet?: Array<{ when: string; name: string; value: string }>
  /** The end-date field. When given, an entry is ended (given today's date) rather than removed, because the platform will not delete it. */
  endName?: string
  /** Other answers the platform wants when an entry is ended (diagnoses also select "Discontinue Diagnosis"). Box values, by field name. */
  endAlso?: Array<{ name: string; value: string | boolean }>
  /** Only these fields (platform field ids, in the order shown). Leave out to offer every field that can be typed in. */
  fieldIds?: string[]
  /** Only these fields, by name, in this order (names are matched ignoring capitals). Ignored when `fieldIds` is given. */
  names?: string[]
}

/** A field id's number ("1000101__GID_248241" and "1000101___248241" are the same field). */
export const fieldNumber = (id: string): string => /(\d+)$/.exec(id)?.[1] ?? id

const AUTO = /^(creation|modified) datetime$/i

/** The boxes the editor shows: every field that can be typed in, or just the chosen ones, in the order asked for. */
export function boxesFor(info: FormInfo, spec: Pick<EditSpec, 'fieldIds' | 'names' | 'labels'>): FormBox[] {
  const typeable = info.fields.filter((f) => f.control && !AUTO.test(f.name))
  let chosen = typeable
  if (spec.fieldIds && spec.fieldIds.length > 0) {
    const want = spec.fieldIds.map(fieldNumber)
    chosen = want.map((n) => typeable.find((f) => fieldNumber(f.id) === n)).filter((f): f is (typeof typeable)[number] => !!f)
  } else if (spec.names && spec.names.length > 0) {
    chosen = spec.names.map((n) => typeable.find((f) => f.name.toLowerCase() === n.toLowerCase())).filter((f): f is (typeof typeable)[number] => !!f)
  }
  return chosen.map((f) => ({ id: f.id, name: f.name, label: spec.labels?.[f.name], control: f.control!, required: f.required, choices: f.choices }))
}

/** The values to send, plus any answers the platform needs alongside the ones being saved (a typed-in diagnosis must be marked as typed in). */
export function withAlsoSet(info: FormInfo, spec: Pick<EditSpec, 'alsoSet'>, boxes: FormBox[], values: Record<string, unknown>): Record<string, unknown> {
  const out = { ...values }
  for (const rule of spec.alsoSet ?? []) {
    const trigger = boxes.find((b) => b.name === rule.when)
    const target = info.fields.find((f) => f.name === rule.name && f.control)
    if (trigger && target && trigger.id in values) out[target.id] = platformValue(target.control!, rule.value)
  }
  return out
}

/** What to send to end an entry: today's date in its end-date field, plus anything else the platform wants. Null when the form has no such field. */
export function endValues(info: FormInfo, spec: Pick<EditSpec, 'endName' | 'endAlso'>, todayUs: string): Record<string, unknown> | null {
  const end = spec.endName ? info.fields.find((f) => f.name === spec.endName) : undefined
  if (!end) return null
  const out: Record<string, unknown> = { [end.id]: todayUs }
  for (const a of spec.endAlso ?? []) {
    const f = info.fields.find((x) => x.name === a.name && x.control)
    if (f) out[f.id] = platformValue(f.control!, a.value)
  }
  return out
}

/** The field an entry is ended with, and whether this entry already has an end date. */
export function endInfo(info: FormInfo, entry: Entry, endName: string): { fieldId: string | null; endedOn: string } {
  const field = info.fields.find((f) => f.name === endName)
  return { fieldId: field?.id ?? null, endedOn: entry.fields.find((f) => f.label === endName)?.text ?? '' }
}

/** What each box starts with: empty for a new entry, the saved answers for one being changed. */
export function startingInputs(boxes: FormBox[], entry?: Entry | null, presets?: Record<string, string>): Inputs {
  const out: Inputs = {}
  for (const b of boxes) {
    if (entry) {
      const text = entry.fields.find((f) => f.label === b.name)?.text ?? ''
      out[b.id] = inputFromText(b.control, text, b.choices)
    } else if (presets?.[b.name] !== undefined) out[b.id] = presets[b.name]
    else out[b.id] = b.control === 'checkbox' ? false : b.control === 'multi' ? [] : ''
  }
  return out
}

/** A line naming one saved entry, for the list ("Penicillin · Severe"). */
export function entryTitle(e: Entry, noun: string, names?: string[]): string {
  if (names && names.length > 0) {
    const own = names.map((n) => e.fields.find((f) => f.label.toLowerCase() === n.toLowerCase())?.text ?? '').filter(Boolean)
    if (own.length > 0) return own.join(' · ')
  }
  const parts = e.fields.filter((f) => f.text && f.kind !== 'date').slice(0, 2)
  const line = e.summary.replace(/(^|\s·\s)[^:·]+:\s/g, '$1').trim()
  return line || parts.map((p) => p.text).join(' · ') || `This ${noun}`
}

export interface Rows {
  info: FormInfo
  rows: Entry[]
}

/** Every entry this resident has on a form, with what is needed to change or remove each. */
export async function loadRows(formId: string, recordId: string): Promise<Rows> {
  const source: EntrySource = { key: 'edit', feature: 'Residents', label: 'entries', about: '', formId, dates: [], dateMeaning: '', scope: 'record', write: 'full' }
  const [info, loaded] = await Promise.all([fetchFormInfo(formId), loadEntries(source, '', '', recordId)])
  return { info, rows: loaded.entries }
}

export const errorText = (e: unknown): string => {
  const m = e instanceof Error ? e.message : 'Something went wrong.'
  return /CONCURRENT_MODIFICATION/i.test(m) ? 'Someone else changed this while you had it open. Close it, then open it again to see their change.' : m
}
