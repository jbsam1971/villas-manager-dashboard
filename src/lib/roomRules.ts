// Rooms: the choices, the checks and the values that get saved (tested in tests/rooms.test.ts).
//
// A room is one entry on the "Setup: Rooms" form. Its market rate is the form's existing "Base Price per month" (a money field),
// and whether it counts toward census and occupancy is "Counts in Census and Occupancy" (blank is treated as Yes, so every room
// that existed before this feature keeps counting). Every change is also written to the "Setup: Room Change Log" form.
// Nothing here talks to the platform; the reading is in rooms.ts and the saving is in roomWrite.ts.

const P = '1000101___'
const O = (n: number) => `1000013___${n}`

export const ROOMS_FORM = '1000001__FID_rooms'
export const ROOM_LOG_FORM = '1000001__FID_roomChangeLog'

/** Field ids on Setup: Rooms. */
export const ROOM_FIELD = {
  name: `${P}2196517`,
  beds: `${P}2109128`,
  classification: `${P}2274050`,
  marketRate: `${P}235523`,
  notes: `${P}235525`,
  countsInCensus: `${P}4760370`,
  outOfCountReason: `${P}4760371`,
  outOfCountSince: `${P}4760372`,
  expectedBack: `${P}4760373`,
}

/** Field ids on Setup: Room Change Log. */
export const LOG_FIELD = {
  room: `${P}4760374`,
  roomEntryId: `${P}4760375`,
  changedAt: `${P}4760376`,
  effectiveDate: `${P}4760377`,
  changeType: `${P}4760378`,
  oldValue: `${P}4760379`,
  newValue: `${P}4760380`,
  changedBy: `${P}4760381`,
  note: `${P}4760382`,
}

/** Room Classifications list (option ids). */
export const CLASSIFICATIONS: Array<{ name: string; id: string }> = [
  { name: 'Assisted Living', id: O(696955) },
  { name: 'Independent Living', id: O(696886) },
  { name: 'Memory Care', id: O(913719) },
]

/** Out of Count Reason list (option ids). */
export const OUT_OF_COUNT_REASONS: Array<{ name: string; id: string }> = [
  { name: 'Renovation or repair', id: O(2314885) },
  { name: 'Staff or storage use', id: O(2314886) },
  { name: 'Model or show room', id: O(2314887) },
  { name: 'Closed by license or state', id: O(2314888) },
  { name: 'Other', id: O(2314889) },
]

/** Room Change Type list (option ids). */
export const CHANGE_TYPE = {
  added: { name: 'Room added', id: O(2314890) },
  beds: { name: 'Beds changed', id: O(2314891) },
  rate: { name: 'Market rate changed', id: O(2314892) },
  out: { name: 'Taken out of count', id: O(2314893) },
  back: { name: 'Put back in count', id: O(2314894) },
  other: { name: 'Other change', id: O(2314895) },
}
export type ChangeKind = keyof typeof CHANGE_TYPE

/** Who the change log says made the change (the platform's own version history records the signed-in user too). */
export const LOG_CHANGED_BY = 'Manager Dashboard'

export const MAX_BEDS = 20
export const MAX_RATE = 100000

// ------------------------------------------------------------------ money and dates

/** "$1,250.50", "1250" or "1,250.5" -> 1250.5; anything else (blank, text, negative, absurd) -> null. */
export function parseRate(s: string): number | null {
  const t = s.trim().replace(/[$,\s]/g, '')
  if (t === '' || !/^\d+(\.\d{1,2})?$/.test(t)) return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 && n <= MAX_RATE ? n : null
}

/** 1250.5 -> "$1,250.50", the format the platform's money field takes. */
export function platformMoney(n: number): string {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** "2026-12-04" (what a date box gives) -> "12/04/2026" (what the platform takes); anything else is returned as ''. */
export function isoToPlatformDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim())
  return m ? `${m[2]}/${m[3]}/${m[1]}` : ''
}

/** "12/04/2026" (what the platform gives) -> "2026-12-04"; anything else is ''. */
export function platformDateToIso(s: string | null | undefined): string {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s ?? '')
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : ''
}

/** A Date as "2026-12-04" in local time. */
export function toIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const isRealIso = (iso: string): boolean => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return false
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3])
}

