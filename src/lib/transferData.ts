// Reads the Discharge/Transfer and Admissions entries in the community and turns them into hospital transfers, each joined to
// its resident. The rules are in transfers.ts.

import { fetchAllPages } from './formRows.ts'
import { getField } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { fetchResidentLists } from './residentRecords.ts'
import { residentLink } from './incidentData.ts'
import type { IncidentResident } from './incidents.ts'
import { parseUsDateTime } from './incidents.ts'
import { buildTransfers, dateFromValue } from './transfers.ts'
import type { AdmissionEntry, MoveEntry, Transfer } from './transfers.ts'

export const MOVE_FORM = '1000001__FID_discharge'
export const ADMISSIONS_FORM = '1000001__FID_admissions'
// Date, Type of Move/Transfer, Reasons for move/transfer, List destination and address.
const MOVE_FIELDS = ['1000101___192603', '1000101___192604', '1000101___192635', '1000101___192638']
// Date/Time, Admission Type.
const ADMISSION_FIELDS = ['1000101__GID_2203211', '1000101__GID_2203232']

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

const text = (f: FormEntryDataItem | undefined): string => String(f?.valueAsString ?? '').trim()
const choice = (f: FormEntryDataItem | undefined): string => {
  const v = f?.value
  if (v && typeof v === 'object' && 'displayName' in v) return String((v as { displayName?: string }).displayName ?? '').replace(/<[^>]+>/g, '').trim()
  return text(f)
}
const when = (f: FormEntryDataItem | undefined): Date | null => dateFromValue(f?.value) ?? parseUsDateTime(text(f))

/** Exported for the tests. */
export function toMove(id: string, recordId: string, data: FormEntryDataItem[]): MoveEntry {
  return {
    id,
    recordId,
    at: when(getField(data, 'Date')),
    type: choice(getField(data, 'Type Move/Trans')),
    reason: text(getField(data, 'Reasons')),
    destination: text(getField(data, 'Destination')),
  }
}

export function toAdmission(id: string, recordId: string, data: FormEntryDataItem[]): AdmissionEntry {
  return { id, recordId, at: when(getField(data, 'Date/Time')), type: choice(getField(data, 'Admission Type')) }
}

const rows = (list: Row[]) => list.filter((r) => r.formEntry).map((r) => r.formEntry!)

/** Every Discharge/Transfer and Admissions entry in the community (also what the census trend is worked out from). */
export async function fetchMovesAndAdmissions(): Promise<{ moves: MoveEntry[]; admissions: AdmissionEntry[] }> {
  const [moves, admissions] = await Promise.all([
    fetchAllPages<Row>(QUERY, { formId: MOVE_FORM, unitId: DEMO_UNIT_ID, fields: MOVE_FIELDS }),
    fetchAllPages<Row>(QUERY, { formId: ADMISSIONS_FORM, unitId: DEMO_UNIT_ID, fields: ADMISSION_FIELDS }),
  ])
  return {
    moves: rows(moves).map((e) => toMove(e.id, e.record.baseEntry.topId, e.data)),
    admissions: rows(admissions).map((e) => toAdmission(e.id, e.record.baseEntry.topId, e.data)),
  }
}

export async function fetchTransfers(): Promise<Transfer[]> {
  const [{ moves, admissions }, lists] = await Promise.all([fetchMovesAndAdmissions(), fetchResidentLists().catch(() => null)])
  const who = new Map<string, IncidentResident>()
  for (const r of lists?.former ?? []) who.set(r.recordId, residentLink(r, true))
  for (const r of lists?.active ?? []) who.set(r.recordId, residentLink(r, false))
  return buildTransfers(moves, admissions, (id) => who.get(id) ?? null)
}
