// Staffing Calendar — saving to the platform.
//
// Plugs the offer flow (lib/scheduling/offers.ts) into the real forms: Schedule Shift, Shift Offer,
// Message Log and Shift Change Log. Changing a shift always goes through the platform's version check
// (`updateFormRow` with `expectedVersion`), which is what makes "first YES wins" true: if two people save
// at once the platform refuses the second with CONCURRENT_MODIFICATION.
//
// Only the schedule forms are written here. Nothing in this file touches HR records, pay, accounts or
// permissions.

import { fetchAllPages } from './formRows.ts'
import { gql, GqlError } from './gql.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { mapShiftRow, readShiftRows } from './scheduleData.ts'
import { parseDate, text } from './staff.ts'
import type { ShiftStore } from './scheduling/claim.ts'
import type { MessageEntry, Offer, OfferDeps, ShiftChange } from './scheduling/offers.ts'
import type { Shift, ShiftStatus } from './scheduling/types.ts'
import type { FormEntryDataItem } from './formData.ts'

// ---------------------------------------------------------------- ids (sandbox org U142196)

const P = '1000101___'
const FORM = {
  offer: '1000001__FID_scheduleOffer',
  message: '1000001__FID_scheduleMessageLog',
  change: '1000001__FID_scheduleShiftChange',
  callOff: '1000001__FID_scheduleCallOff',
  shift: '1000001__FID_scheduleShift',
}

/** The Community record the schedule's setup and log rows hang off. */
export const COMMUNITY_RECORD_ID = '1000002___1154509'

const SHIFT = { employeeName: `${P}3758796`, employeeId: `${P}3758797`, status: `${P}3758798`, source: `${P}3758799`, sameDay: `${P}3758800`, pickupBonus: `${P}3758801`, notes: `${P}3758804` }

const OFFER = {
  shiftId: `${P}3758824`,
  employeeName: `${P}3758825`,
  employeeId: `${P}3758826`,
  tier: `${P}3758827`,
  channel: `${P}3758828`,
  sentAt: `${P}3758829`,
  response: `${P}3758830`,
  respondedAt: `${P}3758831`,
  providerMessageId: `${P}3758832`,
  delivery: `${P}3758833`,
}

const MESSAGE = {
  direction: `${P}3758874`,
  from: `${P}3758875`,
  to: `${P}3758876`,
  community: `${P}3758877`,
  employeeName: `${P}3758878`,
  employeeId: `${P}3758879`,
  template: `${P}3758880`,
  text: `${P}3758881`,
  providerMessageId: `${P}3758882`,
  status: `${P}3758883`,
  loggedAt: `${P}3758884`,
}

const CHANGE = { shiftId: `${P}3758809`, changedAt: `${P}3758810`, type: `${P}3758811`, oldEmployee: `${P}3758812`, newEmployee: `${P}3758813`, changedBy: `${P}3758814`, reason: `${P}3758815` }

const OPT = (n: number) => `1000013___${n}`
const STATUS_OPTION: Record<ShiftStatus, string> = {
  scheduled: OPT(1314124),
  open: OPT(1314125),
  offered: OPT(1314126),
  filled: OPT(1314127),
  called_off: OPT(1314128),
  pto: OPT(1314129),
  cancelled: OPT(1314130),
}
const TIER_OPTION = { no_ot: OPT(1314149), ot: OPT(1314150), agency: OPT(1314151) }
const CHANNEL_OPTION = { sms: OPT(1314152), push: OPT(1314153) }
const RESPONSE_OPTION = { yes: OPT(1314154), no: OPT(1314155), no_reply: OPT(1314156) }
const DIRECTION_OPTION = { out: OPT(1314157), in: OPT(1314158) }
const MESSAGE_STATUS_OPTION = { queued: OPT(1314159), sent: OPT(1314160), delivered: OPT(1314161), failed: OPT(1314162), received: OPT(1314163) }
const TEMPLATE_OPTION: Partial<Record<MessageEntry['template'], string>> = { offer: OPT(1314164), filled: OPT(1314165), already_filled: OPT(1314166) }
const CHANGE_OPTION = { Assigned: OPT(1314187), Updated: OPT(1314193) }

/** The number the simulation texts "from". A fake 555 number: no real text ever leaves the browser. */
export const SIMULATION_NUMBER = '(406) 555-0199'

// ---------------------------------------------------------------- platform calls

