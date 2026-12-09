// People and legal, Care plan and Safety: the Phase 2 sections of a resident's record.
// Every section says plainly what is NOT recorded (never a blank that could be mistaken for "all clear").

import { useEffect, useMemo, useState } from 'preact/hooks'
import { resolveRecordId } from '../lib/entries/entryData.ts'
import { fetchCareFacts } from '../lib/residentCareFacts.ts'
import type { CareFacts } from '../lib/residentCareFacts.ts'
import { behaviorSummary, groupByRole, interventionsToWatch, missingRoles, recentIncidents, reviewStatus, wanderingText } from '../lib/residentCare.ts'
import type { ResidentFacts } from '../lib/residentFacts.ts'
import type { ResidentProfile } from '../lib/residentProfile.ts'
import { toIso } from '../lib/roomRules.ts'
import { parseDay } from '../lib/reports/reportLogic.ts'
import { EDIT } from '../lib/editSpecs.ts'
import type { EditSpec } from '../lib/recordEdit.ts'
import { EditableCard } from './RecordEditor.tsx'

export interface Care {
  facts: CareFacts | null
  problem: string | null
}

/** Loads the care facts for one resident. `id` is the id the app routes by. */
export function useCare(id: string, rev = 0): Care {
  const [state, setState] = useState<Care>({ facts: null, problem: null })
  useEffect(() => {
    let live = true
    // A reload after an edit keeps what is on screen until the new facts arrive.
    if (rev === 0) setState({ facts: null, problem: null })
    resolveRecordId(id)
      .then((recordId) => fetchCareFacts(id, recordId))
      .then((facts) => live && setState({ facts, problem: null }))
      .catch((e: unknown) => live && setState({ facts: null, problem: e instanceof Error ? e.message : String(e) }))
    return () => {
      live = false
    }
  }, [id, rev])
  return state
}

const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)
const longDate = (s: string | null): string => {
  const d = parseDay(s)
  return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''
}

export function Pill({ tone, children }: { tone: 'high' | 'warn' | 'ok' | 'info'; children: preact.ComponentChildren }) {
  return <span class={`rr-pill rr-pill-${tone}`}>{children}</span>
}

export function Card({ title, edit, editLabel, children }: { title: string; edit?: EditSpec; editLabel?: string; children: preact.ComponentChildren }) {
  return (
    <EditableCard title={title} spec={edit} label={editLabel}>
      {children}
    </EditableCard>
  )
}

const Loading = ({ care }: { care: Care }) => (care.problem ? <p class="rb-problem">This could not be loaded: {care.problem}</p> : <p class="rb-loading">Loading…</p>)

// ---------- People and legal ----------

