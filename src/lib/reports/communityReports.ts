// Community Reports: Census & Occupancy, Occupancy & Revenue, Rent Roll, Revenue by Charge, Length of Stay, Move-ins by Month,
// Huddle Action Items, Morning Huddle Log, Market Rate History, Room Change History.
//
// The reports a director and a business office reach for first: who is in which bed, what is being billed, how long people stay
// and how move-ins are trending. Each has a pure builder (tested in tests/reports.test.ts) and a definition that reads the live data.

import { fetchResidentBillings } from '../billing.ts'
import { buildActionItemReport, buildHuddleLogReport, fetchActionItems, fetchHuddleLogs } from '../huddle.ts'
import type { ResidentBilling } from '../billing.ts'
import { fetchResidentLists } from '../residentRecords.ts'
import { fetchRoomLog } from '../roomHistory.ts'
import { fetchRooms } from '../rooms.ts'
import type { Room } from '../rooms.ts'
import { buildRateHistoryReport, buildRoomChangesReport } from './roomHistoryReports.ts'
import { CLASSIFICATIONS, isoToPlatformDate, toIso } from '../roomRules.ts'
import { dateText } from './format.ts'
import { ageOn, average, daysBetween, MONTHS, parseDay, stayText } from './reportLogic.ts'
import { loadFacts, scope } from './residentReports.ts'
import type { ResidentFact } from './residentReports.ts'
import type { FilterOption, GroupDef, ReportResult, ReportRow } from './types.ts'

