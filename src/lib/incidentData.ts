// Reads every Incident Report in the community and joins each one to its resident (name, room, and where their record opens).
// The rules for what an incident's state is are in incidents.ts.

import { fetchAllPages } from './formRows.ts'
import { getField } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { fetchResidentLists } from './residentRecords.ts'
import type { ResidentRow } from './residentRecords.ts'
import { parseUsDateTime } from './incidents.ts'
import type { Incident, IncidentResident } from './incidents.ts'

export const INCIDENT_FORM = '1000001__FID_incidentReport'
const G = '1000101__GID_'
// Date/Time, Where, Incident Type (Multi), Description, Critical Incident Report, Date & Time Reported, Nurse and Administrator Signature.
const FIELDS = ['188642', '267732', '2708990', '188645', '3141049', '3141051', '222758', '222759'].map((n) => `${G}${n}`)

const QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { id record { baseEntry { topId } } data(fields: $fields) { name value valueAsString } } }
    }
  }
`

interface Row {
  formEntry: { id: string; record: { baseEntry: { topId: string } }; data: FormEntryDataItem[] } | null
}

const choices = (f: FormEntryDataItem | undefined): string[] => {
  const v = f?.value
  if (!Array.isArray(v)) return []
  return v
    .map((x) => (x && typeof x === 'object' && 'displayName' in x ? String((x as { displayName?: string }).displayName ?? '') : ''))
    .map((s) => s.replace(/<[^>]+>/g, '').trim())
    .filter(Boolean)
}
const text = (f: FormEntryDataItem | undefined): string => String(f?.valueAsString ?? '').trim()
/** A single choice's name (no browser needed, unlike formData's getOptionText). */
const choice = (f: FormEntryDataItem | undefined): string => {
  const v = f?.value
  if (v && typeof v === 'object' && 'displayName' in v) return String((v as { displayName?: string }).displayName ?? '').replace(/<[^>]+>/g, '').trim()
  return v === true ? 'yes' : v === false ? 'no' : text(f)
}

/** Reads one entry. Exported for the tests. */
export function toIncident(id: string, recordId: string, data: FormEntryDataItem[], resident: IncidentResident | null): Incident {
  const critical = getField(data, 'Critical Incident Report')
  const criticalText = choice(critical).toLowerCase()
  return {
    id,
    recordId,
    at: parseUsDateTime(text(getField(data, 'Date/Time'))),
    types: choices(getField(data, 'Incident Type (Multi)')),
    where: choices(getField(data, 'Where')),
    description: text(getField(data, 'Description of Incident')),
    critical: /^(yes|true)/.test(criticalText),
    reportedAt: parseUsDateTime(text(getField(data, 'Date & Time Reported (Critical IR)'))),
    nurseSigned: text(getField(data, 'Nurse Signature')) !== '',
    adminSigned: text(getField(data, 'Administrator Signature')) !== '',
    resident,
  }
}

/** Where a resident's record opens: the full page for a current resident in a billed room, otherwise their profile. */
export function residentLink(r: ResidentRow, former: boolean): IncidentResident {
  return {
    name: r.name,
    room: r.room,
    href: !former && r.billingId ? `/residents/${r.billingId}` : `/residents/profile/${encodeURIComponent(r.recordId)}${former ? '?from=former' : ''}`,
  }
}

export async function fetchIncidents(): Promise<Incident[]> {
  const [rows, lists] = await Promise.all([
    fetchAllPages<Row>(QUERY, { formId: INCIDENT_FORM, unitId: DEMO_UNIT_ID, fields: FIELDS }),
    fetchResidentLists().catch(() => null),
  ])
  const who = new Map<string, IncidentResident>()
  for (const r of lists?.former ?? []) who.set(r.recordId, residentLink(r, true))
  for (const r of lists?.active ?? []) who.set(r.recordId, residentLink(r, false))
  return rows
    .filter((r) => r.formEntry)
    .map((r) => {
      const e = r.formEntry!
      const recordId = e.record.baseEntry.topId
      return toIncident(e.id, recordId, e.data, who.get(recordId) ?? null)
    })
}
