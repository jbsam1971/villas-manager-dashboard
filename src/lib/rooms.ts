// Shared Demo Unit "Setup: Rooms" fetch/parse. Used by both the Occupancy
// report (task 6) and the Rent Roll report (task 7, which needs each room's
// resident topId to look up billing). Query/field ids confirmed live against
// Jen's Sandbox during task 6 — see Occupancy.tsx's git history for that
// discovery.

import { fetchAllAsResponse } from './formRows.ts'
import { gql } from './gql.ts'
import { getField, getOptionText, parseIntOrNull, parseBooleanOrNull, parseMoneyOrNull, extractTextFromHtml } from './formData.ts'
import { countsInCensus, platformDateToIso } from './roomRules.ts'
import type { FormEntryDataItem } from './formData.ts'

export const DEMO_UNIT_ID = '111000___148502'
const ROOMS_FORM_ID = '1000001__FID_rooms'

const LABEL_CLASSIFICATION = 'Classification'
const LABEL_MARKET_RATE = 'Price'
const LABEL_COUNTS = 'Counts in Census and Occupancy'
const LABEL_OUT_REASON = 'Out of Count Reason'
const LABEL_OUT_SINCE = 'Out of Count Since'
const LABEL_EXPECTED_BACK = 'Expected Back in Count'
const LABEL_NOTES = 'Notes'

const LABEL_ROOM_NAME = 'Room Name'
const LABEL_RESIDENTS = 'Resident/s in room'
const LABEL_NUMBER_OF_BEDS = 'Number of Beds'
const LABEL_OPEN_BEDS = '# Open Beds'
const LABEL_RESIDENTS_IN_ROOM = '# Residents in Room'
const LABEL_ROOM_AVAILABLE = 'Room Available'

const FIELD_IDS = [
  '1000101___2196517', // Room Name
  '1000101___2195672', // Resident/s in room
  '1000101___2109128', // Number of Beds
  '1000101__GID_26672850', // # Open Beds
  '1000101__GID_2672849', // # Residents in Room
  '1000101___2195689', // Room Available
  '1000101___2274050', // Classification
  '1000101___235523', // Base Price per month (the market rate)
  '1000101___235525', // Room Notes
  '1000101___4760370', // Counts in Census and Occupancy
  '1000101___4760371', // Out of Count Reason
  '1000101___4760372', // Out of Count Since
  '1000101___4760373', // Expected Back in Count
]

const ROOMS_QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      size
      totalSize
      rows {
        formEntry {
          id
          rowVersion
          displayName
          data(fields: $fields) { name value valueAsString }
        }
      }
    }
  }