const dollars = (n: number): string => `$${Math.round(n * 100) / 100 === Math.round(n) ? Math.round(n).toLocaleString('en-US') : (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// ---------------------------------------------------------------- Census & Occupancy

/** Beds in use in a room: beds minus open beds when both are known, otherwise the people listed in it. */
export function occupiedBeds(r: Pick<Room, 'numberOfBeds' | 'openBeds' | 'residentNames'>): number {
  if (r.numberOfBeds !== null && r.openBeds !== null) return Math.max(0, r.numberOfBeds - r.openBeds)
  return r.residentNames.length
}

/** Rooms that count toward census and occupancy: every room except one that was taken out of the count. */
export const countedRooms = <R extends Pick<Room, 'countsInCensus'>>(rooms: R[]): R[] => rooms.filter((r) => r.countsInCensus !== false)

const ratesTotal = (rooms: Array<Pick<Room, 'marketRate'>>): number => Math.round(rooms.reduce((s, r) => s + (r.marketRate ?? 0), 0) * 100) / 100

export function buildCensusReport(allRooms: Room[], f: { show: string }, notInRooms: Array<{ name: string; room: string }>): ReportResult {
  const rooms = countedRooms(allRooms)
  const out = allRooms.filter((r) => r.countsInCensus === false)
  let beds = 0
  let occupied = 0
  let people = 0
  const rows: ReportRow[] = []
  for (const r of rooms) {
    const b = r.numberOfBeds ?? 0
    const occ = occupiedBeds(r)
    const open = r.numberOfBeds !== null ? Math.max(0, b - occ) : 0
    beds += b
    occupied += occ
    people += r.residentNames.length
    if (f.show === 'open' && open === 0) continue
    if (f.show === 'occupied' && occ === 0) continue
    rows.push({
      cells: [r.roomName, r.numberOfBeds, occ, open, r.residentNames.length ? r.residentNames.join(', ') : 'Vacant', open > 0 ? 'Open bed' : occ > 0 ? 'Full' : 'Vacant', r.marketRate ?? null],
      // The platform's "room available" flag is simply "has a free bed", so it adds nothing beyond the open-bed count.
      tone: open > 0 ? 'info' : undefined,
    })
  }
  const pct = beds > 0 ? (occupied / beds) * 100 : null
  const shownRooms = rooms.filter((r) => f.show === 'all' || rows.some((x) => x.cells[0] === r.roomName))
  const outBeds = out.reduce((s, r) => s + (r.numberOfBeds ?? 0), 0)
  const outWithPeople = out.filter((r) => r.residentNames.length > 0)
  const potential = ratesTotal(rooms)
  return {
    columns: [
      { key: 'room', label: 'Room' },
      { key: 'beds', label: 'Beds', align: 'right', format: 'number' },
      { key: 'occupied', label: 'Occupied', align: 'right', format: 'number' },
      { key: 'open', label: 'Open', align: 'right', format: 'number' },
      { key: 'residents', label: 'Residents' },
      { key: 'status', label: 'Status' },
      { key: 'rate', label: 'Market rate / month', align: 'right', format: 'money' },
    ],
    rows,
    totals: ['Total', shownRooms.reduce((s, r) => s + (r.numberOfBeds ?? 0), 0), rows.reduce((s, r) => s + Number(r.cells[2]), 0), rows.reduce((s, r) => s + Number(r.cells[3]), 0), null, null, ratesTotal(shownRooms)],
    summaries: [
      { label: 'Physical occupancy', value: pct === null ? '—' : `${Math.round(pct * 10) / 10}%`, sub: `${occupied} of ${beds} beds`, tone: pct === null ? undefined : pct >= 90 ? 'ok' : pct >= 80 ? 'warn' : 'high' },
      { label: 'Open beds', value: String(Math.max(0, beds - occupied)), tone: 'info' },
      { label: 'People in rooms', value: String(people) },
      { label: 'Rooms', value: String(rooms.length), sub: `${rooms.filter((r) => occupiedBeds(r) === 0).length} vacant` },
      { label: 'Potential monthly revenue', value: potential > 0 ? dollars(potential) : '—', sub: 'at market rate, counted rooms' },
      ...(out.length > 0 ? [{ label: 'Not counted', value: String(out.length), sub: `${outBeds} ${outBeds === 1 ? 'bed' : 'beds'} out of the count`, tone: 'info' as const }] : []),
    ],
    notes: [
      'Today’s bed listing from Setup: Rooms. Only rooms that count toward census and occupancy are included. Physical occupancy is beds in use divided by beds. Financial occupancy and vacancy loss are in the Occupancy & Revenue report.',
      ...(out.length > 0
        ? [`Not counted: ${out.map((r) => `${r.roomName} (${[r.outOfCountReason, r.outOfCountSince ? `since ${isoToPlatformDate(r.outOfCountSince)}` : '', r.outOfCountExpectedBack ? `expected back ${isoToPlatformDate(r.outOfCountExpectedBack)}` : ''].filter(Boolean).join(', ') || 'no reason recorded'})`).join('; ')}.`]
        : []),
      ...(outWithPeople.length > 0 ? [`Residents are listed in rooms that are not counted: ${outWithPeople.map((r) => r.roomName).join(', ')}. Check those rooms.`] : []),
      ...(notInRooms.length > 0 ? [`In a room but not an active resident: ${notInRooms.map((p) => `${p.name} (room ${p.room})`).join(', ')}. Check those records in BlueStep.`] : []),
    ],
  }
}

// ---------------------------------------------------------------- Occupancy & Revenue

/**
 * Occupancy and revenue for the rooms that count: beds in use, what the rooms could bill at their market rate, what is
 * billed (each resident's recurring charges), financial occupancy (billed divided by potential) and the revenue lost to
 * vacancy. Money figures use only rooms that have a market rate, so a room with no rate cannot skew the percentages.
 */
export function buildOccupancyRevenueReport(allRooms: Room[], billings: ResidentBilling[], f: { care: string }): ReportResult {
  const rooms = countedRooms(allRooms).filter((r) => !f.care || f.care === 'all' || r.classification === f.care)
  const billedByRoom = new Map<string, number>()
  for (const b of billings) billedByRoom.set(b.roomKey, (billedByRoom.get(b.roomKey) ?? 0) + b.activeRecurringCharges.reduce((s, c) => s + c.cost, 0))
  const round = (n: number) => Math.round(n * 100) / 100

  let beds = 0
  let occupied = 0
  let ratedBeds = 0
  let potential = 0
  let billedRated = 0
  let billedAll = 0
  let loss = 0
  let noRate = 0
  const rows: ReportRow[] = rooms.map((r) => {
    const b = r.numberOfBeds ?? 0
    const occ = occupiedBeds(r)
    const billed = round(billedByRoom.get(r.key) ?? 0)
    const rate = r.marketRate ?? null
    beds += b
    occupied += occ
    billedAll += billed
    let lost: number | null = null
    let fin: number | null = null
    if (rate !== null) {
      ratedBeds += b
      potential += rate
      billedRated += billed
      lost = round(Math.max(0, rate - billed))
      loss += lost
      fin = rate > 0 ? (billed / rate) * 100 : null
    } else {
      noRate++
    }
    return { cells: [r.roomName, r.classification, b, occ, rate, billed, fin, lost], tone: rate === null ? 'warn' : lost !== null && lost > 0 ? 'info' : undefined }
  })
  rows.sort((a, b) => String(a.cells[0]).localeCompare(String(b.cells[0]), undefined, { numeric: true }))
  const phys = beds > 0 ? (occupied / beds) * 100 : null
  const finOcc = potential > 0 ? (billedRated / potential) * 100 : null
  return {
    columns: [
      { key: 'room', label: 'Room' },
      { key: 'care', label: 'Care type' },
      { key: 'beds', label: 'Beds', align: 'right', format: 'number' },
      { key: 'occupied', label: 'Occupied', align: 'right', format: 'number' },
      { key: 'rate', label: 'Market rate / month', align: 'right', format: 'money' },
      { key: 'billed', label: 'Billed / month', align: 'right', format: 'money' },
      { key: 'fin', label: 'Financial occupancy', align: 'right', format: 'percent' },
      { key: 'loss', label: 'Vacancy loss', align: 'right', format: 'money' },
    ],
    rows,
    totals: ['Total', null, beds, occupied, round(potential), round(billedAll), finOcc, round(loss)],
    summaries: [
      { label: 'Counted beds', value: String(beds), sub: `${rooms.length} ${rooms.length === 1 ? 'room' : 'rooms'}` },
      { label: 'Physical occupancy', value: phys === null ? '—' : `${Math.round(phys * 10) / 10}%`, sub: `${occupied} of ${beds} beds`, tone: phys === null ? undefined : phys >= 90 ? 'ok' : phys >= 80 ? 'warn' : 'high' },
      { label: 'Potential monthly revenue', value: potential > 0 ? dollars(potential) : '—', sub: 'rooms at market rate' },
      { label: 'Billed (recurring)', value: dollars(billedRated), sub: 'in rooms that have a market rate' },
      { label: 'Financial occupancy', value: finOcc === null ? '—' : `${Math.round(finOcc * 10) / 10}%`, sub: 'billed ÷ potential', tone: finOcc === null ? undefined : finOcc >= 90 ? 'ok' : finOcc >= 80 ? 'warn' : 'high' },
      { label: 'Vacancy loss', value: dollars(loss), sub: 'a month, at market rate', tone: loss > 0 ? 'warn' : 'ok' },
      { label: 'Average market rate per bed', value: ratedBeds > 0 && potential > 0 ? dollars(potential / ratedBeds) : '—' },
      ...(noRate > 0 ? [{ label: 'No market rate set', value: String(noRate), sub: 'amber rows: left out of the money figures', tone: 'warn' as const }] : []),
    ],
    notes: [
      'Only rooms that count toward census and occupancy are included. Market rate is the monthly rate for the room, set on each room’s page under Residents › Rooms. Billed is each resident’s active recurring charges, not one-time or ancillary charges.',
      'Financial occupancy is billed revenue divided by what the rooms could bill at market rate, so a resident paying below market rate, or a shared room with an open bed, shows up as a gap. Vacancy loss is that gap, per room, never below zero.',
    ],
  }
}

// ---------------------------------------------------------------- Rent Roll

export function buildRentRollReport(billings: ResidentBilling[]): ReportResult {
  const rows: ReportRow[] = billings.map((b) => {
    const recurring = b.activeRecurringCharges.reduce((s, c) => s + c.cost, 0)
    const ancillary = b.ancillaryCharges.reduce((s, c) => s + c.cost, 0)
    return {
      cells: [b.roomName, b.residentName, b.activeRecurringCharges.map((c) => `${c.chargeName} ${dollars(c.cost)}`).join('; ') || 'No recurring charges', Math.round(recurring * 100) / 100, Math.round(ancillary * 100) / 100, Math.round(b.total * 100) / 100],
      href: `/residents/${b.residentTopId}`,
      tone: b.activeRecurringCharges.length === 0 ? 'warn' : undefined,
    }
  })
  rows.sort((a, b) => String(a.cells[0]).localeCompare(String(b.cells[0]), undefined, { numeric: true }))
  const sum = (i: number) => Math.round(rows.reduce((s, r) => s + Number(r.cells[i]), 0) * 100) / 100
  const recurring = sum(3)
  return {
    columns: [
      { key: 'room', label: 'Room' },
      { key: 'resident', label: 'Resident' },
      { key: 'charges', label: 'Recurring charges' },
      { key: 'recurring', label: 'Monthly recurring', align: 'right', format: 'money' },
      { key: 'ancillary', label: 'Ancillary', align: 'right', format: 'money' },
      { key: 'total', label: 'Total', align: 'right', format: 'money' },
    ],
    rows,
    totals: ['Total', null, null, recurring, sum(4), sum(5)],
    summaries: [
      { label: 'Monthly recurring', value: dollars(recurring) },
      { label: 'Ancillary charges', value: dollars(sum(4)) },
      { label: 'Total billed', value: dollars(sum(5)) },
      { label: 'Average per resident', value: rows.length ? dollars(sum(5) / rows.length) : '—' },
      { label: 'No recurring charges', value: String(rows.filter((r) => r.tone === 'warn').length), sub: 'amber rows: check billing setup', tone: rows.some((r) => r.tone === 'warn') ? 'warn' : 'ok' },
    ],
    notes: ['Each resident in a room with their active recurring charges and any ancillary charges. Click a name to open the resident and see the full charge breakdown.'],
  }
}

// ---------------------------------------------------------------- Revenue by Charge

export function buildRevenueReport(billings: ResidentBilling[]): ReportResult {
  const groups = new Map<string, { charge: string; kind: string; residents: Set<string>; total: number }>()
  for (const b of billings) {
    for (const c of b.activeRecurringCharges) {
      const g = groups.get(`r|${c.chargeName}`) ?? { charge: c.chargeName, kind: 'Recurring', residents: new Set<string>(), total: 0 }
      g.residents.add(b.residentTopId)
      g.total += c.cost
      groups.set(`r|${c.chargeName}`, g)
    }
    for (const c of b.ancillaryCharges) {
      const g = groups.get(`a|${c.chargeName}`) ?? { charge: c.chargeName, kind: 'Ancillary', residents: new Set<string>(), total: 0 }
      g.residents.add(b.residentTopId)
      g.total += c.cost
      groups.set(`a|${c.chargeName}`, g)
    }
  }
  const all = [...groups.values()].sort((a, b) => b.total - a.total)
  const grand = all.reduce((s, g) => s + g.total, 0)
  const rows: ReportRow[] = all.map((g) => ({ cells: [g.charge, g.kind, g.residents.size, Math.round(g.total * 100) / 100, g.residents.size ? Math.round((g.total / g.residents.size) * 100) / 100 : null, grand > 0 ? (g.total / grand) * 100 : null] }))
  return {
    columns: [
      { key: 'charge', label: 'Charge' },
      { key: 'kind', label: 'Type' },
      { key: 'residents', label: 'Residents', align: 'right', format: 'number' },
      { key: 'total', label: 'Total', align: 'right', format: 'money' },
      { key: 'average', label: 'Average per resident', align: 'right', format: 'money' },
      { key: 'share', label: 'Share of billing', align: 'right', format: 'percent' },
    ],
    rows,
    totals: ['Total', null, null, Math.round(grand * 100) / 100, null, grand > 0 ? 100 : null],
    summaries: [
      { label: 'Total billed', value: dollars(grand) },
      { label: 'Charge types', value: String(rows.length) },
      { label: 'Largest', value: all[0]?.charge ?? '—', sub: all[0] ? `${dollars(all[0].total)} (${Math.round((all[0].total / grand) * 100)}%)` : undefined },
    ],
    notes: ['Where the money comes from: every active recurring charge and ancillary charge, grouped by name. Useful for spotting care-level or service fees that make up most of the bill.'],
  }
}

// ---------------------------------------------------------------- Length of Stay

export function buildLengthOfStayReport(facts: ResidentFact[], now: Date): ReportResult {
  const rows: Array<ReportRow & { days: number }> = []
  let noAdmit = 0
  for (const f of scope(facts, 'active')) {
    const dates = (f.profile?.admissions ?? []).map((a) => parseDay(a.dateTime)).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())
    const first = dates[0]
    if (!first) {
      noAdmit++
      continue
    }
    const birth = parseDay(f.profile?.demographics?.birthDate)
    const days = daysBetween(first, now)
    rows.push({ cells: [f.row.name, f.row.room ?? 'No room yet', dateText(first), days, stayText(days), birth ? ageOn(birth, now) : null], href: f.row.billingId ? `/residents/${f.row.billingId}` : `/residents/profile/${encodeURIComponent(f.row.recordId)}`, days })
  }
  rows.sort((a, b) => b.days - a.days)
  const days = rows.map((r) => r.days)
  const buckets: Array<[string, (d: number) => boolean]> = [
    ['Under 3 months', (d) => d < 90],
    ['3 to 12 months', (d) => d >= 90 && d < 365],
    ['1 to 3 years', (d) => d >= 365 && d < 1095],
    ['3 years or more', (d) => d >= 1095],
  ]
  const median = days.length ? [...days].sort((a, b) => a - b)[Math.floor(days.length / 2)] : null
  return {
    columns: [
      { key: 'resident', label: 'Resident' },
      { key: 'room', label: 'Room' },
      { key: 'moved', label: 'Moved in' },
      { key: 'days', label: 'Days', align: 'right', format: 'number' },
      { key: 'stay', label: 'Time here' },
      { key: 'age', label: 'Age', align: 'right', format: 'number' },
    ],
    rows: rows.map(({ cells, href }) => ({ cells, href })),
    summaries: [
      { label: 'Average stay', value: days.length ? stayText(Math.round(average(days) ?? 0)) : '—' },
      { label: 'Median stay', value: median === null ? '—' : stayText(median) },
      { label: 'Longest', value: days.length ? stayText(Math.max(...days)) : '—' },
      ...buckets.map(([label, test]) => ({ label, value: String(days.filter(test).length), tone: 'info' as const })),
      ...(noAdmit > 0 ? [{ label: 'No admission on file', value: String(noAdmit), tone: 'warn' as const }] : []),
    ],
    notes: ['How long each active resident has lived here, from their first admission. Length of stay is the quickest read on resident satisfaction and care-level fit.'],
  }
}

// ---------------------------------------------------------------- Move-ins by Month

export function buildMoveInsReport(facts: ResidentFact[], year: string): ReportResult {
  const y = Number(year)
  const months = MONTHS.map(() => ({ admits: 0, re: 0 }))
  for (const f of facts) {
    for (const a of f.profile?.admissions ?? []) {
      const d = parseDay(a.dateTime)
      if (!d || d.getFullYear() !== y) continue
      if (a.admissionType === 'Admission') months[d.getMonth()].admits++
      else if (a.admissionType === 'Re-Admission') months[d.getMonth()].re++
    }
  }
  let run = 0
  const rows: ReportRow[] = months.map((m, i) => {
    run += m.admits + m.re
    return { cells: [`${MONTHS[i]} ${y}`, m.admits, m.re, m.admits + m.re, run] }
  })
  const total = rows.reduce((s, r) => s + Number(r.cells[3]), 0)
  const best = [...rows].sort((a, b) => Number(b.cells[3]) - Number(a.cells[3]))[0]
  return {
    columns: [
      { key: 'month', label: 'Month' },
      { key: 'admits', label: 'Move-ins', align: 'right', format: 'number' },
      { key: 'readmits', label: 'Re-admissions', align: 'right', format: 'number' },
      { key: 'total', label: 'Total', align: 'right', format: 'number' },
      { key: 'running', label: 'Year to date', align: 'right', format: 'number' },
    ],
    rows,
    totals: ['Total', rows.reduce((s, r) => s + Number(r.cells[1]), 0), rows.reduce((s, r) => s + Number(r.cells[2]), 0), total, null],
    summaries: [
      { label: `Move-ins in ${y}`, value: String(total) },
      { label: 'Busiest month', value: total > 0 && best ? String(best.cells[0]).replace(` ${y}`, '') : '—', sub: total > 0 && best ? `${best.cells[3]} move-ins` : undefined },
    ],
    notes: ['Move-ins and re-admissions by month, from the admission entries on every resident record. BlueStep records a discharge as a change of resident type without a date, so move-outs by month cannot be shown yet.'],
  }
}

// ---------------------------------------------------------------- definitions

function yearOptions(facts: ResidentFact[]): FilterOption[] {
  const years = new Set<number>([new Date().getFullYear()])
  for (const f of facts) for (const a of f.profile?.admissions ?? []) {
    const d = parseDay(a.dateTime)
    if (d) years.add(d.getFullYear())
  }
  return [...years].sort((a, b) => b - a).map((y) => ({ value: String(y), label: String(y) }))
}

export const COMMUNITY_REPORTS: GroupDef = {
  id: 'community',
  title: 'Community Reports',
  blurb: 'Census and occupancy, occupancy and revenue against market rate, the rent roll, length of stay and move-in trends.',
  reports: [
    {
      id: 'census',
      group: 'community',
      title: 'Census & Occupancy',
      blurb: 'Every room and bed that counts today: who is in it, what is open, market rate, and physical occupancy.',
      filters: [{ id: 'show', label: 'Show', kind: 'select', options: [{ value: 'all', label: 'All rooms' }, { value: 'open', label: 'Rooms with an open bed' }, { value: 'occupied', label: 'Occupied rooms' }], defaultValue: () => 'all' }],
      run: async (v) => {
        const [result, lists] = await Promise.all([fetchResidentBillings(), fetchResidentLists().catch(() => null)])
        return buildCensusReport(result.rooms, { show: v.show || 'all' }, lists?.roomOnly ?? [])
      },
    },
    {
      id: 'occupancy-revenue',
      group: 'community',
      title: 'Occupancy & Revenue',
      blurb: 'Beds in use, what the rooms could bill at market rate, what is billed, financial occupancy and vacancy loss.',
      filters: [{ id: 'care', label: 'Care type', kind: 'select', options: [{ value: 'all', label: 'All care types' }, ...CLASSIFICATIONS.map((c) => ({ value: c.name, label: c.name }))], defaultValue: () => 'all' }],
      run: async (v) => {
        const result = await fetchResidentBillings()
        return buildOccupancyRevenueReport(result.rooms, result.billings, { care: v.care || 'all' })
      },
    },
    { id: 'rent-roll', group: 'community', title: 'Rent Roll', blurb: 'Each resident’s monthly recurring and ancillary charges, with totals.', filters: [], run: async () => buildRentRollReport((await fetchResidentBillings()).billings) },
    { id: 'revenue', group: 'community', title: 'Revenue by Charge', blurb: 'What makes up the billing: every charge type, how many residents, and its share.', filters: [], run: async () => buildRevenueReport((await fetchResidentBillings()).billings) },
    { id: 'length-of-stay', group: 'community', title: 'Length of Stay', blurb: 'How long each active resident has lived here, with average and median stay.', filters: [], run: async () => buildLengthOfStayReport(await loadFacts(), new Date()) },
    {
      id: 'move-ins',
      group: 'community',
      title: 'Move-ins by Month',
      blurb: 'Move-ins and re-admissions for each month of a year, to see the trend.',
      filters: [{ id: 'year', label: 'Year', kind: 'select', loadOptions: async () => yearOptions(await loadFacts()), defaultValue: () => String(new Date().getFullYear()) }],
      run: async (v) => buildMoveInsReport(await loadFacts(), v.year || String(new Date().getFullYear())),
    },
    {
      id: 'huddle-actions',
      group: 'community',
      title: 'Huddle Action Items',
      blurb: 'Every action item raised in the morning huddle: who owns it, when it is due, and whether it is done.',
      filters: [
        {
          id: 'status',
          label: 'Show',
          kind: 'select',
          options: [
            { value: 'open', label: 'Open items' },
            { value: 'overdue', label: 'Overdue only' },
            { value: 'done', label: 'Done' },
            { value: 'all', label: 'All items' },
          ],
          defaultValue: () => 'open',
        },
        {
          id: 'owner',
          label: 'Owner',
          kind: 'select',
          loadOptions: async () => [{ value: 'all', label: 'Everyone' }, ...[...new Set((await fetchActionItems()).map((a) => a.owner).filter(Boolean))].sort().map((o) => ({ value: o, label: o }))],
          defaultValue: () => 'all',
        },
      ],
      run: async (v) => buildActionItemReport(await fetchActionItems(), toIso(new Date()), { status: v.status || 'open', owner: v.owner || 'all' }),
    },
    {
      id: 'huddle-log',
      group: 'community',
      title: 'Morning Huddle Log',
      blurb: 'The huddles held, who led and attended each, how many action items it raised, and its notes.',
      filters: [
        { id: 'from', label: 'From', kind: 'date', defaultValue: () => { const d = new Date(); d.setDate(d.getDate() - 30); return toIso(d) } },
        { id: 'to', label: 'To', kind: 'date', defaultValue: () => toIso(new Date()) },
      ],
      run: async (v) => {
        const [logs, items] = await Promise.all([fetchHuddleLogs(), fetchActionItems()])
        return buildHuddleLogReport(logs, items, { from: v.from || '', to: v.to || '' })
      },
    },
    {
      id: 'room-rate-history',
      group: 'community',
      title: 'Market Rate History',
      blurb: 'What each room’s market rate was and for which dates: from, to, and how long it lasted.',
      filters: [
        { id: 'room', label: 'Room', kind: 'select', loadOptions: roomOptions, defaultValue: () => 'all' },
        { id: 'from', label: 'From', kind: 'date', placeholder: 'Any date' },
        { id: 'to', label: 'To', kind: 'date', placeholder: 'Any date' },
      ],
      run: async (v) => {
        const [log, rooms] = await Promise.all([fetchRoomLog(), fetchRooms()])
        return buildRateHistoryReport(log, rooms, { room: v.room || 'all', from: v.from || '', to: v.to || '' }, toIso(new Date()))
      },
    },
    {
      id: 'room-changes',
      group: 'community',
      title: 'Room Change History',
      blurb: 'Every change made to a room: new rooms, market rate, beds, and time out of the census count, with who and when.',
      filters: [
        { id: 'room', label: 'Room', kind: 'select', loadOptions: roomOptions, defaultValue: () => 'all' },
        {
          id: 'type',
          label: 'Change',
          kind: 'select',
          options: [
            { value: 'all', label: 'All changes' },
            { value: 'added', label: 'Room added' },
            { value: 'rate', label: 'Market rate changed' },
            { value: 'beds', label: 'Beds changed' },
            { value: 'out', label: 'Taken out of count' },
            { value: 'back', label: 'Put back in count' },
          ],
          defaultValue: () => 'all',
        },
        { id: 'from', label: 'Effective from', kind: 'date', placeholder: 'Any date' },
        { id: 'to', label: 'Effective to', kind: 'date', placeholder: 'Any date' },
      ],
      run: async (v) => buildRoomChangesReport(await fetchRoomLog(), { room: v.room || 'all', type: v.type || 'all', from: v.from || '', to: v.to || '' }),
    },
  ],
}

/** Every room, for a room filter. */
async function roomOptions(): Promise<FilterOption[]> {
  const rooms = await fetchRooms()
  return [{ value: 'all', label: 'All rooms' }, ...rooms.sort((a, b) => a.roomName.localeCompare(b.roomName, undefined, { numeric: true })).map((r) => ({ value: r.id, label: r.roomName }))]
}