const CREATE_ROW = `mutation($f: String!, $r: String!, $v: JSON) { createFormRow(formId: $f, recordId: $r, fieldValues: $v) { id rowVersion } }`
const UPDATE_ROW = `mutation($id: String!, $v: JSON!, $ver: Int) { updateFormRow(id: $id, fieldValues: $v, expectedVersion: $ver) { id rowVersion } }`
const DELETE_ROW = `mutation($id: String!, $ver: Int) { deleteFormRow(id: $id, expectedVersion: $ver) }`

export async function createRow(formId: string, fieldValues: Record<string, unknown>): Promise<{ id: string; rowVersion: number }> {
  const res = await gql<{ createFormRow: { id: string; rowVersion: number } }>(CREATE_ROW, { f: formId, r: COMMUNITY_RECORD_ID, v: fieldValues })
  return res.createFormRow
}

export async function updateRow(id: string, fieldValues: Record<string, unknown>, expectedVersion?: number): Promise<{ id: string; rowVersion: number }> {
  const res = await gql<{ updateFormRow: { id: string; rowVersion: number } }>(UPDATE_ROW, { id, v: fieldValues, ver: expectedVersion })
  return res.updateFormRow
}

export async function deleteRow(id: string, expectedVersion?: number): Promise<void> {
  await gql<{ deleteFormRow: boolean }>(DELETE_ROW, { id, ver: expectedVersion })
}

