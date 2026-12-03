// Community Reports: Census & Occupancy, Rent Roll, Revenue by Charge, Length of Stay, Move-ins by Month.
//
// The reports a director and a business office reach for first: who is in which bed, what is being billed, how long people stay
// and how move-ins are trending. Each has a pure builder (tested in tests/reports.test.ts) and a definition that reads the live data.

import { fetchResidentBillings } from '../billing.ts'
import type { ResidentBilling } from '../billing.ts'
import { fetchResidentLists } from '../residentRecords.ts'
import type { Room } from '../rooms.ts'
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

export function buildCensusReport(rooms: Room[], f: { show: string }, notInRooms: Array<{ name: string; room: string }>): ReportResult {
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
      cells: [r.roomName, r.numberOfBeds, occ, open, r.residentNames.length ? r.residentNames.join(', ') : 'Vacant', open > 0 ? 'Open bed' : occ > 0 ? 'Full' : 'Vacant'],
      // The platform's "room available" flag is simply "has a free bed", so it adds nothing beyond the open-bed count.
      tone: open > 0 ? 'info' : undefined,
    })
  }
  const pct = beds > 0 ? (occupied / beds) * 100 : null
  return {
    columns: [
      { key: 'room', label: 'Room' },
      { key: 'beds', label: 'Beds', align: 'right', format: 'number' },
      { key: 'occupied', label: 'Occupied', align: 'right', format: 'number' },
      { key: 'open', label: 'Open', align: 'right', format: 'number' },
      { key: 'residents', label: 'Residents' },
      { key: 'status', label: 'Status' },
    ],
    rows,
    totals: ['Total', rooms.filter((r) => f.show === 'all' || rows.some((x) => x.cells[0] === r.roomName)).reduce((s, r) => s + (r.numberOfBeds ?? 0), 0), rows.reduce((s, r) => s + Number(r.cells[2]), 0), rows.reduce((s, r) => s + Number(r.cells[3]), 0), null, null],
    summaries: [
      { label: 'Physical occupancy', value: pct === null ? '—' : `${Math.round(pct * 10) / 10}%`, sub: `${occupied} of ${beds} beds`, tone: pct === null ? undefined : pct >= 90 ? 'ok' : pct >= 80 ? 'warn' : 'high' },
      { label: 'Open beds', value: String(Math.max(0, beds - occupied)), tone: 'info' },
      { label: 'People in rooms', value: String(people) },
      { label: 'Rooms', value: String(rooms.length), sub: `${rooms.filter((r) => occupiedBeds(r) === 0).length} vacant` },
    ],
    notes: [
      'Today’s bed listing from Setup: Rooms. Physical occupancy is beds in use divided by beds. Financial occupancy (billed revenue against what the beds could bill) needs rates the community has not set up, so it is not shown.',
      ...(notInRooms.length > 0 ? [`In a room but not an active resident: ${notInRooms.map((p) => `${p.name} (room ${p.room})`).join(', ')}. Check those records in BlueStep.`] : []),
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
  blurb: 'Census and occupancy, the rent roll, revenue, length of stay and move-in trends.',
  reports: [
    {
      id: 'census',
      group: 'community',
      title: 'Census & Occupancy',
      blurb: 'Every room and bed today: who is in it, what is open, and physical occupancy.',
      filters: [{ id: 'show', label: 'Show', kind: 'select', options: [{ value: 'all', label: 'All rooms' }, { value: 'open', label: 'Rooms with an open bed' }, { value: 'occupied', label: 'Occupied rooms' }], defaultValue: () => 'all' }],
      run: async (v) => {
        const [result, lists] = await Promise.all([fetchResidentBillings(), fetchResidentLists().catch(() => null)])
        return buildCensusReport(result.rooms, { show: v.show || 'all' }, lists?.roomOnly ?? [])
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
  ],
}
