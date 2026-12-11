// The community's name, the line under it, and its logo, shown at the top of the left menu.
//
// They live in one entry of the "Setup: Dashboard Settings" form (the Community record's only entry), so everyone who signs in
// to the dashboard sees the same thing. The logo is a small picture kept as text (a data URL) in the form's Logo field: the
// Settings page shrinks whatever file is chosen first (fitSize), so it stays small.
// The checks and sizes here are tested in tests/branding.test.ts; the loading and saving are below.

import { fetchAllPages } from './formRows.ts'
import { getField } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { createRow, updateRow } from './scheduleWrite.ts'

export const SETTINGS_FORM = '1000001__FID_dashboardSettings'
export const SETTINGS_FIELD = { name: '1000101___4760383', subtitle: '1000101___4760384', logo: '1000101___4760385' }

/** What the menu shows until the community has set its own. */
export const DEFAULT_NAME = '[Community name]'
export const DEFAULT_SUBTITLE = 'Assisted Living · Memory Care'

export const MAX_NAME = 60
export const MAX_SUBTITLE = 80
/** The longest side the saved logo can have, in pixels (the menu shows it at 44 pixels; this keeps it sharp on large screens). */
export const LOGO_MAX_SIDE = 160
/** The largest logo text that is saved (a 160-pixel picture is far smaller than this). */
export const MAX_LOGO_CHARS = 150_000

export interface Branding {
  name: string
  subtitle: string
  /** A picture as a data URL, or null for no logo. */
  logo: string | null
}

export const DEFAULT_BRANDING: Branding = { name: DEFAULT_NAME, subtitle: DEFAULT_SUBTITLE, logo: null }

/** What is saved, plus where (the entry's id and version), so a change can be saved against it. */
export interface SavedBranding extends Branding {
  entry: { id: string; version: number } | null
  /** False until the community has saved its own settings. */
  isSet: boolean
}

/** Only a real picture is ever put in an image tag. */
export function isImageDataUrl(s: unknown): s is string {
  return typeof s === 'string' && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s)
}

/** The size a picture shrinks to so its longest side is at most `max`, keeping its shape. A small picture is left alone. */
export function fitSize(width: number, height: number, max: number = LOGO_MAX_SIDE): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 }
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

export type BrandingErrors = Partial<Record<'name' | 'subtitle' | 'logo', string>>

/** What is wrong with the Settings form. The name is required; the line under it and the logo are optional. */
export function validateBranding(b: Branding): BrandingErrors {
  const e: BrandingErrors = {}
  if (!b.name.trim()) e.name = 'Enter the community name.'
  else if (b.name.trim().length > MAX_NAME) e.name = `Keep the name to ${MAX_NAME} characters or fewer.`
  if (b.subtitle.trim().length > MAX_SUBTITLE) e.subtitle = `Keep this to ${MAX_SUBTITLE} characters or fewer.`
  if (b.logo !== null) {
    if (!isImageDataUrl(b.logo)) e.logo = 'That is not a picture the dashboard can use. Choose a PNG, JPG, GIF or WebP file.'
    else if (b.logo.length > MAX_LOGO_CHARS) e.logo = 'That picture is too large. Choose a smaller one.'
  }
  return e
}

/** The values saved to the settings entry. A blank line or no logo clears the field. */
export function brandingValues(b: Branding): Record<string, unknown> {
  return { [SETTINGS_FIELD.name]: b.name.trim(), [SETTINGS_FIELD.subtitle]: b.subtitle.trim(), [SETTINGS_FIELD.logo]: b.logo ?? '' }
}

/** Reads the settings out of an entry's fields; anything missing falls back to the default, except the logo (none). */
export function parseBranding(data: FormEntryDataItem[]): Branding {
  const text = (label: string): string => {
    const f = getField(data, label)
    return (typeof f?.value === 'string' ? f.value : f?.valueAsString ?? '').trim()
  }
  const logo = text('Logo')
  return { name: text('Community Name') || DEFAULT_NAME, subtitle: text('Subtitle'), logo: isImageDataUrl(logo) ? logo : null }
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

/** Reads the community's saved settings (the defaults when none are saved yet). */
export async function fetchBranding(): Promise<SavedBranding> {
  const rows = await fetchAllPages<Row>(QUERY, { formId: SETTINGS_FORM, unitId: DEMO_UNIT_ID, fields: Object.values(SETTINGS_FIELD) })
  const first = rows[0]?.formEntry
  if (!first) return { ...DEFAULT_BRANDING, entry: null, isSet: false }
  const b = parseBranding(first.data)
  return { ...b, subtitle: b.subtitle, entry: { id: first.id, version: first.rowVersion }, isSet: true }
}

/** Saves the settings: changes the existing entry, or creates it the first time. Returns what is now saved. */
export async function saveBranding(current: SavedBranding, next: Branding): Promise<SavedBranding> {
  const values = brandingValues(next)
  // The goals and state deadline (communitySettings.ts) are saved to this same entry, so use its latest version.
  const entry = current.entry ? ((await fetchBranding()).entry ?? current.entry) : null
  if (entry) {
    const saved = await updateRow(entry.id, values, entry.version)
    return { ...next, name: next.name.trim(), subtitle: next.subtitle.trim(), entry: { id: saved.id, version: saved.rowVersion }, isSet: true }
  }
  const saved = await createRow(SETTINGS_FORM, values)
  return { ...next, name: next.name.trim(), subtitle: next.subtitle.trim(), entry: { id: saved.id, version: saved.rowVersion }, isSet: true }
}
