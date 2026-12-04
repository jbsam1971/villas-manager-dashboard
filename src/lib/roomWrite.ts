// Saving room changes to the platform (the rules and values are in roomRules.ts).
//
// Every change has two steps: save the room (checked against the version that was read, so two people cannot overwrite each other),
// then add a row to the Room Change Log. A row cannot be deleted from here, so if the log step fails after the room was saved the
// error says so, and the change itself is still in place.

import { currentUserName } from './currentUser.ts'
import { GqlError } from './gql.ts'
import { backInCountValues, bedsText, isoToPlatformDate, logValues, newRoomValues, outOfCountValues, parseRate, platformMoney, rateText, ROOM_FIELD, ROOM_LOG_FORM, ROOMS_FORM, toIso } from './roomRules.ts'
import type { ChangeKind, NewRoom, OutOfCount } from './roomRules.ts'
import type { Room } from './rooms.ts'
import { createRow, platformDateTime, updateRow } from './scheduleWrite.ts'

/** The room was saved but its change-log row was not. */
export class LogFailedError extends Error {}

/** Someone else changed the room since this page loaded. */
export class RoomChangedError extends Error {
  constructor() {
    super('Someone else changed this room while you were looking at it. The page has been refreshed with their change; please check and try again.')
  }
}

async function saveRoom(room: Room, values: Record<string, unknown>): Promise<void> {
  try {
    await updateRow(room.id, values, room.version)
  } catch (e) {
    if (e instanceof GqlError && e.code === 'CONCURRENT_MODIFICATION') throw new RoomChangedError()
    throw e
  }
}

async function writeLog(args: { roomName: string; roomEntryId: string; kind: ChangeKind; effective: string; oldValue: string; newValue: string; note: string }): Promise<void> {
  try {
    await createRow(ROOM_LOG_FORM, logValues({ ...args, changedAt: platformDateTime(new Date()), changedBy: (await currentUserName()) ?? undefined }))
  } catch (e) {
    throw new LogFailedError(`The change was saved, but it could not be added to the room's change history: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/** Adds a room (counting in census and occupancy from today) and logs it. Returns the new room's entry id. */
export async function createRoom(r: NewRoom): Promise<{ id: string }> {
  const saved = await createRow(ROOMS_FORM, newRoomValues(r))
  const beds = Number(r.beds)
  const rate = parseRate(r.marketRate)
  await writeLog({
    roomName: r.name.trim(),
    roomEntryId: saved.id,
    kind: 'added',
    effective: toIso(new Date()),
    oldValue: '',
    newValue: `${bedsText(beds)}, ${r.classification}${rate !== null ? `, ${platformMoney(rate)} a month` : ''}`,
    note: r.notes,
  })
  return { id: saved.id }
}

/** Changes the market rate (null clears it). */
export async function changeMarketRate(room: Room, rate: number | null, effective: string, note: string): Promise<void> {
  await saveRoom(room, { [ROOM_FIELD.marketRate]: rate === null ? '' : platformMoney(rate) })
  await writeLog({ roomName: room.roomName, roomEntryId: room.id, kind: 'rate', effective, oldValue: rateText(room.marketRate), newValue: rateText(rate), note })
}

/** Changes the number of beds. The caller has already checked it is not below the residents living there. */
export async function changeBeds(room: Room, beds: number, effective: string, note: string): Promise<void> {
  await saveRoom(room, { [ROOM_FIELD.beds]: beds })
  await writeLog({ roomName: room.roomName, roomEntryId: room.id, kind: 'beds', effective, oldValue: bedsText(room.numberOfBeds), newValue: bedsText(beds), note })
}

/** Takes a room out of census and occupancy counting. */
export async function takeOutOfCount(room: Room, o: OutOfCount): Promise<void> {
  await saveRoom(room, outOfCountValues(o))
  await writeLog({
    roomName: room.roomName,
    roomEntryId: room.id,
    kind: 'out',
    effective: o.since,
    oldValue: 'Counted',
    newValue: `Not counted: ${o.reason}${o.expectedBack ? `, expected back ${isoToPlatformDate(o.expectedBack)}` : ''}`,
    note: o.note,
  })
}

/** Puts a room back in census and occupancy counting. */
export async function putBackInCount(room: Room, effective: string, note: string): Promise<void> {
  await saveRoom(room, backInCountValues())
  await writeLog({
    roomName: room.roomName,
    roomEntryId: room.id,
    kind: 'back',
    effective,
    oldValue: `Not counted${room.outOfCountReason ? `: ${room.outOfCountReason}` : ''}`,
    newValue: 'Counted',
    note,
  })
}