/** "11/30/2026 9:00AM" — the format the platform's date-time fields take. */
export function platformDateTime(d: Date): string {
  const h = d.getHours()
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()} ${h12}:${String(d.getMinutes()).padStart(2, '0')}${h >= 12 ? 'PM' : 'AM'}`
}

// ---------------------------------------------------------------- shifts

/** Reads one shift fresh from the platform. */
export async function readShift(id: string): Promise<Shift | null> {
  const row = (await readShiftRows()).find((r) => r.id === id)
  return row ? mapShiftRow(row)?.shift ?? null : null
}

/**
 * The live "first save wins" store. `compareAndSet` saves only if the row is still at the version that was
 * read; the platform answers CONCURRENT_MODIFICATION otherwise and this returns { ok: false }.
 */
export function liveShiftStore(nameOf: (employeeId: string) => string): ShiftStore {
  return {
    async get(id) {
      return readShift(id)
    },
    async compareAndSet(id, expectedVersion, patch) {
      const values: Record<string, unknown> = {}
      if (patch.status) values[SHIFT.status] = STATUS_OPTION[patch.status]
      if ('employeeId' in patch) {
        values[SHIFT.employeeId] = patch.employeeId ?? null
        values[SHIFT.employeeName] = patch.employeeId ? nameOf(patch.employeeId) : null
      }
      try {
        const saved = await updateRow(id, values, expectedVersion)
        const fresh = await readShift(id)
        if (!fresh) return { ok: false }
        return { ok: true, shift: { ...fresh, version: saved.rowVersion } }
      } catch (err) {
        if (err instanceof GqlError && err.code === 'CONCURRENT_MODIFICATION') return { ok: false }
        throw err
      }
    },
  }
}

// ---------------------------------------------------------------- offers, messages, changes

const dateTime = (iso: string): string => platformDateTime(new Date(iso))

const DELIVERY_OPTION: Record<Offer['delivery'], string | null> = {
  sent: MESSAGE_STATUS_OPTION.sent,
  failed: MESSAGE_STATUS_OPTION.failed,
  held: MESSAGE_STATUS_OPTION.queued,
  app: null,
}

function offerValues(o: Partial<Offer>): Record<string, unknown> {
  const v: Record<string, unknown> = {}
  if (o.shiftId !== undefined) v[OFFER.shiftId] = o.shiftId
  if (o.employeeName !== undefined) v[OFFER.employeeName] = o.employeeName
  if (o.employeeId !== undefined) v[OFFER.employeeId] = o.employeeId
  if (o.tier !== undefined) v[OFFER.tier] = TIER_OPTION[o.tier]
  if (o.channel !== undefined) v[OFFER.channel] = CHANNEL_OPTION[o.channel]
  if (o.sentAt !== undefined) v[OFFER.sentAt] = dateTime(o.sentAt)
  if (o.response !== undefined) v[OFFER.response] = o.response ? RESPONSE_OPTION[o.response] : null
  if (o.respondedAt !== undefined) v[OFFER.respondedAt] = o.respondedAt ? dateTime(o.respondedAt) : null
  if (o.providerMessageId !== undefined) v[OFFER.providerMessageId] = o.providerMessageId
  if (o.delivery !== undefined) v[OFFER.delivery] = DELIVERY_OPTION[o.delivery]
  return v
}

export async function saveOffer(offer: Omit<Offer, 'id'>): Promise<Offer> {
  const saved = await createRow(FORM.offer, offerValues(offer))
  return { ...offer, id: saved.id }
}

export async function patchOffer(id: string, patch: Partial<Offer>): Promise<void> {
  await updateRow(id, offerValues(patch))
}

export async function logMessage(m: MessageEntry): Promise<void> {
  await createRow(FORM.message, {
    [MESSAGE.direction]: DIRECTION_OPTION[m.direction],
    [MESSAGE.from]: m.direction === 'out' ? SIMULATION_NUMBER : m.phone,
    [MESSAGE.to]: m.direction === 'out' ? m.phone : SIMULATION_NUMBER,
    [MESSAGE.community]: 'Demo Community',
    [MESSAGE.employeeName]: m.employeeName,
    [MESSAGE.employeeId]: m.employeeId,
    [MESSAGE.template]: TEMPLATE_OPTION[m.template] ?? null,
    [MESSAGE.text]: m.text,
    [MESSAGE.providerMessageId]: m.providerMessageId,
    [MESSAGE.status]: MESSAGE_STATUS_OPTION[m.status],
    [MESSAGE.loggedAt]: dateTime(m.at),
  })
}

export async function logChange(c: ShiftChange): Promise<void> {
  await createRow(FORM.change, {
    [CHANGE.shiftId]: c.shiftId,
    [CHANGE.changedAt]: dateTime(c.at),
    [CHANGE.type]: CHANGE_OPTION[c.changeType],
    [CHANGE.oldEmployee]: c.oldEmployee,
    [CHANGE.newEmployee]: c.newEmployee,
    [CHANGE.changedBy]: c.changedBy,
    [CHANGE.reason]: c.reason,
  })
}

// ---------------------------------------------------------------- reading what was already sent

// The platform hands dropdown answers back as their display names, so these are keyed by name (lower case).
const RESPONSE_BY_NAME: Record<string, 'yes' | 'no' | 'no_reply'> = { yes: 'yes', no: 'no', 'no reply': 'no_reply' }
const TIER_BY_NAME: Record<string, Offer['tier']> = { 'no overtime': 'no_ot', overtime: 'ot', agency: 'agency' }
const CHANNEL_BY_NAME: Record<string, Offer['channel']> = { text: 'sms', app: 'push' }
const DELIVERY_BY_NAME: Record<string, Offer['delivery']> = { sent: 'sent', delivered: 'sent', failed: 'failed', queued: 'held' }
const byName = <T,>(map: Record<string, T>, value: string | null): T | undefined => (value ? map[value.toLowerCase()] : undefined)

const OFFER_READ_FIELDS = Object.values(OFFER)

function pick(data: FormEntryDataItem[], name: string): string | null {
  return text(data, name)
}

async function readOffers(keep: (shiftId: string, employeeId: string) => boolean): Promise<Offer[]> {
  const all = await fetchAllPages<{ formEntry: { id: string; data: FormEntryDataItem[] } }>(
    `query($f: String!, $u: String, $fl: [String!], $start: Int) { formEntries(formId: $f, unitId: $u, start: $start, count: 100) { totalSize rows { formEntry { id data(fields: $fl) { name value valueAsString } } } } }`,
    { f: FORM.offer, u: DEMO_UNIT_ID, fl: OFFER_READ_FIELDS },
  )
  return all
    .map((r): Offer | null => {
      const d = r.formEntry.data
      const shiftId = pick(d, 'Shift ID') ?? ''
      if (!keep(shiftId, pick(d, 'Employee ID') ?? '')) return null
      const response = pick(d, 'Response')
      const delivery = pick(d, 'Delivery Status')
      const sent = parseDate(pick(d, 'Sent At'))
      return {
        id: r.formEntry.id,
        shiftId,
        employeeId: pick(d, 'Employee ID') ?? '',
        employeeName: pick(d, 'Employee Name') ?? '',
        tier: byName(TIER_BY_NAME, pick(d, 'Tier')) ?? 'no_ot',
        channel: byName(CHANNEL_BY_NAME, pick(d, 'Channel')) ?? 'push',
        sentAt: (sent ?? new Date()).toISOString(),
        response: byName(RESPONSE_BY_NAME, response) ?? null,
        respondedAt: pick(d, 'Responded At'),
        providerMessageId: pick(d, 'Provider Message ID'),
        delivery: byName(DELIVERY_BY_NAME, delivery) ?? 'app',
      }
    })
    .filter((o): o is Offer => o !== null)
}

/** Offers already made for a shift, newest state, so the panel survives a reload. */
export function fetchOffers(shiftId: string): Promise<Offer[]> {
  return readOffers((sid) => sid === shiftId)
}

/** Every offer sent to one person (their phone screen shows the ones still waiting). */
export function fetchOffersFor(employeeId: string): Promise<Offer[]> {
  return readOffers((_s, eid) => eid === employeeId)
}

const MESSAGE_READ_FIELDS = Object.values(MESSAGE)
const MESSAGE_STATUS_BY_NAME: Record<string, MessageEntry['status']> = { sent: 'sent', delivered: 'sent', failed: 'failed', received: 'received', queued: 'sent' }

async function readMessages(keep: (employeeId: string) => boolean): Promise<MessageEntry[]> {
  const all = await fetchAllPages<{ formEntry: { id: string; data: FormEntryDataItem[] } }>(
    `query($f: String!, $u: String, $fl: [String!], $start: Int) { formEntries(formId: $f, unitId: $u, start: $start, count: 100) { totalSize rows { formEntry { id data(fields: $fl) { name value valueAsString } } } } }`,
    { f: FORM.message, u: DEMO_UNIT_ID, fl: MESSAGE_READ_FIELDS },
  )
  return all
    .map((r): MessageEntry | null => {
      const d = r.formEntry.data
      const employeeId = pick(d, 'Employee ID') ?? ''
      if (!keep(employeeId)) return null
      const direction = (pick(d, 'Direction') ?? '').toLowerCase() === 'in' ? 'in' : 'out'
      const logged = parseDate(pick(d, 'Logged At'))
      return {
        direction,
        phone: (direction === 'out' ? pick(d, 'To Number') : pick(d, 'From Number')) ?? '',
        employeeId,
        employeeName: pick(d, 'Employee Name') ?? '',
        template: 'reply',
        text: pick(d, 'Message Text') ?? '',
        providerMessageId: pick(d, 'Provider Message ID'),
        status: byName(MESSAGE_STATUS_BY_NAME, pick(d, 'Status')) ?? 'sent',
        at: (logged ?? new Date(0)).toISOString(),
      }
    })
    .filter((m): m is MessageEntry => m !== null)
    .sort((a, b) => a.at.localeCompare(b.at))
}

/** The text thread with one person, oldest first. */
export function fetchMessages(employeeId: string): Promise<MessageEntry[]> {
  return readMessages((id) => id === employeeId)
}

/** Every logged message, oldest first (for the delivery report). */
export function fetchAllMessages(): Promise<MessageEntry[]> {
  return readMessages(() => true)
}

/** Made-up 555 numbers for the simulation, used only for a person whose staff record has no mobile number, the same for every screen. */
export function simulatedPhones(employeeIds: string[]): Record<string, string> {
  return Object.fromEntries(employeeIds.map((id, i) => [id, `(406) 555-${String(200 + i).padStart(4, '0')}`]))
}

/** Each person's number for texting: the mobile number on their staff record, or a made-up 555 number until HR enters one. */
export function phonesFor(employees: Array<{ id: string; mobilePhone?: string | null }>): Record<string, string> {
  const fake = simulatedPhones(employees.map((e) => e.id))
  return Object.fromEntries(employees.map((e) => [e.id, e.mobilePhone?.trim() || fake[e.id]]))
}

/** Builds the dependencies for the live offer flow. */
export function liveDeps(args: {
  provider: OfferDeps['provider']
  community: string
  phoneOf: OfferDeps['phoneOf']
  nameOf: OfferDeps['nameOf']
  optedOut: Set<string>
}): OfferDeps {
  return {
    provider: args.provider,
    shifts: liveShiftStore(args.nameOf),
    community: args.community,
    phoneOf: args.phoneOf,
    nameOf: args.nameOf,
    optedOut: args.optedOut,
    saveOffer,
    patchOffer,
    logMessage,
    logChange,
    now: () => new Date(),
  }
}