`

interface RoomRow {
  formEntry: {
    id: string
    rowVersion: number
    displayName: string
    data: FormEntryDataItem[]
  }
}

export interface Room {
  key: string
  /** The room's own form-entry id and version (what a change is saved against). */
  id: string
  version: number
  roomName: string
  /** Real resident name(s) extracted from valueAsString's link text — never the JSON displayName. */
  residentNames: string[]
  /** Parallel to residentNames; the Rent Roll report looks up billing per resident by this topId. */
  residentTopIds: string[]
  numberOfBeds: number | null
  openBeds: number | null
  residentsInRoomCount: number | null
  roomAvailable: boolean | null
  classification: string | null
  /** Market rate per month, in dollars; null when none is set. */
  marketRate: number | null
  /** Whether the room counts toward census and occupancy. A room with no value set counts. */
  countsInCensus: boolean
  outOfCountReason: string | null
  /** "2026-12-04" or '' */
  outOfCountSince: string
  outOfCountExpectedBack: string
  notes: string | null
}

/** The RELATIONSHIP field's `value` is already a real array (not JSON text); `[]` when vacant. */
function parseResidentTopIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => (entry && typeof entry === 'object' && 'topId' in entry ? String((entry as { topId: unknown }).topId) : null))
    .filter((topId): topId is string => topId !== null)
}

function parseRoom(row: RoomRow, index: number): Room {
  const data = row.formEntry.data
  const residentsField = getField(data, LABEL_RESIDENTS)
  const roomNameValue = getField(data, LABEL_ROOM_NAME)?.value

  const rateField = getField(data, LABEL_MARKET_RATE)
  const rateValue = rateField?.value
  const rate = parseMoneyOrNull(rateField?.valueAsString) ?? (typeof rateValue === 'number' ? rateValue : null)
  const dateOf = (label: string) => platformDateToIso(getField(data, label)?.valueAsString)
  return {
    key: `${row.formEntry.displayName}-${index}`,
    id: row.formEntry.id,
    version: row.formEntry.rowVersion,
    roomName: (typeof roomNameValue === 'string' && roomNameValue) || row.formEntry.displayName || `Room ${index + 1}`,
    residentNames: extractTextFromHtml(residentsField?.valueAsString),
    residentTopIds: parseResidentTopIds(residentsField?.value),
    numberOfBeds: parseIntOrNull(getField(data, LABEL_NUMBER_OF_BEDS)?.value),
    openBeds: parseIntOrNull(getField(data, LABEL_OPEN_BEDS)?.value),
    residentsInRoomCount: parseIntOrNull(getField(data, LABEL_RESIDENTS_IN_ROOM)?.value),
    roomAvailable: parseBooleanOrNull(getField(data, LABEL_ROOM_AVAILABLE)?.value),
    classification: getOptionText(getField(data, LABEL_CLASSIFICATION)),
    marketRate: rate,
    countsInCensus: countsInCensus(parseBooleanOrNull(getField(data, LABEL_COUNTS)?.value)),
    outOfCountReason: getOptionText(getField(data, LABEL_OUT_REASON)),
    outOfCountSince: dateOf(LABEL_OUT_SINCE),
    outOfCountExpectedBack: dateOf(LABEL_EXPECTED_BACK),
    notes: getField(data, LABEL_NOTES)?.valueAsString?.trim() || null,
  }
}

/** Real numeric-aware sort — plain string sort would misorder "9" after "10". */
export function compareRoomNamesNaturally(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

export function formatBeds(room: Room): string {
  const { numberOfBeds, openBeds } = room
  if (numberOfBeds === null && openBeds === null) return 'Bed count unavailable'
  if (numberOfBeds === null) return `${openBeds} bed(s) open`
  if (openBeds === null) return `? of ${numberOfBeds} beds open`
  return `${openBeds} of ${numberOfBeds} beds open`
}

/** Fetches every room in the Demo Unit community, parsed and naturally sorted by room name. */
export async function fetchRooms(): Promise<Room[]> {
  const data = await fetchAllAsResponse<RoomRow>(ROOMS_QUERY, {
    formId: ROOMS_FORM_ID,
    unitId: DEMO_UNIT_ID,
    fields: FIELD_IDS,
  })
  return data.formEntries.rows
    .map((row, index) => parseRoom(row, index))
    .sort((a, b) => compareRoomNamesNaturally(a.roomName, b.roomName))
}

interface RemoteObjectResolution {
  topId: string
  record?: { baseEntry: { topId: string } }
}

interface RemoteObjectsResponse {
  remoteObjects: RemoteObjectResolution[]
}

const RESOLVE_RESIDENT_RECORDS_QUERY = `
  query($ids: [String!]!) {
    remoteObjects(ids: $ids) {
      topId
      ... on FormRowInterface { record { baseEntry { topId } } }
    }
  }
`

/**
 * `Room.residentTopIds` (the "Resident/s in room" field's `value`) is NOT the
 * resident's own record — confirmed live against Jen's Sandbox: it's the
 * topId of an "Individual Worksheet" FormRow scoped to that room assignment
 * (`remoteObject(id).displayName` reads e.g. `"Individual Worksheet: Demo
 * Unit→107"`). The resident's actual record — the one Recurring/Ancillary
 * Charges are attached to, and the one `record.baseEntry.topId` on a charge
 * row matches — is that FormRow's **owning record**, one level up.
 *
 * This resolves a batch of those worksheet-row topIds to their owning
 * record's topId in one `remoteObjects` call, returned as a
 * worksheetTopId -> residentRecordTopId map. An id that fails to resolve
 * (unexpected shape, deleted row, etc.) is simply left out of the map rather
 * than thrown — callers should treat a missing entry the same as "no billing
 * data for this room" instead of crashing the page over one bad row.
 */
export async function resolveResidentRecordTopIds(worksheetTopIds: string[]): Promise<Map<string, string>> {
  const uniqueIds = Array.from(new Set(worksheetTopIds))
  if (uniqueIds.length === 0) return new Map()

  const data = await gql<RemoteObjectsResponse>(RESOLVE_RESIDENT_RECORDS_QUERY, { ids: uniqueIds })
  const map = new Map<string, string>()
  for (const obj of data.remoteObjects) {
    const resolved = obj.record?.baseEntry?.topId
    if (resolved) map.set(obj.topId, resolved)
  }
  return map
}
