// Phase 3 of the resident record: About me, Immunizations, Insurance and Documents, the Timeline, and Recent changes.
// Every part says plainly what is NOT recorded (never a blank that could be mistaken for "all clear").

import { useEffect, useMemo, useState } from 'preact/hooks'
import { fetchHistories, fetchLifeFacts } from '../lib/residentLifeFacts.ts'
import type { LifeFacts } from '../lib/residentLifeFacts.ts'
import { changesFrom, coverageFrom, dailyRhythm, documentsFrom, FILTERS, filterTimeline, foodFrom, immunizationsFrom, interestsFrom, lifeStory, sortChanges, timelineFrom } from '../lib/residentLife.ts'
import type { ChangeLine, DocItem, TimelineEvent, TimelineFilter } from '../lib/residentLife.ts'
import type { CareFacts } from '../lib/residentCareFacts.ts'
import { Card, Pill, useToday } from './ResidentCare.tsx'
import { EDIT } from '../lib/editSpecs.ts'
import { jumpTo } from './ResidentBanner.tsx'

export interface Life {
  facts: LifeFacts | null
  problem: string | null
}

/** Loads the Phase 3 facts for one resident. `id` is the id the app routes by. */
export function useLife(id: string, rev = 0): Life {
  const [state, setState] = useState<Life>({ facts: null, problem: null })
  useEffect(() => {
    let live = true
    // A reload after an edit keeps what is on screen until the new facts arrive.
    if (rev === 0) setState({ facts: null, problem: null })
    fetchLifeFacts(id)
      .then((facts) => live && setState({ facts, problem: null }))
      .catch((e: unknown) => live && setState({ facts: null, problem: e instanceof Error ? e.message : String(e) }))
    return () => {
      live = false
    }
  }, [id, rev])
  return state
}

const Loading = ({ life }: { life: Life }) => (life.problem ? <p class="rb-problem">This could not be loaded: {life.problem}</p> : <p class="rb-loading">Loading…</p>)

const Empty = ({ children }: { children: preact.ComponentChildren }) => <p class="resident-record-empty">{children}</p>

function RowList({ rows }: { rows: Array<{ label: string; value: string }> }) {
  return (
    <ul class="rr-lines">
      {rows.map((r) => (
        <li key={r.label}>
          <span class="rr-sub">{r.label}</span>
          <span>{r.value}</span>
        </li>
      ))}
    </ul>
  )
}

// ---------- About me ----------

