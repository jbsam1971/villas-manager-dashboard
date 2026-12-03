// Reading the community's providers, split into active and former, and changing a provider's status.
//
// A provider is a platform record of type Provider. Its Provider Information entry has a Status (yes = active). A provider
// whose Status is "no" is a former provider; one with no Status set counts as active.

import { plainName } from './addResident.ts'
import { STATUS_FIELD } from './addProvider.ts'
import { fetchAllPages } from './formRows.ts'
import { gql } from './gql.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { flag, text } from './staff.ts'
import { updateRow } from './scheduleWrite.ts'
import type { FormEntryDataItem } from './formData.ts'

const PROVIDER_FORM = '1000001__FID_provInfo'
const CONTACT_FORM = '1000001__FID_contactInfo'
const NAME_FORM = '1000001__FID_name'
const PROVIDER_TYPE_ID = '1000003___131965'
const G = '1000101__GID_'

const INFO_FIELDS = [STATUS_FIELD, `${G}240942`, '1000101___2421642', '1000101___2421667']
const CONTACT_FIELDS = [`${G}185191`, `${G}185196`, `${G}185189`, `${G}185197`, `${G}185192`, `${G}185193`, `${G}185194`, `${G}185195`, `${G}185187`]
const NAME_FIELDS = ['1000101___185146']

export interface ProviderRow {
  /** The record's own id. */
  id: string
  /** The record's base entry id (what the forms are joined by, and what the pages use in their address). */
  recordId: string
  /** "First Last" */
  name: string
  recordName: string
  type: string | null
  organization: string | null
  workPhone: string | null
  cellPhone: string | null
  fax: string | null
  email: string | null
  address: string | null
  npi: string | null
  dea: string | null
  active: boolean
  /** The Provider Information entry (id and version), when the provider has one. */
  infoEntry: { id: string; version: number } | null
}

interface ListedRecord {
  id: string
  displayName: string
  baseEntry: { topId: string } | null
}

const LIST_QUERY = `
  query($t: String!, $u: String, $start: Int) {
    listRecordsOfType(recordTypeId: $t, unitId: $u, includeSubUnits: true, start: $start, count: 100) {
      hasMore
      items { id displayName ... on Record { baseEntry { topId } } }
    }
  }
`

async function listProviders(): Promise<ListedRecord[]> {
  const all: ListedRecord[] = []
  for (let start = 0; start < 5000; start += 100) {
    const page = await gql<{ listRecordsOfType: { hasMore: boolean; items: ListedRecord[] } }>(LIST_QUERY, { t: PROVIDER_TYPE_ID, u: DEMO_UNIT_ID, start })
    all.push(...page.listRecordsOfType.items)
    if (!page.listRecordsOfType.hasMore) break
  }
  return all
}

interface EntryRow {
  formEntry: { id: string; rowVersion: number; record: { baseEntry: { topId: string } } | null; data: FormEntryDataItem[] }
}

const ENTRY_QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { id rowVersion record { baseEntry { topId } } data(fields: $fields) { name value valueAsString } } }
    }
  }
`

async function entriesByRecord(formId: string, fields: string[]): Promise<Map<string, { id: string; version: number; data: FormEntryDataItem[] }>> {
  const rows = await fetchAllPages<EntryRow>(ENTRY_QUERY, { formId, unitId: DEMO_UNIT_ID, fields })
  const out = new Map<string, { id: string; version: number; data: FormEntryDataItem[] }>()
  for (const r of rows) {
    const key = r.formEntry.record?.baseEntry.topId
    if (key && !out.has(key)) out.set(key, { id: r.formEntry.id, version: r.formEntry.rowVersion, data: r.formEntry.data })
  }
  return out
}

export interface ProviderLists {
  active: ProviderRow[]
  former: ProviderRow[]
}

const addressOf = (d: FormEntryDataItem[]): string | null => {
  const street = text(d, 'Work Address')
  const cityLine = [text(d, 'Work City'), [text(d, 'Work State'), text(d, 'Work Zip')].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  return [street, cityLine].filter(Boolean).join(' · ') || null
}

/** Active and former providers, each sorted by name. */
export async function fetchProviderLists(): Promise<ProviderLists> {
  const [records, info, contact, names] = await Promise.all([
    listProviders(),
    entriesByRecord(PROVIDER_FORM, INFO_FIELDS),
    entriesByRecord(CONTACT_FORM, CONTACT_FIELDS).catch(() => new Map()),
    entriesByRecord(NAME_FORM, NAME_FIELDS).catch(() => new Map()),
  ])
  const rows = records.map((r): ProviderRow => {
    const recordId = r.baseEntry?.topId ?? r.id
    const i = info.get(recordId)
    const c = contact.get(recordId)?.data ?? []
    return {
      id: r.id,
      recordId,
      name: plainName(r.displayName),
      recordName: r.displayName,
      type: i ? text(i.data, 'Provider Type') : null,
      organization: text(c, 'Company'),
      workPhone: text(c, 'Work Phone') ?? text(c, 'Home Phone'),
      cellPhone: text(c, 'Cell Phone'),
      fax: text(c, 'Work Fax'),
      email: text(names.get(recordId)?.data ?? [], 'Email Address', 'Email'),
      address: addressOf(c),
      npi: i ? text(i.data, 'NPI Number') : null,
      dea: i ? text(i.data, 'DEA Number') : null,
      active: !i || flag(i.data, 'Status') !== false,
      infoEntry: i ? { id: i.id, version: i.version } : null,
    }
  })
  const byName = (a: ProviderRow, b: ProviderRow) => a.recordName.localeCompare(b.recordName)
  return { active: rows.filter((r) => r.active).sort(byName), former: rows.filter((r) => !r.active).sort(byName) }
}

const CREATE_INFO = `mutation($r: String!, $v: JSON) { createFormRow(formId: "${PROVIDER_FORM}", recordId: $r, fieldValues: $v) { id } }`

/** Marks a provider active again, or former. Needs the Provider Information entry; one is created when the provider has none. */
export async function setProviderActive(p: Pick<ProviderRow, 'id' | 'infoEntry'>, active: boolean): Promise<void> {
  if (p.infoEntry) await updateRow(p.infoEntry.id, { [STATUS_FIELD]: active }, p.infoEntry.version)
  else await gql(CREATE_INFO, { r: p.id, v: { [STATUS_FIELD]: active } })
}
