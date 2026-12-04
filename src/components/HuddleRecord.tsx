// One whole huddle, read only: who led and came, what was on screen that morning, what was said, and the action items.
// Used for a finished huddle (today's page once it is finished, and every past day).

import type { ComponentChildren } from 'preact'
import { shortDay, STATUS_TEXT, itemStatus } from '../lib/huddle.ts'
import type { ActionItem, HuddleLog } from '../lib/huddle.ts'
import { parseSnapshot, timeOfDay } from '../lib/huddleRecord.ts'
import type { DayItems, HuddleSnapshot } from '../lib/huddleRecord.ts'
import '../pages/staff.css'
import '../pages/huddle.css'

/** A numbered agenda step. Shared by the live huddle page and the record, so they read the same. */
export function HuddleSection({ n, title, note, children }: { n: number; title: string; note?: string; children: ComponentChildren }) {
  return (
    <section class="staff-panel hd-section" aria-label={title}>
      <div class="staff-panel-head">
        <h2>
          <span class="hd-step">{n}</span>
          {title}
        </h2>
        {note && <span class="staff-count">{note}</span>}
      </div>
      {children}
    </section>
  )
}

export const longDay = (iso: string): string => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
}

const chipFor = (s: ReturnType<typeof itemStatus>): string => (s === 'overdue' ? 'staff-chip-high' : s === 'today' ? 'staff-chip-warn' : s === 'done' ? 'staff-chip-ok' : 'staff-chip-info')

const NotSaved = () => <p class="staff-muted">This part was not saved with this huddle.</p>

const Text = ({ value, empty }: { value: string; empty: string }) => (value.trim() ? <p class="hd-record-text">{value}</p> : <p class="staff-muted">{empty}</p>)

/** An item as it stands now: open, overdue, or done and when. */
function RecordItem({ a, today }: { a: ActionItem; today: string }) {
  const status = itemStatus(a, today)
  return (
    <li class={`hd-item${a.done ? ' hd-item-done' : ''}`}>
      <div class="hd-item-main">
        <span class="hd-item-text">{a.item}</span>
        <span class="staff-muted hd-item-meta">
          {[a.owner, a.due ? `due ${shortDay(a.due)}` : '', a.about].filter(Boolean).join(' · ')}
          {a.done && a.doneOn ? ` · done ${shortDay(a.doneOn)}` : ''}
        </span>
        {a.details && <span class="hd-item-details">{a.details}</span>}
      </div>
      <span class={`staff-chip ${chipFor(status)}`}>{STATUS_TEXT[status]}</span>
    </li>
  )
}