export function AboutMeSection({ life }: { life: Life }) {
  const f = life.facts
  const story = f ? lifeStory(f.bio, f.info) : []
  const rhythm = f ? dailyRhythm(f.bio, f.info) : []
  const interests = f ? interestsFrom(f.interests) : []
  const food = f ? foodFrom(f.food) : null
  const foodRows = food ? [...(food.diet ? [{ label: 'Diet', value: food.diet }] : []), ...(food.portion ? [{ label: 'Portion size', value: food.portion }] : []), ...(food.requests.length > 0 ? [{ label: 'Special requests', value: food.requests.join('; ') }] : []), ...food.likes] : []
  return (
    <section id="rr-about" class="rr-section" aria-label="About me">
      <h2>About me</h2>
      <div class="rr-grid">
        <Card title="My story">
          {!f ? (
            <Loading life={life} />
          ) : (
            <>
              {f.bio?.earlierPhotoUrl && <img class="rr-earlier" src={f.bio.earlierPhotoUrl} alt="An earlier photo of this resident" />}
              {story.length === 0 ? <Empty>No life story has been recorded yet (Resident Bio).</Empty> : <RowList rows={story} />}
            </>
          )}
        </Card>

        <Card title="My day and what matters to me">{!f ? <Loading life={life} /> : rhythm.length === 0 ? <Empty>No daily routine, faith or language preferences recorded.</Empty> : <RowList rows={rhythm} />}</Card>

        <Card title="What I enjoy">
          {!f ? (
            <Loading life={life} />
          ) : interests.length === 0 ? (
            <Empty>No activities or interests recorded.</Empty>
          ) : (
            <ul class="rr-lines">
              {interests.map((i, n) => (
                <li key={n}>
                  <span>
                    <strong>{i.item}</strong>
                    {i.importance ? ` · ${i.importance}` : ''}
                  </span>
                  {(i.frequency || i.needsHelp || i.withOthers) && (
                    <span class="rr-sub">{[i.frequency, i.needsHelp ? `needs help${i.help ? `: ${i.help}` : ''}` : '', i.withOthers ? 'likes company' : ''].filter(Boolean).join(' · ')}</span>
                  )}
                  {i.comments && <span class="rr-sub">{i.comments}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Food and drink">
          {!f ? (
            <Loading life={life} />
          ) : !food ? (
            <Empty>No Food and Beverage Preference List on file.</Empty>
          ) : (
            <>
              {food.allergies.length > 0 && (
                <p class="rr-line">
                  <strong>Cannot have:</strong> <Pill tone="high">{food.allergies.join(', ')}</Pill>
                </p>
              )}
              {foodRows.length === 0 ? <Empty>The list is on file but nothing is filled in.</Empty> : <RowList rows={foodRows} />}
            </>
          )}
        </Card>
      </div>
    </section>
  )
}

// ---------- Immunizations (in Health) ----------

export function ImmunizationsCard({ life, today }: { life: Life; today: string }) {
  const f = life.facts
  const items = f ? immunizationsFrom(f.immunizations, today) : []
  return (
    <div id="rr-immun">
      <Card title="Immunizations" edit={EDIT.immunizations} editLabel="Add or change">
        {!f ? (
          <Loading life={life} />
        ) : items.length === 0 ? (
          <Empty>No immunizations recorded.</Empty>
        ) : (
          <ul class="rr-lines">
            {items.map((i, n) => (
              <li key={n}>
                <span>
                  <strong>{i.name}</strong>
                  {i.dateText ? ` · ${i.dateText}` : ' · date not recorded'}
                  {i.url && (
                    <>
                      {' · '}
                      <a href={i.url} target="_blank" rel="noopener">
                        Open record
                      </a>
                    </>
                  )}
                </span>
                {i.notes && <span class="rr-sub">{i.notes}</span>}
                {i.status && (
                  <span class="rr-sub">
                    <Pill tone={i.status.tone}>{i.status.text}</Pill>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

// ---------- Insurance and documents (in Room, billing and records) ----------

function DocLink({ d }: { d: { title: string; url: string } }) {
  if (!d.url) return <span>no file attached yet</span>
  return (
    <a href={d.url} target="_blank" rel="noopener">
      Open
    </a>
  )
}

export function CoverageSection({ life, care }: { life: Life; care: { facts: CareFacts | null } }) {
  const f = life.facts
  const cover = f ? coverageFrom(f.insurance) : null
  const today = useToday()
  const docs = useMemo(() => {
    if (!f) return null
    const directives: DocItem[] = (care.facts?.directives ?? []).filter((d) => d.url).map((d) => ({ kind: 'Advance directive', title: `${d.type}${d.dated ? ` · dated ${d.dated}` : ''}`, date: null, url: d.url! }))
    return documentsFrom([...f.documents, ...directives], today)
  }, [f, care.facts, today])
  return (
    <section id="rr-coverage" class="rr-section" aria-label="Insurance and documents">
      <h2>Insurance and documents</h2>
      <div class="rr-grid">
        <Card title="Insurance" edit={EDIT.insurance} editLabel="Change insurance">
          {!f || !cover ? (
            <Loading life={life} />
          ) : (
            <>
              {cover.plans.length > 0 && (
                <ul class="rr-lines">
                  {cover.plans.map((p) => (
                    <li key={p.kind}>
                      <span>
                        <strong>{p.kind}:</strong> {p.company || 'Company not recorded'}
                      </span>
                      <span class="rr-sub">{[p.policy && `Policy ${p.policy}`, p.group && `Group ${p.group}`, p.effectiveText && `Effective ${p.effectiveText}`].filter(Boolean).join(' · ') || 'No policy, group or date recorded'}</span>
                      {p.cardUrl && (
                        <span class="rr-sub">
                          <a href={p.cardUrl} target="_blank" rel="noopener">
                            Open card
                          </a>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <ul class="rr-lines rr-top">
                <li>
                  <span class="rr-sub">Medicare number</span>
                  <span>{cover.medicare || <Pill tone="warn">Not recorded</Pill>}</span>
                </li>
                <li>
                  <span class="rr-sub">Medicaid number</span>
                  <span>{cover.medicaid || <Pill tone="warn">Not recorded</Pill>}</span>
                </li>
                {cover.rep && (
                  <li>
                    <span class="rr-sub">Insurance contact</span>
                    <span>{cover.rep}</span>
                  </li>
                )}
              </ul>
              {cover.gaps.map((g) => (
                <p key={g} class="rr-gap">
                  {g}
                </p>
              ))}
            </>
          )}
        </Card>

        <Card title="Documents" edit={EDIT.documents} editLabel="Add or change">
          {!docs ? (
            <Loading life={life} />
          ) : (
            <>
              {docs.docs.length === 0 ? (
                <Empty>No documents are attached to this resident’s records.</Empty>
              ) : (
                <ul class="rr-lines">
                  {docs.docs.map((d, n) => (
                    <li key={n}>
                      <span>
                        <strong>{d.kind}</strong>{d.title && d.title !== d.kind ? ` · ${d.title}` : ''}
                        {d.dateText ? ` · ${d.dateText}` : ''} · <DocLink d={d} />
                      </span>
                      {d.status && (
                        <span class="rr-sub">
                          <Pill tone={d.status.tone}>{d.status.text}</Pill>
                        </span>
                      )}
                      {d.notes && <span class="rr-sub">{d.notes}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {docs.missing.length > 0 && (
                <p class="rr-gap">
                  <strong>Not on file:</strong> {docs.missing.join(', ')}
                </p>
              )}
              <p class="rr-sub">Documents filed with an “Expires on” date are checked against today. Others are not tracked for expiry. Add or change lists a document and its dates; attach the file itself in BlueStep (Resident Documents).</p>
            </>
          )}
        </Card>
      </div>
    </section>
  )
}

// ---------- Timeline ----------

const KIND_TONE: Record<TimelineEvent['kind'], 'high' | 'warn' | 'ok' | 'info'> = {
  'Nursing note': 'info',
  'Shift note': 'info',
  Incident: 'high',
  Vitals: 'ok',
  Move: 'warn',
  Immunization: 'ok',
}

export function useTimeline(life: Life): TimelineEvent[] | null {
  return useMemo(() => (life.facts ? timelineFrom(life.facts.timeline) : null), [life.facts])
}

function EventRow({ e }: { e: TimelineEvent }) {
  return (
    <li class="rr-event">
      <span class="rr-event-when">{e.whenText}</span>
      <span>
        <Pill tone={KIND_TONE[e.kind]}>{e.kind}</Pill> <strong>{e.title}</strong>
      </span>
      {e.detail && <span class="rr-sub">{e.detail}</span>}
      <span class="rr-sub">{e.by ? `By ${e.by}` : 'Author not recorded'}</span>
    </li>
  )
}

const PAGE = 15

export function TimelineSection({ life, events }: { life: Life; events: TimelineEvent[] | null }) {
  const [filter, setFilter] = useState<TimelineFilter>('all')
  const [shown, setShown] = useState(PAGE)
  const list = useMemo(() => (events ? filterTimeline(events, filter) : []), [events, filter])
  return (
    <section id="rr-timeline" class="rr-section" aria-label="Timeline">
      <h2>Timeline</h2>
      <div class="rr-chips" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            class={filter === f.id ? 'rr-chip rr-chip-on' : 'rr-chip'}
            aria-pressed={filter === f.id}
            onClick={() => {
              setFilter(f.id)
              setShown(PAGE)
            }}
          >
            {f.label}
            {events ? ` (${filterTimeline(events, f.id).length})` : ''}
          </button>
        ))}
      </div>
      <div class="resident-record-card resident-record-section-card">
        {!events ? (
          <Loading life={life} />
        ) : list.length === 0 ? (
          <Empty>Nothing recorded here yet.</Empty>
        ) : (
          <>
            <ul class="rr-lines rr-events">
              {list.slice(0, shown).map((e, n) => (
                <EventRow key={n} e={e} />
              ))}
            </ul>
            {list.length > shown && (
              <p class="rr-more">
                <button type="button" onClick={() => setShown(shown + PAGE)}>
                  Show {Math.min(PAGE, list.length - shown)} more ({list.length - shown} older)
                </button>
              </p>
            )}
          </>
        )}
      </div>
    </section>
  )
}

/** The newest few events, on the Overview. */
export function LatestActivityCard({ life, events }: { life: Life; events: TimelineEvent[] | null }) {
  return (
    <section id="rr-latest" class="rr-section" aria-label="Latest activity">
      <h2>Latest activity</h2>
      <div class="resident-record-card resident-record-section-card">
        {!events ? (
          <Loading life={life} />
        ) : events.length === 0 ? (
          <Empty>No notes, incidents or vital signs are recorded for this resident.</Empty>
        ) : (
          <>
            <ul class="rr-lines rr-events">
              {events.slice(0, 5).map((e, n) => (
                <EventRow key={n} e={e} />
              ))}
            </ul>
            <p class="rr-more">
              <button type="button" onClick={() => jumpTo('timeline')}>
                See everything ({events.length})
              </button>
            </p>
          </>
        )}
      </div>
    </section>
  )
}

// ---------- Recent changes ----------

const CHANGES_PAGE = 10

export function ChangesSection({ life }: { life: Life }) {
  const [state, setState] = useState<{ status: 'idle' | 'loading' | 'ready' | 'error'; lines: ChangeLine[]; message: string }>({ status: 'idle', lines: [], message: '' })
  const [shown, setShown] = useState(CHANGES_PAGE)
  const entries = life.facts?.entries ?? []

  const load = () => {
    setState({ status: 'loading', lines: [], message: '' })
    fetchHistories(entries)
      .then((h) => setState({ status: 'ready', lines: sortChanges(h.flatMap((x) => changesFrom(x.form, x.nodes))), message: '' }))
      .catch((e: unknown) => setState({ status: 'error', lines: [], message: e instanceof Error ? e.message : String(e) }))
  }

  return (
    <section id="rr-changes" class="rr-section" aria-label="Recent changes">
      <h2>Recent changes</h2>
      <div class="resident-record-card resident-record-section-card">
        <p class="rr-sub">Who changed this resident’s About me, insurance, immunization, code status and care plan entries, and when. Notes, incidents and vitals show their author on the Timeline.</p>
        {state.status === 'idle' && (
          <p>
            <button type="button" class="rr-action" disabled={!life.facts} onClick={load}>
              Show recent changes
            </button>
          </p>
        )}
        {state.status === 'loading' && <p class="rb-loading">Loading…</p>}
        {state.status === 'error' && <p class="rb-problem">This could not be loaded: {state.message}</p>}
        {state.status === 'ready' &&
          (state.lines.length === 0 ? (
            <Empty>No saved changes are on record. Entries added before change tracking began have no history.</Empty>
          ) : (
            <>
              <ul class="rr-lines rr-events">
                {state.lines.slice(0, shown).map((c, n) => (
                  <li class="rr-event" key={n}>
                    <span class="rr-event-when">{c.whenText}</span>
                    <span>
                      <strong>{c.by}</strong> · {c.form} · {c.summary}
                    </span>
                    {c.details.map((d) => (
                      <span class="rr-sub" key={d}>
                        {d}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
              {state.lines.length > shown && (
                <p class="rr-more">
                  <button type="button" onClick={() => setShown(shown + CHANGES_PAGE)}>
                    Show {Math.min(CHANGES_PAGE, state.lines.length - shown)} more
                  </button>
                </p>
              )}
            </>
          ))}
      </div>
    </section>
  )
}