export function PeopleLegalSection({ care, facts, profile, extra }: { care: Care; facts: ResidentFacts | null; profile: ResidentProfile; extra?: preact.ComponentChildren }) {
  const groups = useMemo(() => groupByRole(profile.contacts), [profile])
  const gaps = missingRoles(groups)
  const code = facts?.codeStatus
  return (
    <section id="rr-people" class="rr-section" aria-label="People and legal">
      <h2>People and legal</h2>
      <div class="rr-grid">
        <Card title="Who to call, and for what" edit={EDIT.contacts} editLabel="Add or change">
          {gaps.length > 0 && (
            <p class="rr-gap">
              <strong>Not recorded:</strong> {gaps.join(', ')}
            </p>
          )}
          {groups.length === 0 ? (
            <p class="resident-record-empty">No contacts recorded.</p>
          ) : (
            groups.map((g) => (
              <div class="rr-role" key={g.role}>
                <h4>{g.role}</h4>
                <ul class="rr-lines">
                  {g.people.map((p, i) => (
                    <li key={i}>
                      <span>
                        <strong>{p.name}</strong>
                        {p.relationship ? ` · ${p.relationship}` : ''}
                      </span>
                      {p.phones.map((ph) => (
                        <span class="rr-sub" key={ph}>
                          {ph}
                        </span>
                      ))}
                      {p.email && <span class="rr-sub">{p.email}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </Card>

        <Card title="Code status and advance directives" edit={EDIT.codeStatus} editLabel="Change code status">
          <p class="rr-line">
            <strong>Code status:</strong>{' '}
            {code ? <Pill tone={code.standsOut ? 'high' : 'info'}>{code.text}</Pill> : <Pill tone="warn">Not recorded</Pill>}
          </p>
          {!care.facts ? (
            <Loading care={care} />
          ) : care.facts.directives.length === 0 ? (
            <p class="resident-record-empty">No advance directive documents recorded.</p>
          ) : (
            <ul class="rr-lines">
              {care.facts.directives.map((d, i) => (
                <li key={i}>
                  <span>
                    <strong>{d.type}</strong>
                    {d.dated ? ` · dated ${d.dated}` : ''}
                    {d.url && (
                      <>
                        {' · '}
                        <a href={d.url} target="_blank" rel="noopener">
                          Open document
                        </a>
                      </>
                    )}
                  </span>
                  {d.gaps.length > 0 && <span class="rr-sub rr-gap">{d.gaps.join(' · ')}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        {extra}
      </div>
    </section>
  )
}

// ---------- Care plan ----------

const TASKS_SHOWN = 10

export function CarePlanSection({ care, today }: { care: Care; today: string }) {
  const [all, setAll] = useState(false)
  const f = care.facts
  const review = f?.plan ? reviewStatus(f.plan.nextReview, today) : null
  const tasks = f?.tasks ?? []
  return (
    <section id="rr-care" class="rr-section" aria-label="Care plan">
      <h2>Care plan</h2>
      <div class="rr-grid">
        <Card title="Service plan">
          {!f ? (
            <Loading care={care} />
          ) : !f.plan ? (
            <p class="rr-gap">
              <Pill tone="warn">No service plan on file</Pill>
            </p>
          ) : (
            <>
              <ul class="rr-lines">
                <li>
                  <span>
                    <strong>Plan made:</strong> {longDate(f.plan.planDate) || 'date not recorded'}
                  </span>
                </li>
                <li>{review && <Pill tone={review.tone}>{review.text}</Pill>}</li>
                <li class="rr-sub">{f.plan.count} {f.plan.count === 1 ? 'plan' : 'plans'} on file. Past plans are under Past entries.</li>
              </ul>
            </>
          )}
        </Card>

        <Card title="Care tasks and the help needed">
          {!f ? (
            <Loading care={care} />
          ) : tasks.length === 0 ? (
            <p class="resident-record-empty">No care tasks are scheduled for this resident.</p>
          ) : (
            <>
              <ul class="rr-lines">
                {(all ? tasks : tasks.slice(0, TASKS_SHOWN)).map((t, i) => (
                  <li key={i}>
                    <span>
                      <strong>{t.service}</strong>
                      {t.assistance ? ` · ${t.assistance}` : ' · help level not recorded'}
                    </span>
                    {t.category && <span class="rr-sub">{t.category}</span>}
                  </li>
                ))}
              </ul>
              {tasks.length > TASKS_SHOWN && (
                <p class="rr-more">
                  <button type="button" onClick={() => setAll(!all)}>
                    {all ? 'Show fewer' : `${tasks.length - TASKS_SHOWN} more…`}
                  </button>
                </p>
              )}
              <p class="rr-sub">Taken from the care schedule the plan generated. Most hands-on first.</p>
            </>
          )}
        </Card>
      </div>
    </section>
  )
}

// ---------- Safety ----------

export function SafetySection({ care, facts, today }: { care: Care; facts: ResidentFacts | null; today: string }) {
  const f = care.facts
  const fall = facts?.fall ?? null
  const watch = f ? interventionsToWatch(f.fallInterventions) : []
  const behaviors = f ? behaviorSummary(f.behaviors, today) : null
  const incidents = f ? recentIncidents(f.incidents, today) : []
  const wander = f ? wanderingText(f.wandering) : null
  return (
    <section id="rr-safety" class="rr-section" aria-label="Safety">
      <h2>Safety</h2>
      <div class="rr-grid">
        <Card title="Falls">
          {!facts ? (
            <p class="rb-loading">Loading…</p>
          ) : (
            <ul class="rr-lines">
              <li>
                {fall && (fall.level || fall.score !== null) ? (
                  <span>
                    <strong>Fall risk:</strong> {fall.level ?? `Score ${fall.score}`}
                    {fall.assessedOn ? ` · assessed ${longDate(fall.assessedOn)}` : ''}
                  </span>
                ) : (
                  <Pill tone="warn">No Fall Risk Assessment on file</Pill>
                )}
              </li>
              <li>
                <span>
                  <strong>Falls in the last 120 days:</strong> {fall?.recentFalls ?? 0}
                  {fall?.lastFallOn ? ` · latest ${fall.lastFallOn}` : ''}
                </span>
              </li>
              {f &&
                (f.fallInterventions.length === 0 ? (
                  <li class="rr-sub">No fall interventions recorded.</li>
                ) : watch.length === 0 ? (
                  <li class="rr-sub">{f.fallInterventions.length} fall {f.fallInterventions.length === 1 ? 'intervention' : 'interventions'} recorded; none flagged for follow-up.</li>
                ) : (
                  watch.map((w, i) => (
                    <li key={i}>
                      <span>
                        <strong>{short(w.intervention || 'Fall intervention', 90)}</strong>
                      </span>
                      <span class="rr-sub">
                        {[w.followUpRequired ? 'Follow-up required' : '', w.effective === false ? 'Marked not effective' : '', w.initiated ? `started ${longDate(w.initiated)}` : ''].filter(Boolean).join(' · ')}
                      </span>
                    </li>
                  ))
                ))}
            </ul>
          )}
        </Card>

        <Card title="Incidents, last 90 days">
          {!f ? (
            <Loading care={care} />
          ) : incidents.length === 0 ? (
            <p class="resident-record-empty">No incidents in the last 90 days.</p>
          ) : (
            <ul class="rr-lines">
              {incidents.slice(0, 5).map((x, i) => (
                <li key={i}>
                  <span>
                    <strong>{x.types.join(', ') || 'Incident'}</strong> · {x.when}
                  </span>
                  {x.description && <span class="rr-sub">{short(x.description, 140)}</span>}
                  <span class={`rr-sub${x.familyNotified ? '' : ' rr-gap'}`}>{x.familyLine}</span>
                </li>
              ))}
              {incidents.length > 5 && <li class="rr-sub">{incidents.length - 5} more are under Past entries.</li>}
            </ul>
          )}
        </Card>

        <Card title="Behaviors">
          {!behaviors ? (
            <Loading care={care} />
          ) : behaviors.active.length === 0 ? (
            <p class="resident-record-empty">
              No behavior plans in use{behaviors.discontinuedCount > 0 ? ` (${behaviors.discontinuedCount} discontinued)` : ''}.
            </p>
          ) : (
            <>
              <ul class="rr-lines">
                {behaviors.active.map((b, i) => (
                  <li key={i}>
                    <span>
                      <strong>{b.behavior || 'Behavior (not named)'}</strong>
                    </span>
                    {b.details && <span class="rr-sub">{short(b.details, 140)}</span>}
                    <span class="rr-sub">
                      <Pill tone={b.review.tone}>{b.review.text}</Pill>
                    </span>
                  </li>
                ))}
              </ul>
              {behaviors.discontinuedCount > 0 && <p class="rr-sub">{behaviors.discontinuedCount} discontinued, not shown.</p>}
            </>
          )}
        </Card>

        <Card title="Wandering and smoking">
          {!f || !wander ? (
            <Loading care={care} />
          ) : (
            <ul class="rr-lines">
              <li>
                <strong>Wandering:</strong> <Pill tone={wander.tone}>{wander.text}</Pill>
              </li>
              <li>
                <strong>Smoking safety:</strong>{' '}
                {f.smoking ? (
                  <Pill tone={f.smoking.smokesSafely === true ? 'ok' : 'warn'}>
                    {f.smoking.smokesSafely === true ? 'Evaluated: smokes safely' : 'Evaluated: not marked as smoking safely'}
                    {f.smoking.evaluatedOn ? ` (${longDate(f.smoking.evaluatedOn)})` : ''}
                  </Pill>
                ) : (
                  <span>No smoking safety evaluation on file</span>
                )}
              </li>
            </ul>
          )}
        </Card>
      </div>
    </section>
  )
}

/** The date used for "today" on the page. */
export const useToday = (): string => useMemo(() => toIso(new Date()), [])