// ------------------------------------------------------------------ the room as the screens use it

/** What the screens need to know about a room to decide what may change. */
export interface RoomState {
  roomName: string
  numberOfBeds: number | null
  residentsInRoomCount: number | null
  marketRate: number | null
  countsInCensus: boolean
}

/** A room counts unless it was explicitly taken out; an empty value (every room from before this feature) counts. */
export const countsInCensus = (value: boolean | null | undefined): boolean => value !== false

// ------------------------------------------------------------------ adding a room

export interface NewRoom {
  name: string
  beds: string
  classification: string
  marketRate: string
  notes: string
  /** Select to add a room whose name matches a room already on file. */
  allowDuplicate: boolean
}

export const BLANK_ROOM: NewRoom = { name: '', beds: '1', classification: '', marketRate: '', notes: '', allowDuplicate: false }

export type RoomErrors = Partial<Record<keyof NewRoom, string>>

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** What is wrong with the Add New Room form, field by field. `existingNames` are the room names already on file. */
export function validateNewRoom(r: NewRoom, existingNames: string[]): RoomErrors {
  const e: RoomErrors = {}
  if (!r.name.trim()) e.name = 'Enter the room name or number.'
  const beds = Number(r.beds)
  if (!/^\d+$/.test(r.beds.trim()) || beds < 1 || beds > MAX_BEDS) e.beds = `Enter a whole number of beds from 1 to ${MAX_BEDS}.`
  if (!CLASSIFICATIONS.some((c) => c.name === r.classification)) e.classification = 'Choose the type of care for this room.'
  if (r.marketRate.trim() && parseRate(r.marketRate) === null) e.marketRate = 'Enter the monthly market rate in dollars, for example 4,500.'
  if (!e.name && !r.allowDuplicate && existingNames.some((n) => sameName(n, r.name))) {
    e.allowDuplicate = `A room named "${r.name.trim()}" is already on file. If this is a different room, select the box to add it anyway.`
  }
  return e
}

/** The values saved for a new room: it counts in census and occupancy from the start. */
export function newRoomValues(r: NewRoom): Record<string, unknown> {
  const v: Record<string, unknown> = {
    [ROOM_FIELD.name]: r.name.trim(),
    [ROOM_FIELD.beds]: Number(r.beds),
    [ROOM_FIELD.classification]: CLASSIFICATIONS.find((c) => c.name === r.classification)?.id,
    [ROOM_FIELD.countsInCensus]: true,
  }
  const rate = parseRate(r.marketRate)
  if (rate !== null) v[ROOM_FIELD.marketRate] = platformMoney(rate)
  if (r.notes.trim()) v[ROOM_FIELD.notes] = r.notes.trim()
  return v
}

// ------------------------------------------------------------------ changing a room

/** The market rate: a dollar amount, or blank to clear it. Returns an error message or null. */
export function validateRate(input: string): string | null {
  if (input.trim() === '') return null
  return parseRate(input) === null ? 'Enter the monthly market rate in dollars, for example 4,500.' : null
}

/** Changing the number of beds: a whole number, never below the people living there now. Returns an error message or null. */
export function validateBeds(input: string, room: Pick<RoomState, 'residentsInRoomCount'>): string | null {
  const t = input.trim()
  if (!/^\d+$/.test(t)) return `Enter a whole number of beds from 1 to ${MAX_BEDS}.`
  const n = Number(t)
  if (n < 1 || n > MAX_BEDS) return `Enter a whole number of beds from 1 to ${MAX_BEDS}.`
  const living = room.residentsInRoomCount ?? 0
  if (n < living) return `${living} ${living === 1 ? 'resident lives' : 'residents live'} in this room now, so it cannot have fewer than ${living} ${living === 1 ? 'bed' : 'beds'}. Move a resident first.`
  return null
}

export interface OutOfCount {
  reason: string
  /** Dates as "2026-12-04" (blank allowed for the expected date). */
  since: string
  expectedBack: string
  note: string
}

