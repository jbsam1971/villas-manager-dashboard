// The community's own rules and goals, kept on the same "Setup: Dashboard Settings" entry as the name and logo (branding.ts).
// Each one is a number the community types on the Settings page. A blank box means "not set": the dashboard then uses the
// fallback named below (the state deadline) or shows no goal line (the goals). Created 2026-12-11.
// The rules (reading, checking, what is sent) are pure and tested in tests/communitySettings.test.ts.

import { fetchAllPages } from './formRows.ts'
import { getField } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { createRow, updateRow } from './scheduleWrite.ts'
import { SETTINGS_FORM } from './branding.ts'

export type SettingKey = 'stateReportHours' | 'writtenReportDays' | 'occupancyBudget' | 'medPassGoal' | 'fallsGoal' | 'careHoursBudget' | 'overtimeGoal'

export interface SettingInfo {
  key: SettingKey
  /** Platform field id. */
  id: string
  /** The field's name on the platform (how its value is read back). */
  name: string
  /** What the Settings page calls it. */
  label: string
  hint: string
  /** Whole numbers only. */
  whole: boolean
  min: number
  max: number
}

export const SETTINGS: SettingInfo[] = [
  { key: 'stateReportHours', id: '1000101___4760413', name: 'State Report Hours', label: 'Report a critical incident to the state within (hours)', hint: 'Your state’s deadline. Leave blank to use 24 hours.', whole: true, min: 1, max: 720 },
  { key: 'writtenReportDays', id: '1000101___4760414', name: 'State Written Report Days', label: 'Send the written follow-up report within (days)', hint: 'Leave blank if your state does not ask for one.', whole: true, min: 1, max: 60 },
  { key: 'occupancyBudget', id: '1000101___4760415', name: 'Occupancy Budget Pct', label: 'Occupancy budget (%)', hint: 'For example 93.', whole: false, min: 0, max: 100 },
  { key: 'medPassGoal', id: '1000101___4760416', name: 'Med Pass Goal Pct', label: 'Med pass on-time goal (%)', hint: 'For example 98.', whole: false, min: 0, max: 100 },
  { key: 'fallsGoal', id: '1000101___4760417', name: 'Falls Goal Per 1000 Days', label: 'Falls goal (per 1,000 resident days)', hint: 'Stay under this number. For example 7.', whole: false, min: 0, max: 1000 },
  { key: 'careHoursBudget', id: '1000101___4760418', name: 'Care Hours Budget', label: 'Care hours budget (per resident day)', hint: 'For example 2.9.', whole: false, min: 0, max: 24 },
  { key: 'overtimeGoal', id: '1000101___4760419', name: 'Overtime Goal Pct', label: 'Overtime goal (% of hours)', hint: 'Stay under this number. For example 4.', whole: false, min: 0, max: 100 },
]

/** The state deadline used when the community has not entered its own (the most common rule we found). */
export const DEFAULT_STATE_REPORT_HOURS = 24

export type CommunitySettings = Record<SettingKey, number | null>

export const EMPTY_SETTINGS: CommunitySettings = { stateReportHours: null, writtenReportDays: null, occupancyBudget: null, medPassGoal: null, fallsGoal: null, careHoursBudget: null, overtimeGoal: null }

/** A saved number ("1,234.5", "24") or null when blank or not a number. */
export function readNumber(text: string | null | undefined): number | null {
  const t = String(text ?? '').replace(/[,%\s]/g, '')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

export function parseSettings(data: FormEntryDataItem[]): CommunitySettings {
  const out: CommunitySettings = { ...EMPTY_SETTINGS }
  for (const s of SETTINGS) {
    const f = getField(data, s.name)
    out[s.key] = readNumber(typeof f?.value === 'number' ? String(f.value) : f?.valueAsString)
  }
  return out
}

/** The hours a community has to report a critical incident to the state. */
export const stateHours = (s: CommunitySettings): number => s.stateReportHours ?? DEFAULT_STATE_REPORT_HOURS

/** What is wrong with what was typed, by setting. Blank is always fine. */
export function settingErrors(inputs: Record<SettingKey, string>): Partial<Record<SettingKey, string>> {
  const out: Partial<Record<SettingKey, string>> = {}
  for (const s of SETTINGS) {
    const raw = (inputs[s.key] ?? '').trim()
    if (raw === '') continue
    const n = readNumber(raw)
    if (n === null) out[s.key] = 'Type a number, or leave it blank.'
    else if (s.whole && !Number.isInteger(n)) out[s.key] = 'Use a whole number.'
    else if (n < s.min || n > s.max) out[s.key] = `Use a number from ${s.min} to ${s.max}.`
  }
  return out
}

/** What is sent to the platform: every box, blank ones cleared. */
export function settingValues(inputs: Record<SettingKey, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const s of SETTINGS) {
    const n = readNumber(inputs[s.key])
    out[s.id] = n === null ? '' : String(n)
  }
  return out
}

export const settingInputs = (s: CommunitySettings): Record<SettingKey, string> =>
  Object.fromEntries(SETTINGS.map((x) => [x.key, s[x.key] === null ? '' : String(s[x.key])])) as Record<SettingKey, string>

export interface SavedSettings {
  values: CommunitySettings
  entry: { id: string; version: number } | null
}

interface Row {
  formEntry: { id: string; rowVersion: number; data: FormEntryDataItem[] }
}

const QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { id rowVersion data(fields: $fields) { name value valueAsString } } }
    }
  }
`

export async function fetchCommunitySettings(): Promise<SavedSettings> {
  const rows = await fetchAllPages<Row>(QUERY, { formId: SETTINGS_FORM, unitId: DEMO_UNIT_ID, fields: SETTINGS.map((s) => s.id) })
  const first = rows[0]?.formEntry
  if (!first) return { values: { ...EMPTY_SETTINGS }, entry: null }
  return { values: parseSettings(first.data), entry: { id: first.id, version: first.rowVersion } }
}

/** Saves the boxes on the settings entry (made the first time when there is none). Returns what is now saved. */
// The name and logo are saved to the same entry from the same page, so the entry's latest version is read just before saving.
export async function saveCommunitySettings(inputs: Record<SettingKey, string>): Promise<SavedSettings> {
  const values = settingValues(inputs)
  const current = await fetchCommunitySettings()
  const saved = current.entry ? await updateRow(current.entry.id, values, current.entry.version) : await createRow(SETTINGS_FORM, values)
  const parsed = Object.fromEntries(SETTINGS.map((s) => [s.key, readNumber(inputs[s.key])])) as CommunitySettings
  return { values: parsed, entry: { id: saved.id, version: saved.rowVersion } }
}
