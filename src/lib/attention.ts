// "Needs attention today" cards and the overnight summary on the Executive Dashboard, built from data the dashboard already
// loads (no new platform data):
// - Medications: today's doses overdue right now (lib/medPassByShift.ts, same 60-minute rule as "on time").
// - Falls: falls since yesterday morning (Incident Reports).
// - Incidents: critical incidents not yet reported to the state (Settings deadline), else reports open over 72 hours.
// - Clinical: residents with an active BlueStep warning (Residents to watch).
// - Care plans: current residents whose service plan or nursing assessment is overdue or missing (Survey readiness).
// - Staffing: shift slots still open today (Staffing Calendar).
// Cards with something to do come first, the most urgent first; a card with nothing to do says so.
// The overnight summary covers 6 PM yesterday until now. Pure; tested in tests/attention.test.ts.

import type { Incident } from './incidents.ts'
import { incidentsHref, isFall, typeText } from './incidents.ts'
import type { Transfer } from './transfers.ts'
import type { ResidentReadiness } from './survey.ts'
import type { StaffingTodayShift } from './scheduling/today.ts'

export type Tone = 'high' | 'med' | 'info' | 'ok'

export interface AttentionCard {
  area: string
  count: string
  label: string
  sub: string
  cta: string
  href: string
  tone: Tone
}