/** Taking a room out of the count needs a reason and a start date; an expected return date, if given, cannot be before the start. */
export function validateOutOfCount(o: OutOfCount, room: Pick<RoomState, 'residentsInRoomCount'>): Partial<Record<keyof OutOfCount | 'room', string>> {
  const e: Partial<Record<keyof OutOfCount | 'room', string>> = {}
  if ((room.residentsInRoomCount ?? 0) > 0) e.room = 'Someone lives in this room now. Move the resident first, then take the room out of the count.'
  if (!OUT_OF_COUNT_REASONS.some((r) => r.name === o.reason)) e.reason = 'Choose why the room is not being counted.'
  if (!isRealIso(o.since)) e.since = 'Choose the date the room stopped counting.'
  if (o.expectedBack.trim() !== '') {
    if (!isRealIso(o.expectedBack)) e.expectedBack = 'Choose a real date, or leave it blank if you do not know.'
    else if (isRealIso(o.since) && o.expectedBack < o.since) e.expectedBack = 'The expected date cannot be before the date the room stopped counting.'
  }
  return e
}

/**
 * The day a change took effect: a real date, today or earlier. A change applies the moment it is saved, so a later date would
 * leave the history saying something has not happened yet while the room already shows it. Earlier is fine: it records a change
 * that was made in real life before it was typed in.
 */
export function validateEffectiveDay(iso: string, today: string): string | null {
  if (!isRealIso(iso)) return 'Choose the date the change took effect.'
  return iso > today ? 'The change applies as soon as you save, so choose today or an earlier date.' : null
}

/** Putting a room back needs the date it started counting again. */
export function validateBackInCount(date: string): string | null {
  return isRealIso(date) ? null : 'Choose the date the room started counting again.'
}

/** The room values to save when taking a room out of the count. */
export function outOfCountValues(o: OutOfCount): Record<string, unknown> {
  return {
    [ROOM_FIELD.countsInCensus]: false,
    [ROOM_FIELD.outOfCountReason]: OUT_OF_COUNT_REASONS.find((r) => r.name === o.reason)?.id,
    [ROOM_FIELD.outOfCountSince]: isoToPlatformDate(o.since),
    [ROOM_FIELD.expectedBack]: o.expectedBack.trim() ? isoToPlatformDate(o.expectedBack) : '',
  }
}

/** The room values to save when putting a room back in the count: the reason and dates are cleared (the log keeps them). */
export function backInCountValues(): Record<string, unknown> {
  return { [ROOM_FIELD.countsInCensus]: true, [ROOM_FIELD.outOfCountReason]: '', [ROOM_FIELD.outOfCountSince]: '', [ROOM_FIELD.expectedBack]: '' }
}

// ------------------------------------------------------------------ the change log

export interface LogEntry {
  roomName: string
  roomEntryId: string
  kind: ChangeKind
  /** When the change was made, already in the platform's date-time format ("12/04/2026 9:00AM"). */
  changedAt: string
  /** The day the change takes effect, as "2026-12-04". */
  effective: string
  oldValue: string
  newValue: string
  note: string
  /** Who made the change (the signed-in person's name); the dashboard's own name when it is not known. */
  changedBy?: string
}

/** The values for one Setup: Room Change Log row. */
export function logValues(e: LogEntry): Record<string, unknown> {
  const v: Record<string, unknown> = {
    [LOG_FIELD.room]: e.roomName,
    [LOG_FIELD.roomEntryId]: e.roomEntryId,
    [LOG_FIELD.changedAt]: e.changedAt,
    [LOG_FIELD.changeType]: CHANGE_TYPE[e.kind].id,
    [LOG_FIELD.oldValue]: e.oldValue,
    [LOG_FIELD.newValue]: e.newValue,
    [LOG_FIELD.changedBy]: e.changedBy?.trim() || LOG_CHANGED_BY,
  }
  const eff = isoToPlatformDate(e.effective)
  if (eff) v[LOG_FIELD.effectiveDate] = eff
  if (e.note.trim()) v[LOG_FIELD.note] = e.note.trim()
  return v
}

/** "$4,500.00", or "not set" for no rate. */
export const rateText = (n: number | null): string => (n === null ? 'not set' : platformMoney(n))
/** "3 beds" / "1 bed". */
export const bedsText = (n: number | null): string => (n === null ? 'not set' : `${n} ${n === 1 ? 'bed' : 'beds'}`)
