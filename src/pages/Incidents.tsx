// Incident reports as a date range report: /incidents
// Every incident with its resident (a link to their record), type, place and where it stands: closed (nurse and administrator
// have signed), waiting for a signature, open over 72 hours, or a state report due. The dashboard, the huddle and the falls
// heat map link here with a view and dates already chosen (?view=falls&from=…&to=…). Rules: lib/incidents.ts.

import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link, route } from 'preact-router'
import { HuddleRange } from '../components/HuddleRange.tsx'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { presetRange, rangeLabel } from '../lib/entries/entryLogic.ts'
import { GqlError } from '../lib/gql.ts'
import { fetchIncidents } from '../lib/incidentData.ts'
import { incidentsHref, inRange, isFall, openTooLong, stateReportsDue, statusOf, typeText, VIEWS, viewOf, whenText } from '../lib/incidents.ts'
import type { Incident, IncidentView } from '../lib/incidents.ts'
import { fetchCommunitySettings, stateHours, EMPTY_SETTINGS } from '../lib/communitySettings.ts'
import type { CommunitySettings } from '../lib/communitySettings.ts'
import { toIso } from '../lib/roomRules.ts'
import './staff.css'
import './huddle.css'
import './pastEntries.css'

const chip = (tone: string): string => (tone === 'high' ? 'staff-chip-high' : tone === 'med' ? 'staff-chip-warn' : tone === 'done' ? 'staff-chip-ok' : 'staff-chip-info')

function readQuery(search: string, today: string): { view: IncidentView; from: string; to: string } {
  const q = new URLSearchParams(search)
  const v = q.get('view')
  const view: IncidentView = VIEWS.some((x) => x.key === v) ? (v as IncidentView) : 'all'
  // Arriving with no dates: the last 30 days for a list of incidents; all dates for what is still waiting on someone.
  if (!q.has('from') && !q.has('to')) return { view, ...(view === 'open' || view === 'state' ? { from: '', to: '' } : presetRange('30d', today)) }
  return { view, from: q.get('from') ?? '', to: q.get('to') ?? '' }
}

export function Incidents(_props: { path?: string }) {
  const today = useMemo(() => toIso(new Date()), [])
  const now = useMemo(() => new Date(), [])
  const [pick, setPick] = useState(() => readQuery(window.location.search, today))
  const [incidents, setIncidents] = useState<Incident[] | null>(null)
  const [settings, setSettings] = useState<CommunitySettings>(EMPTY_SETTINGS)
  const [problem, setProblem] = useState<unknown>(null)

  useEffect(() => {
    let live = true
    fetchIncidents()
      .then((list) => live && setIncidents(list))
      .catch((e: unknown) => live && setProblem(e))
    fetchCommunitySettings()
      .then((s) => live && setSettings(s.values))
      .catch(() => undefined) // the 24-hour fallback still applies
    return () => {
      live = false
    }
  }, [])

  const change = (next: Partial<typeof pick>) => {
    const p = { ...pick, ...next }
    setPick(p)
    // "All dates" is kept in the address too, so a reload or a shared link shows the same list.
    const href = incidentsHref(p.view, p.from, p.to)
    route(!p.from && !p.to ? `${href}${href.includes('?') ? '&' : '?'}from=&to=` : href, true)
  }

  const hours = stateHours(settings)
  const scope = useMemo(() => inRange(incidents ?? [], pick.from, pick.to), [incidents, pick.from, pick.to])
  const counts = useMemo(
    () => ({ all: scope.length, falls: scope.filter(isFall).length, open: openTooLong(scope, now).length, state: stateReportsDue(scope, now, hours).length }),
    [scope, now, hours],
  )
  const shown = useMemo(() => viewOf(scope, pick.view, now, hours), [scope, pick.view, now, hours])
  const viewLabel = VIEWS.find((v) => v.key === pick.view)?.label ?? ''

  return (
    <div class="staff-page hd-page">
      <header class="hd-head">
        <div>
          <span class="staff-muted hd-noprint">
            <Link href="/">← Executive Dashboard</Link>
          </span>
          <h1>Incidents</h1>
          <p class="staff-muted">
            Every incident report, newest first. An incident is closed once the nurse and the administrator have both signed it. Critical incidents must be reported to the state within{' '}
            <strong>{hours} hours</strong>
            {settings.stateReportHours === null ? ' (the usual rule; set your state’s deadline in ' : ' (from '}
            <Link href="/settings">Settings</Link>).
          </p>
        </div>
        <div class="hd-head-actions hd-noprint">
          <button type="button" class="staff-button" onClick={() => window.print()}>
            Print this list
          </button>
        </div>
      </header>

      <section class="staff-panel">
        {problem !== null ? (
          problem instanceof GqlError && problem.code === 'UNAUTHENTICATED' ? (
            <SignInPrompt />
          ) : (
            <p class="staff-error">Could not load the incident reports: {problem instanceof Error ? problem.message : String(problem)}</p>
          )
        ) : (
          <>
            <div class="pe-controls hd-noprint">
              <div class="pe-presets" role="group" aria-label="Show">
                {VIEWS.map((v) => (
                  <button key={v.key} type="button" class={`pe-preset${pick.view === v.key ? ' pe-preset-on' : ''}`} aria-pressed={pick.view === v.key} onClick={() => change({ view: v.key })}>
                    {v.label}
                    {incidents !== null ? ` (${counts[v.key]})` : ''}
                  </button>
                ))}
              </div>
              <HuddleRange label="Incidents that happened on:" from={pick.from} to={pick.to} today={today} onChange={(from, to) => change({ from, to })} />
            </div>

            {incidents === null && <p class="staff-muted">Loading incident reports…</p>}
            {incidents !== null && (
              <>
                <p class="staff-muted hd-past-count" role="status">
                  {shown.length === 0 ? 'No incidents' : `${shown.length} ${shown.length === 1 ? 'incident' : 'incidents'}`} · {viewLabel.toLowerCase()} · {rangeLabel(pick.from, pick.to)}
                </p>
                {shown.length === 0 && incidents.length > 0 && scope.length === 0 && (
                  <p class="staff-muted">
                    No incidents in these dates. <button type="button" class="pe-linkish" onClick={() => change({ from: '', to: '' })}>Show all dates</button>
                  </p>
                )}
                {shown.length > 0 && (
                  <div class="hd-table-wrap">
                    <table class="hd-table">
                      <thead>
                        <tr>
                          <th scope="col">When</th>
                          <th scope="col">Resident</th>
                          <th scope="col">What happened</th>
                          <th scope="col">Where</th>
                          <th scope="col">Where it stands</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((i) => {
                          const s = statusOf(i, now, hours)
                          return (
                            <tr key={i.id}>
                              <td>{whenText(i)}</td>
                              <td>
                                {i.resident ? (
                                  <Link href={i.resident.href}>
                                    {i.resident.name}
                                    {i.resident.room ? ` · ${i.resident.room}` : ''}
                                  </Link>
                                ) : (
                                  <span class="staff-muted">Resident not found</span>
                                )}
                              </td>
                              <td>
                                <span class="hd-act-text">{typeText(i)}</span>
                                {i.description && <span class="hd-item-details">{i.description}</span>}
                              </td>
                              <td>{i.where.join(', ') || '—'}</td>
                              <td>
                                <span class={`staff-chip ${chip(s.tone)}`}>{s.text}</span>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                <p class="staff-muted hd-noprint">To sign an incident or record the state report, open the resident’s record, then the incident report in BlueStep.</p>
              </>
            )}
          </>
        )}
      </section>
    </div>
  )
}