export interface AttentionInput {
  today: string
  yesterday: string
  now: Date
  /** null while loading. */
  overdueMeds: { count: number; oldestMinutes: number } | null
  incidents: Incident[] | null
  stateDue: Incident[]
  openTooLong: Incident[]
  watch: Array<{ name: string; signals: string[] }> | null
  residents: ResidentReadiness[] | null
  shifts: StaffingTodayShift[] | null
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const who = (i: Incident) => i.resident?.name ?? 'Resident not found'
const clock = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const waitText = (min: number) => (min < 90 ? `${min} min` : `${Math.round(min / 60)} hours`)
const loading = (c: Omit<AttentionCard, 'count' | 'sub' | 'tone'>): AttentionCard => ({ ...c, count: '…', sub: 'Loading…', tone: 'info' })

/** Open slots per shift today (needed minus scheduled, never below zero). */
export const openSlots = (shifts: StaffingTodayShift[]) => shifts.map((s) => ({ shift: s, open: Math.max(0, s.required - s.scheduled) })).filter((x) => x.open > 0)

export function buildAttentionCards(x: AttentionInput): AttentionCard[] {
  const cards: AttentionCard[] = []

  // Medications
  const meds = { area: 'Medications', label: 'Overdue doses', cta: 'Open eMAR', href: '/mar' }
  if (!x.overdueMeds) cards.push(loading(meds))
  else
    cards.push({
      ...meds,
      count: String(x.overdueMeds.count),
      sub: x.overdueMeds.count === 0 ? 'Every dose due so far is charted' : `Oldest is ${waitText(x.overdueMeds.oldestMinutes)} past its time`,
      tone: x.overdueMeds.count === 0 ? 'ok' : 'high',
    })

  // Falls
  const fallsCard = { area: 'Falls', label: 'Falls since yesterday', cta: 'Review falls', href: incidentsHref('falls', x.yesterday, x.today) }
  if (!x.incidents) cards.push(loading(fallsCard))
  else {
    const falls = x.incidents.filter((i) => isFall(i) && i.at && i.at >= new Date(`${x.yesterday}T00:00:00`))
    cards.push({
      ...fallsCard,
      count: String(falls.length),
      sub: falls.length === 0 ? 'No falls reported' : falls.slice(0, 2).map((f) => `${who(f)}${f.resident?.room ? `, ${f.resident.room}` : ''}`).join(' · ') + (falls.length > 2 ? ` and ${falls.length - 2} more` : ''),
      tone: falls.length === 0 ? 'ok' : 'high',
    })
  }

  // Incidents: state reports first, else reports open over 72 hours
  if (!x.incidents) cards.push(loading({ area: 'Incidents', label: 'Incident reports', cta: 'Open incidents', href: incidentsHref('all') }))
  else if (x.stateDue.length > 0)
    cards.push({
      area: 'Incidents',
      count: String(x.stateDue.length),
      label: x.stateDue.length === 1 ? 'State report not filed' : 'State reports not filed',
      sub: x.stateDue.slice(0, 2).map(who).join(' · '),
      cta: 'File reports',
      href: incidentsHref('state'),
      tone: 'high',
    })
  else
    cards.push({
      area: 'Incidents',
      count: String(x.openTooLong.length),
      label: 'Reports open over 72 hours',
      sub: x.openTooLong.length === 0 ? 'No state reports due; nothing open too long' : `Waiting for signatures · no state reports due`,
      cta: 'Close out reports',
      href: incidentsHref('open'),
      tone: x.openTooLong.length === 0 ? 'ok' : 'med',
    })

  // Clinical
  const clinical = { area: 'Clinical', label: 'Residents to watch', cta: 'Review', href: '#residents-to-watch' }
  if (!x.watch) cards.push(loading(clinical))
  else {
    const first = x.watch[0]
    cards.push({
      ...clinical,
      count: String(x.watch.length),
      sub: !first ? 'No resident has an active warning' : `${first.name}${first.signals[0] ? `: ${first.signals[0]}` : ''}`,
      tone: x.watch.length === 0 ? 'ok' : 'med',
    })
  }

  // Care plans
  const plans = { area: 'Care plans', label: 'Plans or assessments overdue', cta: 'See who', href: '/survey' }
  if (!x.residents) cards.push(loading(plans))
  else {
    const late = x.residents.filter((r) => [r.plan, r.assessment].some((v) => v.status === 'overdue' || v.status === 'none'))
    const missing = x.residents.filter((r) => r.plan.status === 'none' || r.assessment.status === 'none').length
    cards.push({
      ...plans,
      count: String(late.length),
      sub: late.length === 0 ? 'Every current resident is up to date' : missing > 0 ? `${plural(missing, 'resident')} with none on file` : 'Past their next review date',
      tone: late.length === 0 ? 'ok' : 'med',
    })
  }

  // Staffing
  const staffing = { area: 'Staffing', label: 'Open shifts today', cta: 'Fill shifts', href: '/schedule' }
  if (!x.shifts) cards.push(loading(staffing))
  else {
    const open = openSlots(x.shifts)
    const total = open.reduce((t, o) => t + o.open, 0)
    cards.push({
      ...staffing,
      count: String(total),
      sub: total === 0 ? 'Every shift is covered' : open.map((o) => `${o.shift.shift} ${o.shift.time} (${o.open})`).join(' · '),
      tone: total === 0 ? 'ok' : 'info',
    })
  }

  const rank: Record<Tone, number> = { high: 0, med: 1, info: 2, ok: 3 }
  return cards.map((c, i) => ({ c, i })).sort((a, b) => rank[a.c.tone] - rank[b.c.tone] || a.i - b.i).map(({ c }) => c)
}

export interface Overnight {
  headline: string
  bullets: string[]
  /** Incident reports and transfers since 6 PM yesterday. */
  sourceCount: number
  href: string
}

export interface OvernightInput {
  today: string
  yesterday: string
  incidents: Incident[]
  transfers: Transfer[]
  /** Yesterday's night shift (10 PM – 6 AM) from the MAR; null while unknown. */
  nightPass: { doses: number; onTimePercent: number } | null
  shifts: StaffingTodayShift[] | null
  callOffsToday: number | null
}

export function buildOvernight(x: OvernightInput): Overnight {
  const since = new Date(`${x.yesterday}T18:00:00`)
  const events = x.incidents.filter((i) => i.at && i.at >= since).sort((a, b) => a.at!.getTime() - b.at!.getTime())
  const falls = events.filter(isFall)
  const others = events.filter((i) => !isFall(i))
  const sent = x.transfers.filter((t) => t.move.at && t.move.at >= since)
  const open = x.shifts ? openSlots(x.shifts).reduce((t, o) => t + o.open, 0) : null

  const head: string[] = []
  head.push(falls.length === 0 && others.length === 0 ? 'No falls or incidents.' : [falls.length > 0 ? plural(falls.length, 'fall') : '', others.length > 0 ? plural(others.length, 'other incident') : ''].filter(Boolean).join(' and ').replace(/^./, (c) => c.toUpperCase()) + '.')
  if (sent.length > 0) head.push(`${plural(sent.length, 'resident')} sent to the hospital.`)
  if (x.nightPass && x.nightPass.doses > 0) head.push(`Night med pass ${x.nightPass.onTimePercent}% on time.`)
  if (open !== null) head.push(open === 0 ? 'Every shift today is covered.' : `${plural(open, 'shift slot')} still open today.`)

  const bullets: string[] = []
  for (const i of events) bullets.push(`${who(i)}${i.resident?.room ? ` (${i.resident.room})` : ''}: ${isFall(i) ? 'fall' : typeText(i).toLowerCase()} at ${clock(i.at!)}.`)
  for (const t of sent) bullets.push(`${t.resident?.name ?? 'Resident not found'} was sent to the hospital at ${clock(t.move.at!)}${t.move.reason ? ` (${t.move.reason})` : ''}.`)
  if (x.nightPass) bullets.push(x.nightPass.doses === 0 ? 'No night doses were scheduled.' : `Night pass: ${x.nightPass.doses} doses, ${x.nightPass.onTimePercent}% given on time.`)
  if (x.callOffsToday !== null && x.callOffsToday > 0) bullets.push(`${plural(x.callOffsToday, 'call-off')} for today.`)
  if (bullets.length === 0) bullets.push('Nothing was recorded since 6 PM yesterday.')

  return { headline: head.join(' '), bullets, sourceCount: events.length + sent.length, href: incidentsHref('all', x.yesterday, x.today) }
}
