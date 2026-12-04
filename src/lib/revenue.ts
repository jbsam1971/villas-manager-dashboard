// Room revenue: what the community could collect at market rate with every room full, against what it is actually charging.
//
// Pure (no platform, no screen); tested in tests/revenue.test.ts. Rates are dollars per room per month.
//
//   Potential        every room that counts, full, at its market rate
//   Vacancy gap      market rate of the counted rooms that are empty
//   Discount gap     market rate minus the rate actually charged, on rooms that are occupied
//   Expected         what the occupied rooms are charged (what the community is collecting)
//
// Potential = Expected + Vacancy gap + Discount gap, whenever every occupied room has both a market and a charged rate.

import { rateInEffect } from './roomRates.ts'
import type { RateSet } from './roomRates.ts'

export interface MoneyRoom {
  id: string
  name: string
  /** Counts toward census and occupancy. */
  counts: boolean
  occupied: boolean
  /** Market rate per month, or null when none is set. */
  market: number | null
  /** The day a room that is out of the count is expected back ("2027-01-15"), or ''. */
  expectedBack: string
  /** Why a room is out of the count ("Renovation or repair"), when known. */
  reason?: string
}

/** A room that is out of the count: its market rate is not part of "could collect". */
export interface OfflineRoom {
  id: string
  name: string
  market: number | null
  reason: string
  expectedBack: string
}

export interface RoomLine {
  id: string
  name: string
  occupied: boolean
  market: number | null
  charged: number | null
  /** Market minus charged, when the room is occupied and has both; otherwise null. */
  discount: number | null
}

export interface Snapshot {
  countedRooms: number
  occupiedRooms: number
  vacantRooms: number
  potential: number
  expected: number
  vacancyGap: number
  discountGap: number
  /** Expected as a share of potential (0 to 1); 0 when there is no potential. */
  collectedShare: number
  /** Occupied rooms with no charged rate on file: they add nothing to "expected" until one is entered. */
  occupiedWithoutCharge: number
  /** Counted rooms with no market rate: they add nothing to "potential" until one is set. */
  countedWithoutMarket: number
  lines: RoomLine[]
  /** Rooms out of the count, with the market rate they would add if they were back. */
  offline: OfflineRoom[]
  offlineMarket: number
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0)

export function revenueSnapshot(rooms: MoneyRoom[], ratesByRoom: Map<string, RateSet[]>, day: string): Snapshot {
  const counted = rooms.filter((r) => r.counts)
  const offline: OfflineRoom[] = rooms.filter((r) => !r.counts).map((r) => ({ id: r.id, name: r.name, market: r.market, reason: r.reason ?? '', expectedBack: r.expectedBack }))
  const lines: RoomLine[] = counted.map((r) => {
    const charged = rateInEffect(ratesByRoom.get(r.id) ?? [], day)?.rate ?? null
    return { id: r.id, name: r.name, occupied: r.occupied, market: r.market, charged, discount: r.occupied && r.market !== null && charged !== null ? r.market - charged : null }
  })
  const occupied = lines.filter((l) => l.occupied)
  const vacant = lines.filter((l) => !l.occupied)
  const potential = sum(lines.map((l) => l.market ?? 0))
  const expected = sum(occupied.map((l) => l.charged ?? 0))
  const vacancyGap = sum(vacant.map((l) => l.market ?? 0))
  const discountGap = sum(occupied.map((l) => l.discount ?? 0))
  return {
    countedRooms: counted.length,
    occupiedRooms: occupied.length,
    vacantRooms: vacant.length,
    potential,
    expected,
    vacancyGap,
    discountGap,
    collectedShare: potential > 0 ? expected / potential : 0,
    occupiedWithoutCharge: occupied.filter((l) => l.charged === null).length,
    countedWithoutMarket: counted.filter((r) => r.market === null).length,
    lines,
    offline,
    offlineMarket: sum(offline.map((o) => o.market ?? 0)),
  }
}

export interface ForecastMonth {
  /** First day of the month, or today for the current month ("2026-12-04"). */
  day: string
  label: string
  countedRooms: number
  occupiedRooms: number
  potential: number
  expected: number
  gap: number
}

const pad = (n: number): string => String(n).padStart(2, '0')

/**
 * The next `months` months (this one included), holding today's occupancy and looking only at what is already known:
 * planned changes to the rate charged, and rooms out of the count that are due back by then (which add to potential, not to
 * expected, because they are empty). A month is read on its first day (today, for the current month).
 */
export function forecast(rooms: MoneyRoom[], ratesByRoom: Map<string, RateSet[]>, today: string, months = 6): ForecastMonth[] {
  const [y, m] = today.split('-').map(Number)
  const out: ForecastMonth[] = []
  for (let i = 0; i < months; i++) {
    const first = new Date(y, m - 1 + i, 1)
    const day = i === 0 ? today : `${first.getFullYear()}-${pad(first.getMonth() + 1)}-01`
    const counted = rooms.filter((r) => r.counts || (r.expectedBack !== '' && r.expectedBack <= day))
    const occupied = counted.filter((r) => r.occupied && r.counts)
    const potential = sum(counted.map((r) => r.market ?? 0))
    const expected = sum(occupied.map((r) => rateInEffect(ratesByRoom.get(r.id) ?? [], day)?.rate ?? 0))
    out.push({
      day,
      label: first.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
      countedRooms: counted.length,
      occupiedRooms: occupied.length,
      potential,
      expected,
      gap: potential - expected,
    })
  }
  return out
}

/** "$12,500" (whole dollars, for the big numbers). */
export const wholeMoney = (n: number): string => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`

/** "83%" */
export const percent = (share: number): string => `${Math.round(share * 100)}%`
