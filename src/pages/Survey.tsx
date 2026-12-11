// Survey readiness: /survey
// Every current resident's newest service plan and nursing assessment, and whether each is current, due within 14 days,
// overdue, missing its review date, or not on file. Names link to the resident's record. Staff certifications have their own
// report (Staff Certification Report), linked from here. Rules: lib/survey.ts.

import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link, route } from 'preact-router'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { GqlError } from '../lib/gql.ts'
import { fetchSurveyData } from '../lib/surveyData.ts'
import type { SurveyData } from '../lib/surveyData.ts'
import { attentionList, DUE_SOON_DAYS, readinessLines, reviewText } from '../lib/survey.ts'
import type { SurveyPart } from '../lib/survey.ts'
import { toIso } from '../lib/roomRules.ts'
import './staff.css'
import './huddle.css'
import './pastEntries.css'

const chip = (tone: string): string => (tone === 'high' ? 'staff-chip-high' : tone === 'med' ? 'staff-chip-warn' : 'staff-chip-ok')

const PARTS: Array<{ key: SurveyPart; label: string }> = [
  { key: 'all', label: 'Plans and assessments' },
  { key: 'plans', label: 'Service plans' },
  { key: 'assessments', label: 'Nursing assessments' },
]

function readQuery(search: string): { part: SurveyPart; everyone: boolean } {
  const q = new URLSearchParams(search)
  const p = q.get('part')
  return { part: PARTS.some((x) => x.key === p) ? (p as SurveyPart) : 'all', everyone: q.get('show') === 'everyone' }
}

export function Survey(_props: { path?: string }) {
  const today = useMemo(() => toIso(new Date()), [])
  const [pick, setPick] = useState(() => readQuery(window.location.search))
  const [data, setData] = useState<SurveyData | null>(null)
  const [problem, setProblem] = useState<unknown>(null)

  useEffect(() => {
    let live = true
    fetchSurveyData(today)
      .then((d) => live && setData(d))
      .catch((e: unknown) => live && setProblem(e))
    return () => {
      live = false
    }
  }, [])

  const change = (next: Partial<typeof pick>) => {
    const p = { ...pick, ...next }
    setPick(p)
    const q = new URLSearchParams()
    if (p.part !== 'all') q.set('part', p.part)
    if (p.everyone) q.set('show', 'everyone')
    route(`/survey${q.toString() ? `?${q}` : ''}`, true)
  }

  const lines = data ? readinessLines(data.residents, data.staff) : []
  const shown = data ? attentionList(data.residents, pick.part, pick.everyone) : []

  return (
    <div class="staff-page hd-page">
      <header class="hd-head">
        <div>
          <span class="staff-muted hd-noprint">
            <Link href="/">← Executive Dashboard</Link>
          </span>
          <h1>Survey readiness</h1>
          <p class="staff-muted">
            For every current resident, their newest service plan and nursing assessment. Current means the next review is more than {DUE_SOON_DAYS} days away.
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
            <p class="staff-error">Could not load survey readiness: {problem instanceof Error ? problem.message : String(problem)}</p>
          )
        ) : data === null ? (
          <p class="staff-muted">Loading service plans, assessments and certifications…</p>
        ) : (
          <>
            <ul class="hd-list">
              {lines.map((l) => (
                <li key={l.label}>
                  <Link href={l.href}>
                    <strong>{l.label}</strong>: {l.done} of {l.total}
                  </Link>
                  <span class="staff-muted"> · {l.note}</span>
                </li>
              ))}
            </ul>

            <div class="pe-controls hd-noprint">
              <div class="pe-presets" role="group" aria-label="Show">
                {PARTS.map((p) => (
                  <button key={p.key} type="button" class={`pe-preset${pick.part === p.key ? ' pe-preset-on' : ''}`} aria-pressed={pick.part === p.key} onClick={() => change({ part: p.key })}>
                    {p.label}
                  </button>
                ))}
              </div>
              <div class="pe-presets" role="group" aria-label="Which residents">
                <button type="button" class={`pe-preset${!pick.everyone ? ' pe-preset-on' : ''}`} aria-pressed={!pick.everyone} onClick={() => change({ everyone: false })}>
                  Needs attention
                </button>
                <button type="button" class={`pe-preset${pick.everyone ? ' pe-preset-on' : ''}`} aria-pressed={pick.everyone} onClick={() => change({ everyone: true })}>
                  Every current resident
                </button>
              </div>
            </div>

            <p class="staff-muted hd-past-count" role="status">
              {shown.length === 0 ? 'Nobody needs attention here. Everything is current.' : `${shown.length} ${shown.length === 1 ? 'resident' : 'residents'}`}
            </p>
            {shown.length > 0 && (
              <div class="hd-table-wrap">
                <table class="hd-table">
                  <thead>
                    <tr>
                      <th scope="col">Resident</th>
                      {pick.part !== 'assessments' && <th scope="col">Service plan</th>}
                      {pick.part !== 'plans' && <th scope="col">Nursing assessment</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => {
                      const p = reviewText(r.plan)
                      const a = reviewText(r.assessment)
                      return (
                        <tr key={r.recordId}>
                          <td>
                            <Link href={r.href}>
                              {r.name}
                              {r.room ? ` · ${r.room}` : ''}
                            </Link>
                          </td>
                          {pick.part !== 'assessments' && (
                            <td>
                              <span class={`staff-chip ${chip(p.tone)}`}>{p.text}</span>
                            </td>
                          )}
                          {pick.part !== 'plans' && (
                            <td>
                              <span class={`staff-chip ${chip(a.tone)}`}>{a.text}</span>
                            </td>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p class="staff-muted hd-noprint">
              Staff certifications are on the <Link href="/reports/staff/certifications">Staff Certification Report</Link>. To update a plan or assessment, open the resident’s record.
            </p>
          </>
        )}
      </section>
    </div>
  )
}
