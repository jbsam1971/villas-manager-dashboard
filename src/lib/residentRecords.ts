// Reading the community's resident records, split into active and former residents.
//
// The platform keeps a resident's status as the record's type: "Resident" for people living here, and the record is also given
// "Discharged Resident" when they leave (the Resident type stays on it). So:
//   active = type Resident and not Discharged Resident;   former = type Discharged Resident.
// Rooms are read separately to show where each active resident lives.

import { plainName } from './addResident.ts'
import { fetchResidentBillings } from './billing.ts'
import { fetchAllAsResponse } from './formRows.ts'
import { parseDate } from './staff.ts'
import { gql } from './gql.ts'
import { DEMO_UNIT_ID, resolveResidentRecordTopIds } from './rooms.ts'
import type { FormEntryDataItem } from './formData.ts'

export const RESIDENT_TYPE_ID = '1000003__FID_resident'
export const DISCHARGED_TYPE_ID = '1000003__FID_dischargedResident'
const ADMISSIONS_FORM = '1000001__FID_admissions'

export interface ResidentRow {
  /** The record's own id (what the platform uses to refer to the person). */
  id: string
  /** The record's base entry id: the id the profile forms are joined by. */
  recordId: string
  /** "First Last" */
  name: string
  /** "Last, First", the record's name on the platform. */
  recordName: string
  room: string | null
  /** The `/residents/:id` id of the full page (with billing), when the person is in a room that has billing. */
  billingId: string | null
  /** First admission on file. */
  admitted: Date | null
  /** The most recent admission entry on file (the move-in, or a re-admission). */
  lastAdmission: Date | null
  /** When the record was last changed (a stand-in for the discharge date, which the platform does not keep as a field). */
  updated: Date | null
}

interface TypeRecord {
  id: string
  displayName: string
  modifyDate: string | null
  baseEntry: { topId: string } | null
}

const LIST_QUERY = `
  query($t: String!, $u: String, $start: Int) {
    listRecordsOfType(recordTypeId: $t, unitId: $u, includeSubUnits: true, start: $start, count: 100) {
      total
      hasMore
      items { id displayName modifyDate ... on Record { baseEntry { topId } } }
    }
  }
`

async function recordsOfType(typeId: string): Promise<TypeRecord[]> {
  const all: TypeRecord[] = []
  for (let start = 0; start < 5000; start += 100) {
    const page = await gql<{ listRecordsOfType: { hasMore: boolean; items: TypeRecord[] } }>(LIST_QUERY, { t: typeId, u: DEMO_UNIT_ID, start })
    all.push(...page.listRecordsOfType.items)
    if (!page.listRecordsOfType.hasMore) break
  }
  return all
}

interface AdmissionRow {
  formEntry: { record: { baseEntry: { topId: string } } | null; data: FormEntryDataItem[] }
}

const ADMISSIONS_QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { record { baseEntry { topId } } data(fields: $fields) { name value valueAsString } } }
    }
  }
`

/** Earliest and latest admission date-time per record base entry id. */
async function admissionDates(): Promise<Map<string, { first: Date; last: Date }>> {
  const res = await fetchAllAsResponse<AdmissionRow>(ADMISSIONS_QUERY, { formId: ADMISSIONS_FORM, unitId: DEMO_UNIT_ID, fields: ['1000101__GID_2203211'] })
  const out = new Map<string, { first: Date; last: Date }>()
  for (const r of res.formEntries.rows) {
    const id = r.formEntry.record?.baseEntry.topId
    const when = parseDate(r.formEntry.data[0]?.valueAsString ?? null)
    if (!id || !when) continue
    const cur = out.get(id)
    out.set(id, cur ? { first: when < cur.first ? when : cur.first, last: when > cur.last ? when : cur.last } : { first: when, last: when })
  }
  return out
}

export interface ResidentLists {
  active: ResidentRow[]
  former: ResidentRow[]
  /** People a room lists who are not active residents (for example a discharged resident, or a lead). Worth checking in BlueStep. */
  roomOnly: Array<{ name: string; room: string }>
}

/** Active and former residents, each sorted by name. */
export async function fetchResidentLists(): Promise<ResidentLists> {
  const [residents, discharged, admissions, billingResult] = await Promise.all([
    recordsOfType(RESIDENT_TYPE_ID),
    recordsOfType(DISCHARGED_TYPE_ID),
    admissionDates().catch(() => new Map<string, { first: Date; last: Date }>()),
    fetchResidentBillings().catch(() => null),
  ])

  // Where each person lives: rooms point at a worksheet row, which resolves to the resident's record.
  const roomByRecord = new Map<string, string>()
  const roomPeople: Array<{ recordId: string; name: string; room: string }> = []
  const billingByRecord = new Map<string, string>()
  if (billingResult) {
    const worksheetIds = billingResult.rooms.flatMap((r) => r.residentTopIds)
    const resolved = await resolveResidentRecordTopIds(worksheetIds).catch(() => new Map<string, string>())
    for (const room of billingResult.rooms) {
      room.residentTopIds.forEach((ws, i) => {
        const rid = resolved.get(ws) ?? ws
        roomByRecord.set(rid, room.roomName)
        roomPeople.push({ recordId: rid, name: plainName(room.residentNames[i] ?? room.residentNames[0] ?? ws), room: room.roomName })
      })
    }
    const withBilling = new Set(billingResult.billings.map((b) => b.residentTopId))
    for (const room of billingResult.rooms) for (const ws of room.residentTopIds) if (withBilling.has(ws)) billingByRecord.set(resolved.get(ws) ?? ws, ws)
  }

  const row = (r: TypeRecord): ResidentRow => {
    const recordId = r.baseEntry?.topId ?? r.id
    const adm = admissions.get(recordId)
    return {
      id: r.id,
      recordId,
      name: plainName(r.displayName),
      recordName: r.displayName,
      room: roomByRecord.get(recordId) ?? null,
      billingId: billingByRecord.get(recordId) ?? null,
      admitted: adm?.first ?? null,
      lastAdmission: adm?.last ?? null,
      updated: r.modifyDate ? new Date(r.modifyDate) : null,
    }
  }

  const gone = new Set(discharged.map((r) => r.id))
  const byName = (a: ResidentRow, b: ResidentRow) => a.recordName.localeCompare(b.recordName)
  const active = residents.filter((r) => !gone.has(r.id)).map(row).sort(byName)
  const activeIds = new Set(active.map((r) => r.recordId))
  return {
    active,
    former: discharged.map(row).sort(byName),
    roomOnly: roomPeople.filter((p) => !activeIds.has(p.recordId)).map((p) => ({ name: p.name, room: p.room })),
  }
}