function Meds({ s }: { s: NonNullable<HuddleSnapshot['meds']> }) {
  if (s.doses === 0) return <p class="staff-muted">No scheduled doses were found for {shortDay(s.day)}.</p>
  return (
    <div>
      <p>
        <strong>{s.given}</strong> of <strong>{s.doses}</strong> scheduled doses charted as given on {shortDay(s.day)}.{' '}
        {s.followUp === 0 ? <span class="staff-chip staff-chip-ok">Nothing to follow up</span> : <span class="staff-chip staff-chip-warn">{s.followUp} to follow up</span>}
      </p>
      {s.groups.length > 0 && (
        <ul class="hd-list">
          {s.groups.map((g, i) => (
            <li key={i}>
              <span class={`staff-chip ${g.what === 'Not charted' ? 'staff-chip-high' : 'staff-chip-warn'}`}>{g.what}</span> {g.resident}
              {g.room ? ` · room ${g.room}` : ''} · {g.count} {g.count === 1 ? 'dose' : 'doses'}
              <span class="staff-muted"> · {g.medications.slice(0, 3).join(', ')}{g.medications.length > 3 ? `, +${g.medications.length - 3} more` : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function HuddleRecord({ log, items, today, itemsProblem }: { log: HuddleLog; items: DayItems | null; today: string; itemsProblem?: string | null }) {
  const snap = parseSnapshot(log.snapshot)
  const finished = !!log.finishedAt
  return (
    <div class="hd-record">
      <section class="staff-panel hd-record-head" aria-label="Huddle summary">
        <div class="staff-panel-head">
          <h2>{longDay(log.date)}</h2>
          {finished ? <span class="staff-chip staff-chip-ok">Finished {timeOfDay(log.finishedAt)} · locked</span> : <span class="staff-chip staff-chip-warn">Not finished: draft notes only</span>}
        </div>
        <dl class="staff-kv">
          <dt>Led by</dt>
          <dd>{log.ledBy || '—'}</dd>
          <dt>Who attended</dt>
          <dd>{log.attendees || '—'}</dd>
        </dl>
        {!finished && <p class="staff-muted">This huddle was never finished, so the day’s numbers were not saved.</p>}
        <p class="pe-readonly" role="status">
          Read only. A saved huddle cannot be changed.
        </p>
      </section>

      <HuddleSection n={1} title="Earlier action items" note="What was open at the start of this huddle">
        {!snap || snap.carried === null ? <NotSaved /> : snap.carried.length === 0 ? <p class="staff-muted">Nothing was carried over.</p> : (
          <ul class="hd-items">
            {snap.carried.map((c, i) => (
              <li key={i} class="hd-item">
                <div class="hd-item-main">
                  <span class="hd-item-text">{c.item}</span>
                  <span class="staff-muted hd-item-meta">{[c.owner, c.due ? `due ${shortDay(c.due)}` : '', c.raised ? `raised ${shortDay(c.raised)}` : ''].filter(Boolean).join(' · ')}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </HuddleSection>

      <HuddleSection n={2} title="The last 24 hours">
        <div class="hd-cols">
          <div>
            <h3>Medication pass</h3>
            {snap?.meds ? <Meds s={snap.meds} /> : <NotSaved />}
          </div>
          <div>
            <h3>Residents to watch</h3>
            {!snap || snap.watch === null ? <NotSaved /> : snap.watch.length === 0 ? <p class="staff-muted">No resident had an active warning.</p> : (
              <ul class="hd-list">
                {snap.watch.map((r, i) => (
                  <li key={i}>
                    {r.name} · room {r.room}
                    <span class="staff-muted"> · {r.signals.slice(0, 2).join('; ')}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </HuddleSection>

      <HuddleSection n={3} title="Today" note={shortDay(log.date)}>
        <div class="hd-cols">
          <div>
            <h3>Staffing by shift</h3>
            {snap?.staffing ? (
              <div>
                {snap.staffing.shifts.length === 0 ? <p class="staff-muted">No shifts were set up.</p> : (
                  <ul class="hd-list">
                    {snap.staffing.shifts.map((s, i) => (
                      <li key={i}>
                        <strong>{s.shift}</strong> {s.time && <span class="staff-muted">({s.time})</span>} · {s.scheduled} of {s.required} <span class="staff-chip staff-chip-info">{s.status}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <p class="staff-muted">
                  {snap.staffing.callOffs} {snap.staffing.callOffs === 1 ? 'call-off' : 'call-offs'} · {snap.staffing.certsExpiring} {snap.staffing.certsExpiring === 1 ? 'credential expires' : 'credentials expire'} within 30 days
                </p>
              </div>
            ) : <NotSaved />}
          </div>
          <div>
            <h3>Census and rooms</h3>
            {snap?.census ? (
              <div>
                <p>
                  <strong>{snap.census.occupied}</strong> of <strong>{snap.census.counted}</strong> units occupied · <strong>{snap.census.openBeds}</strong> open {snap.census.openBeds === 1 ? 'bed' : 'beds'}
                </p>
                {snap.census.offline.length === 0 ? <p class="staff-muted">Every room was counted.</p> : (
                  <ul class="hd-list">
                    {snap.census.offline.map((o, i) => (
                      <li key={i}>
                        Room {o.room} was out of the count{o.reason ? `: ${o.reason}` : ''}
                        {o.expectedBack ? ` · back ${shortDay(o.expectedBack)}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : <NotSaved />}
          </div>
        </div>
      </HuddleSection>

      <HuddleSection n={4} title="Staff input and announcements">
        <Text value={log.staffInput} empty="Nothing was recorded." />
      </HuddleSection>

      <HuddleSection n={5} title="Action items from this huddle" note="Status shown as it is today">
        {itemsProblem ? (
          <p class="staff-error">Could not load the action items: {itemsProblem}</p>
        ) : !items ? (
          <p class="staff-muted">Loading action items…</p>
        ) : (
          <>
            {items.raised.length === 0 ? <p class="staff-muted">No action items were raised.</p> : (
              <ul class="hd-items">
                {items.raised.map((a) => (
                  <RecordItem key={a.id} a={a} today={today} />
                ))}
              </ul>
            )}
            {items.closedEarlier.length > 0 && (
              <>
                <h3>Earlier items closed on this day</h3>
                <ul class="hd-items">
                  {items.closedEarlier.map((a) => (
                    <RecordItem key={a.id} a={a} today={today} />
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </HuddleSection>

      <HuddleSection n={6} title="Notes and wrap-up">
        <Text value={log.notes} empty="No notes were taken." />
      </HuddleSection>
    </div>
  )
}
