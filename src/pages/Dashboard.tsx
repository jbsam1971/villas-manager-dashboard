import { useEffect, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import {
  getUnitsBreakdown,
  getLeasingSummary,
  getMedPassByShift,
  getStaffingToday,
} from '../lib/placeholders/morningHuddle.ts'
import type { Tone } from '../lib/placeholders/morningHuddle.ts'
import { countItems, fetchActionItems, fetchHuddleLogs } from '../lib/huddle.ts'
import type { ItemCounts } from '../lib/huddle.ts'
import { TODAY_BUTTON, todayHuddle } from '../lib/huddleActions.ts'
import type { TodayHuddle } from '../lib/huddleActions.ts'
import { fetchRooms } from '../lib/rooms.ts'
import { fetchResidentsToWatch } from '../lib/residentWarnings.ts'
import type { ResidentToWatch } from '../lib/residentWarnings.ts'
import { GqlError } from '../lib/gql.ts'
import { fetchScheduleData } from '../lib/scheduleData.ts'
import { fetchMedPassByShiftYesterday } from '../lib/medPassByShift.ts'
import type { MedPassByShiftResult } from '../lib/medPassByShift.ts'
import { buildStaffingToday } from '../lib/scheduling/today.ts'
import { laborSnapshot } from '../lib/timekeeping/actuals.ts'
import type { LaborSnapshot } from '../lib/timekeeping/actuals.ts'
import { computePeriod, fetchTimekeepingData, nowMinutes } from '../lib/timekeeping/data.ts'
import { onTheClock } from '../lib/timekeeping/punchrules.ts'
import type { StaffingToday } from '../lib/scheduling/today.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { RevenuePanel } from '../components/RevenuePanel.tsx'
import { fetchIncidents } from '../lib/incidentData.ts'
import { daysOpen, fallsHeatmap, incidentsHref, inRange, isFall, newestFirst, openTooLong, stateReportsDue, statusOf, typeText, whenText } from '../lib/incidents.ts'
import type { Incident } from '../lib/incidents.ts'
import { EMPTY_SETTINGS, fetchCommunitySettings, stateHours } from '../lib/communitySettings.ts'
import type { CommunitySettings } from '../lib/communitySettings.ts'
import { presetRange } from '../lib/entries/entryLogic.ts'
import { fetchTransfers } from '../lib/transferData.ts'
import { daysOut, stillOut, transferCounts, transfersHref, transfersInRange } from '../lib/transfers.ts'
import type { Transfer } from '../lib/transfers.ts'
import { fetchSurveyData } from '../lib/surveyData.ts'
import { readinessLines } from '../lib/survey.ts'
import { buildKpiTiles, censusFlips, isoOf, meetsGoal, occupancyWeeks } from '../lib/kpis.ts'
import type { CensusFlip, LaborPeriod } from '../lib/kpis.ts'
import { fetchMovesAndAdmissions } from '../lib/transferData.ts'
import { fetchMedPassDaily, fetchOverdueToday } from '../lib/medPassByShift.ts'
import { buildAttentionCards, buildOvernight } from '../lib/attention.ts'
import type { SurveyData } from '../lib/surveyData.ts'
import type { ReadinessLine } from '../lib/survey.ts'
import './Dashboard.css'

// Most of this page is still the sample-data port of the reviewed Design
// artifact mockup (Direction A · deepBLU) — every number from
// src/lib/placeholders/morningHuddle.ts not listed below is still rendered
// synchronously and is clearly labeled sample data. Wired to real BlueStep
// data so far (see the `useEffect`s below): the resident count in the
// header, "Residents to watch" (lib/residentWarnings.ts), the revenue
// panel, "Staffing today" (lib/scheduleData.ts), the labor numbers
// (lib/timekeeping), and "Med pass by shift" (lib/medPassByShift.ts, read
// from yesterday's real MAR rows — see that file for the shift-bucketing
// judgment calls it documents). Everything else (KPIs, occupancy trend,
// units breakdown, falls heat map, survey readiness, incidents, hospital
// transfers) still needs its own live discovery pass before it can be wired
// for real — not assumed here.

type RealDataState =
  | { status: 'loading' }
  | { status: 'error'; message: string; code?: string }
  | { status: 'ready'; occupiedRoomCount: number; totalRoomCount: number; census: number; residentsToWatch: ResidentToWatch[] }

type StaffingState = { status: 'loading' } | { status: 'error' } | { status: 'live'; value: StaffingToday }
type MedPassState = { status: 'loading' } | { status: 'error' } | { status: 'live'; value: MedPassByShiftResult }

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

type RangeKey = 'today' | '7d' | '30d' | 'mtd'

const RANGES: Array<{ key: RangeKey; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: 'mtd', label: 'MTD' },
]

const UNIT_SEGMENT_CLASSES = ['mh-unit-seg-a', 'mh-unit-seg-b', 'mh-unit-seg-c', 'mh-unit-seg-d', 'mh-unit-seg-e']

/** Builds a `<polyline points="...">` value normalized to a 0–24 y-range for a single tile's own min/max. */
function sparklinePoints(data: number[]): string {
  const max = Math.max(...data)
  const min = Math.min(...data)
  const range = max - min || 1
  return data
    .map((v, i) => {
      const x = data.length > 1 ? (i * 100) / (data.length - 1) : 0
      const y = 26 - ((v - min) / range) * 24
      return `${x},${y}`
    })
    .join(' ')
}

