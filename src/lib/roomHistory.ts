// Reading a room's change history from the Setup: Room Change Log form.

import { fetchAllPages } from './formRows.ts'
import { getField, getOptionText } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { LOG_FIELD, ROOM_LOG_FORM } from './roomRules.ts'

export interface RoomLogRow {
  id: string
  roomName: string
  roomEntryId: string
  /** When it was recorded, as the platform shows it ("12/04/2026 9:00AM"). */
  changedAt: string
  /** The same moment in milliseconds (0 when it could not be read). */
  recordedMs: number
  effective: string
  changeType: string
  oldValue: string
  newValue: string
  changedBy: string
  note: string
}

interface LogResult {
  formEntry: { id: string; data: FormEntryDataItem[] }
}

const QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { id data(fields: $fields) { name value valueAsString } } }
    }
  }
`

const str = (d: FormEntryDataItem[], label: string): string => getField(d, label)?.valueAsString?.trim() ?? ''

/** Every change-log row, newest first (by when it was recorded). Pass a room's entry id to see just that room. */
export async function fetchRoomLog(roomEntryId?: string): Promise<RoomLogRow[]> {
  const rows = await fetchAllPages<LogResult>(QUERY, { formId: ROOM_LOG_FORM, unitId: DEMO_UNIT_ID, fields: Object.values(LOG_FIELD) })
  const parsed = rows.map((r): RoomLogRow => {
    const d = r.formEntry.data
    const changedAt = str(d, 'Changed At')
    const t = Date.parse(changedAt.replace(/(\d)(AM|PM)$/i, '$1 $2'))
    return {
      id: r.formEntry.id,
      roomName: str(d, 'Room'),
      roomEntryId: str(d, 'Room Entry ID'),
      changedAt,
      effective: str(d, 'Effective Date'),
      changeType: getOptionText(getField(d, 'Change Type')) ?? '',
      oldValue: str(d, 'Old Value'),
      newValue: str(d, 'New Value'),
      changedBy: str(d, 'Changed By'),
      note: str(d, 'Note'),
      recordedMs: Number.isNaN(t) ? 0 : t,
    }
  })
  return parsed
    .filter((r) => !roomEntryId || r.roomEntryId === roomEntryId)
    .sort((a, b) => b.recordedMs - a.recordedMs)
}