/** The occupancy bars' scale: from a round number just below the lowest week (or budget) up to 100%, reused for the budget line. */
function occupancyScaleFloor(values: number[]): number {
  const low = Math.min(85, ...values)
  return Math.max(0, Math.floor((low - 5) / 5) * 5)
}
function occupancyBarPercent(value: number, floor = 85): number {
  return Math.max(0, Math.min(100, ((value - floor) / (100 - floor)) * 100))
}

function pillClass(tone: Tone | 'done'): string {
  return `mh-pill mh-pill-${tone}`
}

function heatClass(value: number): string {
  if (value <= 0) return 'mh-heat-cell mh-heat-0'
  if (value === 1) return 'mh-heat-cell mh-heat-1'
  if (value === 2) return 'mh-heat-cell mh-heat-2'
  return 'mh-heat-cell mh-heat-3'
}

function IconExport() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <path d="M12 3v12" />
      <path d="M7 10l5 5 5-5" />
      <path d="M4 19h16" />
    </svg>
  )
}

export function Dashboard() {
  const [range, setRange] = useState<RangeKey>('today')
  const [overnightVisible, setOvernightVisible] = useState(true)
  const [realData, setRealData] = useState<RealDataState>({ status: 'loading' })
  const [staffingState, setStaffingState] = useState<StaffingState>({ status: 'loading' })
  const [medPassState, setMedPassState] = useState<MedPassState>({ status: 'loading' })
  const [labor, setLabor] = useState<{ snap: LaborSnapshot; onClock: number; period: string } | null>(null)
  // The one huddle button says what to do next (start, continue, or view today's finished huddle) and how many action items are open.
  const [huddleToday, setHuddleToday] = useState<TodayHuddle>('not-started')
  const [openItems, setOpenItems] = useState<ItemCounts | null>(null)
  const [incidents, setIncidents] = useState<Incident[] | null | 'error'>(null)
  const [settings, setSettings] = useState<CommunitySettings>(EMPTY_SETTINGS)
  const [transferList, setTransferList] = useState<Transfer[] | null | 'error'>(null)
  const [survey, setSurvey] = useState<ReadinessLine[] | null | 'error'>(null)
  const [surveyData, setSurveyData] = useState<SurveyData | null>(null)
  const [overdueMeds, setOverdueMeds] = useState<{ count: number; oldestMinutes: number } | null>(null)

  // "Needs attention": today's overdue doses on the MAR.
  useEffect(() => {
    let cancelled = false
    fetchOverdueToday(new Date())
      .then((o) => !cancelled && setOverdueMeds(o))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])
  const [flips, setFlips] = useState<CensusFlip[] | null>(null)
  const [medDaily, setMedDaily] = useState<Map<string, { doses: number; onTime: number }> | null>(null)
  const [laborPeriods, setLaborPeriods] = useState<LaborPeriod[] | null>(null)

  // The KPI tiles and occupancy trend: move-ins and move-outs (to step census back week by week) and the last 14 days of the MAR.
  useEffect(() => {
    let cancelled = false
    fetchMovesAndAdmissions()
      .then(({ moves, admissions }) => !cancelled && setFlips(censusFlips(moves, admissions)))
      .catch(() => !cancelled && setFlips([]))
    const t = new Date()
    const today0 = new Date(t.getFullYear(), t.getMonth(), t.getDate())
    fetchMedPassDaily(new Date(today0.getFullYear(), today0.getMonth(), today0.getDate() - 14), today0)
      .then((m) => !cancelled && setMedDaily(m))
      .catch(() => !cancelled && setMedDaily(new Map()))
    return () => {
      cancelled = true
    }
  }, [])

  // Survey readiness: current residents' service plans and nursing assessments, and active staff's certifications.
  useEffect(() => {
    let cancelled = false
    fetchSurveyData(localToday())
      .then((d) => {
        if (cancelled) return
        setSurvey(readinessLines(d.residents, d.staff))
        setSurveyData(d)
      })
      .catch(() => !cancelled && setSurvey('error'))
    return () => {
      cancelled = true
    }
  }, [])

  // Hospital transfers: Medical Transfer entries on Discharge/Transfer, returned once a later admission is entered.
  useEffect(() => {
    let cancelled = false
    fetchTransfers()
      .then((list) => !cancelled && setTransferList(list))
      .catch(() => !cancelled && setTransferList('error'))
    return () => {
      cancelled = true
    }
  }, [])

  // Incidents and falls come from the Incident Report form; the state deadline from Settings (24 hours when blank).
  useEffect(() => {
    let cancelled = false
    fetchIncidents()
      .then((list) => !cancelled && setIncidents(list))
      .catch(() => !cancelled && setIncidents('error'))
    fetchCommunitySettings()
      .then((s) => !cancelled && setSettings(s.values))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const today = localToday()
    Promise.all([fetchHuddleLogs(), fetchActionItems()])
      .then(([logs, items]) => {
        if (cancelled) return
        setHuddleToday(todayHuddle(logs, today))
        setOpenItems(countItems(items, today))
      })
      .catch(() => undefined) // the button still works as "Start morning huddle"
    return () => {
      cancelled = true
    }
  }, [])

  // Labor numbers come from the same timecards as the Timecards screen: overtime, care hours per resident day, call-offs, no-shows.
  useEffect(() => {
    let cancelled = false
    fetchTimekeepingData()
      .then((tk) => {
        if (cancelled) return
        const today = localToday()
        const period = tk.periods.find((p) => today >= p.start && today <= p.end) ?? tk.periods[tk.periods.length - 1]
        if (!period) return
        const yesterday = new Date(`${today}T12:00:00`)
        yesterday.setDate(yesterday.getDate() - 1)
        const y = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`
        const through = period.end < y ? period.end : y
        if (through < period.start) return
        const { cards } = computePeriod(tk, period.start, period.end, nowMinutes())
        // The tiles' trend: this pay period and up to five before it, each counted the same way.
        const at = tk.periods.indexOf(period)
        const recent = tk.periods.slice(Math.max(0, at - 5), at + 1)
        setLaborPeriods(
          recent.map((p) => {
            const last = p.end < through ? p.end : through
            const snap = p === period ? laborSnapshot({ cards, periodStart: p.start, through, census: tk.schedule.census }) : laborSnapshot({ cards: computePeriod(tk, p.start, p.end, nowMinutes()).cards, periodStart: p.start, through: last, census: tk.schedule.census })
            return { label: `${p.start.slice(5).replace('-', '/')} – ${p.end.slice(5).replace('-', '/')}`, overtimePct: snap.overtimePct, careHoursPerResidentDay: snap.careHoursPerResidentDay }
          }),
        )
        setLabor({ snap: laborSnapshot({ cards, periodStart: period.start, through, census: tk.schedule.census }), onClock: onTheClock(tk.effectivePunches, nowMinutes(), tk.settings.maxShiftHours).length, period: `${period.start.slice(5).replace('-', '/')} – ${period.end.slice(5).replace('-', '/')}` })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  // "Staffing today" comes from the Staffing Calendar (same numbers as the Staff schedule screen).
  useEffect(() => {
    let cancelled = false
    fetchScheduleData()
      .then((d) => {
        if (cancelled) return
        setStaffingState({ status: 'live', value: buildStaffingToday({ today: localToday(), shifts: d.shifts, employees: d.employees, rules: d.rules, census: d.census, credentials: d.credentials }) })
      })
      .catch(() => !cancelled && setStaffingState({ status: 'error' }))
    return () => {
      cancelled = true
    }
  }, [])

  // "Med pass by shift" comes from yesterday's real MAR rows — see lib/medPassByShift.ts for the shift-bucketing rules.
  useEffect(() => {
    let cancelled = false
    fetchMedPassByShiftYesterday()
      .then((value) => !cancelled && setMedPassState({ status: 'live', value }))
      .catch(() => !cancelled && setMedPassState({ status: 'error' }))
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setRealData({ status: 'loading' })

    Promise.all([fetchRooms(), fetchResidentsToWatch()])
      .then(([rooms, residentsToWatch]) => {
        if (cancelled) return
        // Only rooms that count toward census and occupancy (a room taken out of the count is left out).
        const counted = rooms.filter((room) => room.countsInCensus)
        const occupiedRoomCount = counted.filter((room) => room.residentTopIds.length > 0).length
        // People in rooms (a shared room counts each person), the same count the staffing numbers use.
        const census = counted.reduce((sum, room) => sum + (room.residentsInRoomCount ?? room.residentNames.length), 0)
        setRealData({ status: 'ready', occupiedRoomCount, totalRoomCount: counted.length, census, residentsToWatch })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setRealData({
          status: 'error',
          message: err instanceof Error ? err.message : String(err),
          code: err instanceof GqlError ? err.code : undefined,
        })
      })

    return () => {
      cancelled = true
    }
  }, [])

  const unitSegments = getUnitsBreakdown()
  const leasing = getLeasingSummary()
  const medPass = medPassState.status === 'live' ? medPassState.value : getMedPassByShift()
  const staffing = staffingState.status === 'live' ? staffingState.value : getStaffingToday()
  const now = new Date()
  const today = localToday()
  const hours = stateHours(settings)
  const incidentList = Array.isArray(incidents) ? incidents : []
  const incidentNote = incidents === null ? 'Loading…' : incidents === 'error' ? 'Could not load incident reports' : null
  const week = presetRange('7d', today)
  const quarter = presetRange('90d', today)
  const recentIncidents = newestFirst(inRange(incidentList, week.from, week.to))
  const falls = fallsHeatmap(inRange(incidentList, quarter.from, quarter.to).filter(isFall))
  const openIncidents = openTooLong(incidentList, now)
  const stateDue = stateReportsDue(incidentList, now, hours)
  const month = presetRange('30d', today)
  const allTransfers = Array.isArray(transferList) ? transferList : []
  const transfers = transferCounts(transfersInRange(allTransfers, month.from, month.to))
  const outNow = stillOut(allTransfers)
  const transferNote = transferList === null ? 'Loading…' : transferList === 'error' ? 'Could not load hospital transfers' : null
  const yesterdayIso = presetRange('yesterday', today).from
  const liveShifts = staffingState.status === 'live' ? staffingState.value.shifts : null
  const attentionCards = buildAttentionCards({
    today,
    yesterday: yesterdayIso,
    now,
    overdueMeds,
    incidents: Array.isArray(incidents) ? incidents : null,
    stateDue: stateDue.map((x) => x.incident),
    openTooLong: openIncidents,
    watch: realData.status === 'ready' ? realData.residentsToWatch : null,
    residents: surveyData?.residents ?? null,
    shifts: liveShifts,
  })
  const night = medPassState.status === 'live' ? medPassState.value.shifts.find((x) => x.shift === 'Night') : undefined
  const overnight = buildOvernight({
    today,
    yesterday: yesterdayIso,
    incidents: incidentList,
    transfers: allTransfers,
    nightPass: night ? { doses: night.doses, onTimePercent: night.onTimePercent } : null,
    shifts: liveShifts,
    callOffsToday: staffingState.status === 'live' ? staffingState.value.callOffsToday : null,
  })
  const overnightLoading = !Array.isArray(incidents) || transferList === null

  const rooms = realData.status === 'ready' ? realData : null
  const kpiInput = {
    today,
    totalUnits: rooms?.totalRoomCount ?? 0,
    occupiedUnits: rooms?.occupiedRoomCount ?? 0,
    census: rooms?.census ?? 0,
    flips: flips ?? [],
    fallDays: incidentList.filter(isFall).flatMap((i) => (i.at ? [isoOf(i.at)] : [])),
    medDaily,
    labor: laborPeriods,
    goals: settings,
  }
  const kpisReady = rooms !== null && flips !== null && Array.isArray(incidents)
  const kpiTiles = buildKpiTiles(kpiInput)
  const weeks = occupancyWeeks(kpiInput)
  const budgetPercent = settings.occupancyBudget
  const unitsTotal = unitSegments.reduce((sum, seg) => sum + seg.count, 0)
  const scaleFloor = occupancyScaleFloor([...weeks.map((w) => w.percent), ...(budgetPercent === null ? [] : [budgetPercent])])
  const budgetLinePercent = budgetPercent === null ? null : occupancyBarPercent(budgetPercent, scaleFloor)
  const todayLabel = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })

  return (
    <div class="mh-page">
      <header class="mh-header">
        <div class="mh-header-left">
          <span class="mh-eyebrow">Manager's dashboard · some data is live, some is sample</span>
          <h1 class="mh-title">{todayLabel}</h1>
          <p class="mh-census-line">
            {realData.status === 'ready'
              ? `${realData.occupiedRoomCount} of ${realData.totalRoomCount} units occupied`
              : realData.status === 'error'
                ? 'Could not load live resident count'
                : 'Loading resident count…'}
            {' · on-leave and move-in tracking not yet connected'}
          </p>
        </div>
        <div class="mh-header-right">
          <div class="mh-range-toggle" role="group" aria-label="Date range">
            {RANGES.map((r) => (
              <button
                key={r.key}
                type="button"
                class={range === r.key ? 'mh-range-btn mh-range-btn-active' : 'mh-range-btn'}
                aria-pressed={range === r.key}
                onClick={() => setRange(r.key)}
              >
                {r.label}
              </button>
            ))}
          </div>
          <button type="button" class="mh-btn mh-btn-outline">
            <IconExport />
            Export
          </button>
          <div class="mh-huddle-cta">
            <Link class="mh-btn mh-btn-primary" href="/huddle">
              {TODAY_BUTTON[huddleToday]}
            </Link>
            {openItems && openItems.open > 0 && (
              <Link class={`mh-huddle-open${openItems.overdue > 0 ? ' mh-huddle-open-bad' : ''}`} href="/huddle/actions">
                {openItems.open} open action {openItems.open === 1 ? 'item' : 'items'}
                {openItems.overdue > 0 ? ` · ${openItems.overdue} overdue` : ''}
              </Link>
            )}
          </div>
        </div>
      </header>

      <div class="mh-overnight-toggle-row">
        <button
          type="button"
          class="mh-overnight-toggle"
          aria-expanded={overnightVisible}
          onClick={() => setOvernightVisible((v) => !v)}
        >
          {overnightVisible ? 'Hide overnight summary' : 'Show overnight summary'}
        </button>
      </div>

      {overnightVisible && (
        <section class="mh-overnight" aria-label="Overnight summary, since 6 PM yesterday">
          <div class="mh-overnight-left">
            <div class="mh-overnight-eyebrow">
              <span class="mh-overnight-dot" aria-hidden="true" />
              SINCE 6 PM YESTERDAY
            </div>
            <h2 class="mh-overnight-headline">{overnightLoading ? 'Loading…' : overnight.headline}</h2>
            {!overnightLoading && (
              <ul class="mh-overnight-bullets">
                {overnight.bullets.map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
            )}
          </div>
          <div class="mh-overnight-actions">
            <Link class="mh-btn mh-btn-outline-dark" href={overnight.href}>
              {overnight.sourceCount > 0 ? `See the ${overnight.sourceCount} ${overnight.sourceCount === 1 ? 'report' : 'reports'}` : 'Open incidents'}
            </Link>
          </div>
        </section>
      )}

      <section class="mh-section">
        <div class="mh-section-header">
          <h2 class="mh-section-title">Needs attention today</h2>
          <span class="mh-section-note">Most urgent first</span>
        </div>
        <div class="mh-attention-grid">
          {attentionCards.map((card) => (
            <Link
              href={card.href}
              key={card.area}
              class={`mh-attention-card mh-tone-${card.tone}`}
              onClick={(e: MouseEvent) => {
                // "Residents to watch" is further down this page.
                if (!card.href.startsWith('#')) return
                e.preventDefault()
                document.getElementById(card.href.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }}
            >
              <span class="mh-attention-area">
                <span class="mh-dot" aria-hidden="true" />
                {card.area}
              </span>
              <span class="mh-attention-count">{card.count}</span>
              <span class="mh-attention-label">{card.label}</span>
              <span class="mh-attention-sub">{card.sub}</span>
              <span class="mh-attention-cta">{card.cta} →</span>
            </Link>
          ))}
        </div>
      </section>

      <section class="mh-section" aria-label="Key performance indicators">
        <h2 class="mh-visually-hidden">Key performance indicators</h2>
        <div class="mh-kpi-grid">
          {kpiTiles.map((tile) => {
            const loading = !kpisReady && (tile.label === 'Occupancy' || tile.label === 'Census' || tile.label.startsWith('Falls'))
            const met = loading ? null : meetsGoal(tile.label, tile.value, settings)
            return (
              <Link class="mh-kpi-tile mh-kpi-tile-link" href={tile.href} key={tile.label}>
                <span class="mh-kpi-label">{tile.label}</span>
                <div class="mh-kpi-value-row">
                  <span class="mh-kpi-value">{loading ? '…' : tile.value}</span>
                  {!loading && tile.unit && <span class="mh-kpi-unit">{tile.unit}</span>}
                </div>
                {!loading && tile.data.length > 1 && (
                  <svg class="mh-kpi-sparkline" viewBox="0 0 100 28" role="img" aria-label={`${tile.label} ${tile.dataLabel}, now ${tile.value} ${tile.unit}`.trim()}>
                    <polyline points={sparklinePoints(tile.data)} vector-effect="non-scaling-stroke" />
                  </svg>
                )}
                <div class="mh-kpi-foot">
                  <span class={tile.deltaGood === null ? 'mh-kpi-delta' : tile.deltaGood ? 'mh-kpi-delta mh-kpi-delta-good' : 'mh-kpi-delta mh-kpi-delta-bad'}>{loading ? 'Loading…' : tile.delta}</span>
                  <span class={met === false ? 'mh-kpi-target mh-kpi-delta-bad' : met === true ? 'mh-kpi-target mh-kpi-delta-good' : 'mh-kpi-target'}>
                    {met === true ? '✓ ' : met === false ? '✗ ' : ''}
                    {tile.target}
                  </span>
                </div>
              </Link>
            )
          })}
        </div>
      </section>

      <RevenuePanel />

      <div class="mh-row">
        <div class="mh-panel mh-panel--occupancy">
          <div class="mh-panel-header">
            <h2 class="mh-panel-title">Occupancy, last 12 weeks</h2>
            <span class="mh-panel-note">{budgetPercent === null ? 'No budget set (Settings)' : `Budget ${budgetPercent.toFixed(1)}% · dashed line`}</span>
          </div>
          <div class="mh-panel-body">
            <div class="mh-occ-chart-wrap">
              {budgetLinePercent !== null && <div class="mh-occ-budget-line" style={{ bottom: `${budgetLinePercent}%` }} aria-hidden="true" />}
              <div class="mh-occ-chart">
                {weeks.map((week, i) => (
                  <div class="mh-occ-bar-col" key={week.label}>
                    <span class="mh-occ-bar-value">{week.percent.toFixed(1)}</span>
                    <div
                      class={i === weeks.length - 1 ? 'mh-occ-bar mh-occ-bar-current' : 'mh-occ-bar'}
                      style={{ height: `${occupancyBarPercent(week.percent, scaleFloor)}%` }}
                    />
                  </div>
                ))}
              </div>
            </div>
            <div class="mh-occ-weeks-footer">
              {weeks.map((week) => (
                <div class="mh-occ-week-col" key={week.label}>
                  <span class="mh-occ-week-label">{week.label}</span>
                  <span class="mh-occ-week-moves">
                    +{week.moveIns} / −{week.moveOuts}
                  </span>
                </div>
              ))}
            </div>
            <p class="mh-occ-caption">
              {kpisReady
                ? 'Each column is the share of units occupied at the end of the week, with that week’s move-ins / move-outs underneath. This week is today’s real count; earlier weeks are worked out from the Admissions and Discharge/Transfer entries.'
                : 'Loading…'}
            </p>
          </div>
        </div>

        <div class="mh-panel mh-panel--units">
          <div class="mh-panel-header">
            <h2 class="mh-panel-title">Units right now</h2>
            <Link class="mh-panel-link" href="/rent-roll">
              Open Rent Roll
            </Link>
          </div>
          <div class="mh-panel-body">
            <div
              class="mh-units-bar"
              role="img"
              aria-label={`Units breakdown: ${unitSegments.map((seg) => `${seg.label} ${seg.count}`).join(', ')}`}
            >
              {unitSegments.map((seg, i) => (
                <span
                  key={seg.label}
                  class={`mh-units-bar-seg ${UNIT_SEGMENT_CLASSES[i % UNIT_SEGMENT_CLASSES.length]}`}
                  style={{ width: `${(seg.count / unitsTotal) * 100}%` }}
                />
              ))}
            </div>
            <ul class="mh-units-legend">
              {unitSegments.map((seg, i) => (
                <li key={seg.label}>
                  <span
                    class={`mh-legend-swatch ${UNIT_SEGMENT_CLASSES[i % UNIT_SEGMENT_CLASSES.length]}`}
                    aria-hidden="true"
                  />
                  <span class="mh-legend-label">{seg.label}</span>
                  <span class="mh-legend-count">{seg.count}</span>
                </li>
              ))}
            </ul>
            <div class="mh-stat-row mh-stat-row-boxed">
              <div class="mh-stat">
                <span class="mh-stat-value">{leasing.toursThisWeek}</span>
                <span class="mh-stat-label">Tours this week</span>
              </div>
              <div class="mh-stat">
                <span class="mh-stat-value">{leasing.depositsTaken}</span>
                <span class="mh-stat-label">Deposits taken</span>
              </div>
              <div class="mh-stat">
                <span class="mh-stat-value">{leasing.moveInsScheduled}</span>
                <span class="mh-stat-label">Move-ins scheduled</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="mh-row">
        <div class="mh-panel mh-panel--residents" id="residents-to-watch">
          <div class="mh-panel-header">
            <h2 class="mh-panel-title">Residents to watch</h2>
            <span class="mh-panel-note">Live from BlueStep's dashboard warnings</span>
          </div>
          {realData.status === 'loading' && <p class="mh-survey-note" style={{ padding: '0 24px 24px' }}>Loading…</p>}
          {realData.status === 'error' &&
            (realData.code === 'UNAUTHENTICATED' ? (
              <div style={{ padding: '0 24px 24px' }}>
                <SignInPrompt />
              </div>
            ) : (
              <p class="mh-survey-note" style={{ padding: '0 24px 24px' }}>Could not load: {realData.message}</p>
            ))}
          {realData.status === 'ready' && (
            <div class="mh-table-scroll">
              {realData.residentsToWatch.length === 0 ? (
                <p class="mh-survey-note" style={{ padding: '0 24px 24px' }}>No residents currently flagged.</p>
              ) : (
                <table class="mh-table">
                  <thead>
                    <tr>
                      <th>Resident</th>
                      <th>Room</th>
                      <th>Why they're flagged</th>
                      <th>Most recent warning</th>
                      <th class="mh-visually-hidden">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {realData.residentsToWatch.map((resident) => (
                      <tr key={resident.residentTopId}>
                        <td class="mh-table-strong">{resident.name}</td>
                        <td>{resident.room}</td>
                        <td>
                          <div class="mh-chip-row">
                            {resident.signals.map((signal, i) => (
                              <span key={`${signal}-${i}`} class={pillClass('info')}>
                                {signal}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td class={resident.overdue ? 'mh-text-error' : 'mh-text-secondary'}>
                          {resident.lastWarningDate ?? '—'}
                        </td>
                        <td>
                          <Link class="mh-panel-link" href={`/residents/${resident.residentTopId}`}>
                            Open chart
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>

        <div class="mh-panel mh-panel--falls">
          <div class="mh-panel-header">
            <h2 class="mh-panel-title">When falls happen</h2>
            <span class="mh-panel-note">{incidentNote ?? `Last 90 days · ${falls.total} ${falls.total === 1 ? 'fall' : 'falls'}`}</span>
            <Link class="mh-panel-link" href={incidentsHref('falls', quarter.from, quarter.to)}>
              See these falls
            </Link>
          </div>
          <div class="mh-panel-body">
            <div
              class="mh-heatgrid"
              role="img"
              aria-label={`Falls heat map, last 90 days, ${falls.total} falls total, by day of week and time block`}
            >
              <div class="mh-heatgrid-corner" aria-hidden="true" />
              {falls.columns.map((col) => (
                <div class="mh-heatgrid-colhead" key={col}>
                  {col}
                </div>
              ))}
              {falls.rows.flatMap((row, rowIdx) => [
                <div class="mh-heatgrid-rowhead" key={`row-${row.day}`}>
                  {row.day}
                </div>,
                ...row.cells.map((value, cellIdx) => (
                  <div class={heatClass(value)} key={`cell-${rowIdx}-${cellIdx}`}>
                    {value}
                  </div>
                )),
              ])}
            </div>
            <p class="mh-heat-insight">
              {falls.insight}
              {falls.undated > 0 ? ` ${falls.undated} had no time recorded.` : ''}
            </p>
          </div>
        </div>
      </div>

      <div class="mh-three-grid">
        <div class="mh-panel mh-panel--medpass">
          <div class="mh-panel-header">
            <h2 class="mh-panel-title">Med pass by shift</h2>
            <span class="mh-panel-note">
              Yesterday ·{' '}
              {medPassState.status === 'live' ? 'Live from the MAR' : medPassState.status === 'loading' ? 'Loading…' : 'Sample data (could not load)'}
            </span>
          </div>
          <div class="mh-panel-body">
            {medPass.shifts.map((shift) => (
              <div class="mh-medpass-shift" key={shift.shift}>
                <div class="mh-medpass-shift-row">
                  <span>
                    <strong>{shift.shift}</strong> · {shift.time} · {shift.doses} doses
                  </span>
                  <span class="mh-medpass-ontime-pct">{shift.onTimePercent}% on time</span>
                </div>
                <div
                  class="mh-medpass-bar"
                  role="img"
                  aria-label={`${shift.shift} shift: ${shift.onTimePercent}% on time, ${shift.latePercent}% late, ${shift.missedPercent}% missed, ${shift.refusedPercent}% refused`}
                >
                  <span class="mh-medpass-seg mh-medpass-seg-ontime" style={{ width: `${shift.onTimePercent}%` }} />
                  <span class="mh-medpass-seg mh-medpass-seg-late" style={{ width: `${shift.latePercent}%` }} />
                  <span class="mh-medpass-seg mh-medpass-seg-missed" style={{ width: `${shift.missedPercent}%` }} />
                  <span class="mh-medpass-seg mh-medpass-seg-refused" style={{ width: `${shift.refusedPercent}%` }} />
                </div>
              </div>
            ))}
            <div class="mh-medpass-legend">
              <span>
                <span class="mh-legend-swatch mh-medpass-seg-ontime" aria-hidden="true" /> On time
              </span>
              <span>
                <span class="mh-legend-swatch mh-medpass-seg-late" aria-hidden="true" /> Late
              </span>
              <span>
                <span class="mh-legend-swatch mh-medpass-seg-missed" aria-hidden="true" /> Missed
              </span>
              <span>
                <span class="mh-legend-swatch mh-medpass-seg-refused" aria-hidden="true" /> Refused
              </span>
            </div>
            <div class="mh-panel-footrow">
              <span>PRN effectiveness checks due</span>
              <a href="#" class="mh-footrow-link">
                {medPass.prnChecksDue}
              </a>
            </div>
          </div>
        </div>

        <div class="mh-panel mh-panel--staffing">
          <div class="mh-panel-header">
            <h2 class="mh-panel-title">Staffing today</h2>
            <span class="mh-text-secondary">{staffingState.status === 'live' ? 'Live from the schedule' : staffingState.status === 'loading' ? 'Loading…' : 'Sample data (schedule not available)'}</span>
            <Link href="/schedule" class="mh-panel-link">
              Open schedule
            </Link>
          </div>
          <div class="mh-panel-body">
            {staffing.shifts.map((shift) => (
              <div class="mh-staffing-row" key={shift.shift}>
                <div class="mh-staffing-shift-name">
                  <strong>{shift.shift}</strong>
                  <span class="mh-text-secondary">{shift.time}</span>
                </div>
                <span class="mh-staffing-count">
                  {shift.scheduled} of {shift.required} scheduled
                </span>
                <span class={pillClass(shift.tone)}>{shift.status}</span>
              </div>
            ))}
            <div class="mh-stat-row">
              <div class="mh-stat">
                <span class="mh-stat-value">{staffing.callOffsToday}</span>
                <span class="mh-stat-label">Call-offs today</span>
              </div>
              <div class="mh-stat">
                <span class="mh-stat-value">{staffing.agencyHoursMtd}</span>
                <span class="mh-stat-label">Agency hours MTD</span>
              </div>
              <div class="mh-stat">
                <span class="mh-stat-value">{staffing.certsExpiringIn30Days}</span>
                <span class="mh-stat-label">Certifications expire in 30 days</span>
              </div>
            </div>
            {labor && (
              <>
                <p class="mh-text-secondary" style="margin: 12px 0 4px">
                  Labor, pay period {labor.period} (through yesterday, from timecards)
                </p>
                <div class="mh-stat-row">
                  <div class="mh-stat">
                    <span class="mh-stat-value">{labor.snap.overtimePct}%</span>
                    <span class="mh-stat-label">Overtime ({labor.snap.overtimeHours} h)</span>
                  </div>
                  <div class="mh-stat">
                    <span class="mh-stat-value">{labor.snap.careHoursPerResidentDay ?? '—'}</span>
                    <span class="mh-stat-label">Care hours per resident day</span>
                  </div>
                  <div class="mh-stat">
                    <span class="mh-stat-value">{labor.snap.callOffs}</span>
                    <span class="mh-stat-label">Call-offs</span>
                  </div>
                  <div class="mh-stat">
                    <span class="mh-stat-value">{labor.snap.noShows}</span>
                    <span class="mh-stat-label">No-shows</span>
                  </div>
                  <div class="mh-stat">
                    <span class="mh-stat-value">{labor.onClock}</span>
                    <span class="mh-stat-label">On the clock now</span>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        <div class="mh-panel mh-panel--survey">
          <div class="mh-panel-header">
            <h2 class="mh-panel-title">Survey readiness</h2>
            <Link href="/survey" class="mh-panel-link">
              See who needs attention
            </Link>
          </div>
          <div class="mh-panel-body">
            {survey === null && <p class="mh-survey-note">Loading…</p>}
            {survey === 'error' && <p class="mh-survey-note">Could not load survey readiness</p>}
            {Array.isArray(survey) && survey.map((item) => {
              const percent = item.total > 0 ? (item.done / item.total) * 100 : 100
              return (
                <div class="mh-survey-item" key={item.label}>
                  <div class="mh-survey-row">
                    <Link href={item.href}>{item.label}</Link>
                    <span>
                      {item.done} / {item.total}
                    </span>
                  </div>
                  <div class="mh-progress-track">
                    <div
                      class={percent >= 95 ? 'mh-progress-fill mh-progress-fill-good' : 'mh-progress-fill mh-progress-fill-warn'}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <p class="mh-survey-note">{item.note}</p>
                </div>
              )
            })}
            <div class="mh-incident-subsection">
              <div class="mh-incident-subsection-header">
                <span class="mh-panel-title">Incident reports open beyond 72 hours</span>
                <Link
                  href={incidentsHref('open')}
                  class="mh-incident-badge"
                  aria-label={`${openIncidents.length} incident reports open beyond 72 hours`}
                >
                  {incidents === null ? '…' : openIncidents.length}
                </Link>
              </div>
              {incidentNote && <p class="mh-survey-note">{incidentNote}</p>}
              {openIncidents.slice(0, 4).map((i) => (
                <div class="mh-incident-row" key={i.id}>
                  <span>
                    {i.resident ? (
                      <Link href={i.resident.href}>
                        <strong>{i.resident.name}</strong>
                      </Link>
                    ) : (
                      <strong>Resident not found</strong>
                    )}{' '}
                    · {typeText(i)}
                  </span>
                  <span class="mh-text-error">Open {daysOpen(i, now)} days</span>
                </div>
              ))}
              {openIncidents.length > 4 && <p class="mh-survey-note">and {openIncidents.length - 4} more</p>}
              <p class="mh-survey-note">
                Closed once the nurse and the administrator have both signed.
                {stateDue.length > 0 && (
                  <>
                    {' '}
                    <Link href={incidentsHref('state')} class="mh-text-error">
                      {stateDue.length} state {stateDue.length === 1 ? 'report' : 'reports'} not filed
                    </Link>
                    .
                  </>
                )}
              </p>
              <Link href={incidentsHref('open')} class="mh-panel-link">
                Close out open reports →
              </Link>
            </div>
          </div>
        </div>
      </div>

      <div class="mh-row">
        <div class="mh-panel mh-panel--incidents">
          <div class="mh-panel-header">
            <h2 class="mh-panel-title">Incidents, last 7 days</h2>
            <Link href={incidentsHref('all', week.from, week.to)} class="mh-panel-link">
              All incident reports
            </Link>
          </div>
          <div class="mh-table-scroll">
            <div class="mh-incidents-list">
              {incidentNote && <p class="mh-survey-note" style={{ padding: '0 24px 16px' }}>{incidentNote}</p>}
              {!incidentNote && recentIncidents.length === 0 && (
                <p class="mh-survey-note" style={{ padding: '0 24px 16px' }}>
                  No incidents in the last 7 days. <Link href={incidentsHref('all', '', '')}>See earlier incidents</Link>
                </p>
              )}
              {recentIncidents.map((i) => {
                const st = statusOf(i, now, hours)
                return (
                  <div class="mh-incidents-row" key={i.id}>
                    <span class="mh-incidents-when">{whenText(i)}</span>
                    <span class="mh-incidents-type">{typeText(i)}</span>
                    <span class="mh-incidents-who">
                      {i.resident ? (
                        <Link href={i.resident.href}>
                          {i.resident.name}
                          {i.resident.room ? ` · ${i.resident.room}` : ''}
                        </Link>
                      ) : (
                        'Resident not found'
                      )}
                    </span>
                    <span class={pillClass(st.tone)}>{st.text}</span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        <div class="mh-panel mh-panel--transfers">
          <div class="mh-panel-header">
            <h2 class="mh-panel-title">Hospital transfers, 30 days</h2>
            <Link class="mh-panel-link" href={transfersHref('all', month.from, month.to)}>
              See these transfers
            </Link>
          </div>
          <div class="mh-panel-body">
            <div class="mh-stat-row">
              <div class="mh-stat">
                <span class="mh-stat-value mh-stat-value-lg">{transfers.sentOut}</span>
                <span class="mh-stat-label">Sent out</span>
              </div>
              <div class="mh-stat">
                <span class="mh-stat-value mh-stat-value-lg">{transfers.returned}</span>
                <span class="mh-stat-label">Returned</span>
              </div>
              <div class="mh-stat">
                <span class="mh-stat-value mh-stat-value-lg">{transfers.stillOut}</span>
                <span class="mh-stat-label">Still out</span>
              </div>
            </div>
            {transferNote && <p class="mh-survey-note">{transferNote}</p>}
            {!transferNote && outNow.length === 0 && <p class="mh-survey-note">No resident is out at the hospital now.</p>}
            {outNow.slice(0, 3).map((t) => (
              <p class="mh-survey-note" key={t.move.id}>
                {t.resident ? <Link href={t.resident.href}>{t.resident.name}</Link> : 'Resident not found'} has been out {daysOut(t, now) ?? '?'} days.
              </p>
            ))}
            {outNow.length > 3 && <p class="mh-survey-note">and {outNow.length - 3} more</p>}
            <Link href={transfersHref('out')} class="mh-panel-link">
              Everyone still out →
            </Link>
          </div>
        </div>
      </div>

      <p class="mh-footer">
        Live from BlueStep: the resident/unit count, "Residents to watch," the revenue panel, "Staffing today,"
        the labor numbers, "Med pass by shift," the overnight summary, "Needs attention today," the KPI tiles, the occupancy trend, incidents, falls, incident reports open over 72 hours, hospital transfers and survey readiness. Everything
        else on this page is still sample data for design review.
      </p>
    </div>
  )
}
