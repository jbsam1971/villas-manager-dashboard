import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import type { ComponentChildren } from 'preact'
import { HuddleRecord, HuddleSection } from '../components/HuddleRecord.tsx'
import {
  ABOUT_CHOICES,
  addActionItem,
  BLANK_ITEM,
  BLANK_NOTES,
  carriedOver,
  countItems,
  dayBefore,
  fetchActionItems,
  fetchHuddleLogs,
  groupProblems,
  itemStatus,
  logForDay,
  medPassSummary,
  raisedToday,
  saveHuddleNotes,
  setItemDone,
  shortDay,
  sortItems,
  STATUS_TEXT,
  validateItem,
  validateNotes,
} from '../lib/huddle.ts'
import type { ActionItem, HuddleLog, HuddleNotes, ItemErrors, MedPassSummary, NewItem, NotesErrors } from '../lib/huddle.ts'
import { buildSnapshot, dayItems, snapshotText } from '../lib/huddleRecord.ts'
import { fetchMarEntries } from '../lib/reports/marReportData.ts'
import { fetchRooms } from '../lib/rooms.ts'
import type { Room } from '../lib/rooms.ts'
import { fetchResidentsToWatch } from '../lib/residentWarnings.ts'
import type { ResidentToWatch } from '../lib/residentWarnings.ts'
import { fetchScheduleData } from '../lib/scheduleData.ts'
import { buildStaffingToday } from '../lib/scheduling/today.ts'
import type { StaffingToday } from '../lib/scheduling/today.ts'
import { toIso } from '../lib/roomRules.ts'
import { GqlError } from '../lib/gql.ts'
import { fetchIncidents } from '../lib/incidentData.ts'
import { incidentsHref, inRange, isFall, newestFirst, openTooLong, stateReportsDue, statusOf, typeText, whenText } from '../lib/incidents.ts'
import type { Incident } from '../lib/incidents.ts'
import { fetchCommunitySettings, stateHours } from '../lib/communitySettings.ts'
import { fetchTransfers } from '../lib/transferData.ts'
import { daysOut, outcomeText, stillOut, transfersHref, transfersInRange } from '../lib/transfers.ts'
import type { Transfer } from '../lib/transfers.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './staff.css'
import './huddle.css'

/** The huddle is meant to take about ten minutes. */
const TARGET_SECONDS = 10 * 60

type Load<T> = { status: 'loading' } | { status: 'error'; message: string; code?: string } | { status: 'ready'; value: T }

const failure = (err: unknown): { status: 'error'; message: string; code?: string } => ({ status: 'error', message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })

/** Runs a loader once when the page opens and keeps its state. */
function useLoad<T>(load: () => Promise<T>): Load<T> {
  const [state, setState] = useState<Load<T>>({ status: 'loading' })
  useEffect(() => {
    let cancelled = false
    load()
      .then((value) => !cancelled && setState({ status: 'ready', value }))
      .catch((err: unknown) => !cancelled && setState(failure(err)))
    return () => {
      cancelled = true
    }
  }, [])
  return state
}

function Problem({ state, what }: { state: { message: string; code?: string }; what: string }) {
  return state.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load {what}: {state.message}</p>
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

const chipFor = (s: ReturnType<typeof itemStatus>): string => (s === 'overdue' ? 'staff-chip-high' : s === 'today' ? 'staff-chip-warn' : s === 'done' ? 'staff-chip-ok' : 'staff-chip-info')

/** One action item: the checkbox that marks it done, what it is, who owns it and when it is due. */
function ItemRow({ a, today, busy, onToggle }: { a: ActionItem; today: string; busy: boolean; onToggle: (a: ActionItem) => void }) {
  const status = itemStatus(a, today)
  return (
    <li class={`hd-item${a.done ? ' hd-item-done' : ''}`}>
      <label class="hd-check">
        <input type="checkbox" checked={a.done} disabled={busy} onChange={() => onToggle(a)} aria-label={`${a.item}: mark ${a.done ? 'not done' : 'done'}`} />
      </label>
      <div class="hd-item-main">
        <span class="hd-item-text">{a.item}</span>
        <span class="staff-muted hd-item-meta">
          {a.owner}
          {a.due ? ` · due ${shortDay(a.due)}` : ''}
          {a.raised ? ` · raised ${shortDay(a.raised)}` : ''}
          {a.about ? ` · ${a.about}` : ''}
        </span>
        {a.details && <span class="hd-item-details">{a.details}</span>}
      </div>
      <span class={`staff-chip ${chipFor(status)}`}>{STATUS_TEXT[status]}</span>
    </li>
  )
}

function ItemForm({ today, onAdd }: { today: string; onAdd: (n: NewItem) => Promise<void> }) {
  const tomorrow = useMemo(() => {
    const [y, m, d] = today.split('-').map(Number)
    return toIso(new Date(y, m - 1, d + 1))
  }, [today])
  const [form, setForm] = useState<NewItem>({ ...BLANK_ITEM, due: tomorrow })
  const [errors, setErrors] = useState<ItemErrors>({})
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const set = <K extends keyof NewItem>(k: K, v: NewItem[K]) => setForm((f) => ({ ...f, [k]: v }))

  const submit = async (e: Event) => {
    e.preventDefault()
    const found = validateItem(form, today)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    setProblem(null)
    try {
      await onAdd(form)
      setForm({ ...BLANK_ITEM, due: tomorrow, about: form.about })
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form class="hd-form" onSubmit={submit} noValidate>
      <label class="add-field hd-wide">
        <span class="staff-lbl">What needs to be done?</span>
        <input type="text" value={form.item} maxLength={220} onInput={(e) => set('item', (e.target as HTMLInputElement).value)} />
        {errors.item && <span class="add-error">{errors.item}</span>}
      </label>
      <label class="add-field">
        <span class="staff-lbl">Owner</span>
        <input type="text" value={form.owner} maxLength={70} placeholder="Who will do it" onInput={(e) => set('owner', (e.target as HTMLInputElement).value)} />
        {errors.owner && <span class="add-error">{errors.owner}</span>}
      </label>
      <label class="add-field">
        <span class="staff-lbl">Due date</span>
        <input type="date" value={form.due} min={today} onInput={(e) => set('due', (e.target as HTMLInputElement).value)} />
        {errors.due && <span class="add-error">{errors.due}</span>}
      </label>
      <label class="add-field">
        <span class="staff-lbl">Raised about</span>
        <select value={form.about} onChange={(e) => set('about', (e.target as HTMLSelectElement).value)}>
          {ABOUT_CHOICES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      <label class="add-field hd-wide">
        <span class="staff-lbl">Details (optional)</span>
        <textarea value={form.details} rows={2} onInput={(e) => set('details', (e.target as HTMLTextAreaElement).value)} />
        {errors.details && <span class="add-error">{errors.details}</span>}
      </label>
      {problem && <p class="staff-error hd-wide">Could not add it: {problem}</p>}
      <div class="hd-wide">
        <button type="submit" class="staff-button staff-button-primary" disabled={busy}>
          {busy ? 'Adding…' : 'Add action item'}
        </button>
      </div>
    </form>
  )
}

function MedPass({ state, day }: { state: Load<MedPassSummary>; day: string }) {
  if (state.status === 'loading') return <p class="staff-muted">Loading yesterday’s medication pass…</p>
  if (state.status === 'error') return <Problem state={state} what="the medication pass" />
  const s = state.value
  const groups = groupProblems(s.problems)
  if (s.doses === 0) return <p class="staff-muted">No scheduled doses were found for {shortDay(day)}.</p>
  return (
    <div>
      <p>
        <strong>{s.given}</strong> of <strong>{s.doses}</strong> scheduled doses charted as given on {shortDay(day)}.{' '}
        {s.problems.length === 0 ? <span class="staff-chip staff-chip-ok">Nothing to follow up</span> : <span class="staff-chip staff-chip-warn">{s.problems.length} to follow up</span>}
      </p>
      {groups.length > 0 && (
        <ul class="hd-list">
          {groups.slice(0, 10).map((g) => (
            <li key={`${g.resident}|${g.room}|${g.what}`}>
              <span class={`staff-chip ${g.what === 'Not charted' ? 'staff-chip-high' : 'staff-chip-warn'}`}>{g.what}</span> {g.resident}
              {g.room ? ` · room ${g.room}` : ''} · {g.count} {g.count === 1 ? 'dose' : 'doses'}
              <span class="staff-muted"> · {g.medications.slice(0, 3).join(', ')}{g.medications.length > 3 ? `, +${g.medications.length - 3} more` : ''}</span>
            </li>
          ))}
          {groups.length > 10 && (
            <li class="staff-muted">
              and {groups.length - 10} more. <Link href="/mar">Open the medication pass</Link>.
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

function Field({ label, error, wide, children }: { label: string; error?: string; wide?: boolean; children: ComponentChildren }) {
  return (
    <label class={`add-field${wide ? ' hd-wide' : ''}`}>
      <span class="staff-lbl">{label}</span>
      {children}
      {error && <span class="add-error">{error}</span>}
    </label>
  )
}

/** The Morning Huddle: one page, the same agenda every day, live numbers on screen, action items that carry over until they are done.
 *  "Finish huddle" locks the day's record and saves a copy of the numbers on screen, so it can be read in full later. */
export function Huddle() {
  const today = useMemo(() => toIso(new Date()), [])
  const yesterday = dayBefore(today)
  const todayLabel = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })

  const saved = useLoad(async () => {
    const [items, logs] = await Promise.all([fetchActionItems(), fetchHuddleLogs()])
    return { items, logs }
  })
  const watch = useLoad<ResidentToWatch[]>(fetchResidentsToWatch)
  const rooms = useLoad<Room[]>(fetchRooms)
  const incidents = useLoad<{ list: Incident[]; hours: number }>(async () => {
    const [list, settings] = await Promise.all([fetchIncidents(), fetchCommunitySettings().catch(() => null)])
    return { list, hours: settings ? stateHours(settings.values) : 24 }
  })
  const transfers = useLoad<Transfer[]>(fetchTransfers)
  const meds = useLoad<MedPassSummary>(async () => medPassSummary(await fetchMarEntries(yesterday, yesterday)))
  const staffing = useLoad<StaffingToday>(async () => {
    const d = await fetchScheduleData()
    return buildStaffingToday({ today, shifts: d.shifts, employees: d.employees, rules: d.rules, census: d.census, credentials: d.credentials })
  })

  const [items, setItems] = useState<ActionItem[]>([])
  const [logs, setLogs] = useState<HuddleLog[]>([])
  useEffect(() => {
    if (saved.status === 'ready') {
      setItems(saved.value.items)
      setLogs(saved.value.logs)
    }
  }, [saved.status])

  const [busyId, setBusyId] = useState<string | null>(null)
  const [itemProblem, setItemProblem] = useState<string | null>(null)
  const toggle = async (a: ActionItem) => {
    setBusyId(a.id)
    setItemProblem(null)
    try {
      const next = await setItemDone(a, !a.done, today)
      setItems((all) => all.map((x) => (x.id === a.id ? next : x)))
    } catch (err) {
      const changed = err instanceof GqlError && err.code === 'CONCURRENT_MODIFICATION'
      setItemProblem(changed ? 'Someone else changed that item a moment ago. Reload the page to see the latest, then try again.' : err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }
  const add = async (n: NewItem) => {
    const a = await addActionItem(n, today)
    setItems((all) => [...all, a])
  }

  // ---- the day's notes
  const todays = logForDay(logs, today)
  const finished = !!todays?.finishedAt
  const [notes, setNotes] = useState<HuddleNotes>(BLANK_NOTES)
  const [notesLoaded, setNotesLoaded] = useState(false)
  const [notesErrors, setNotesErrors] = useState<NotesErrors>({})
  const [notesBusy, setNotesBusy] = useState(false)
  const [notesMsg, setNotesMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirming, setConfirming] = useState(false)
  useEffect(() => {
    if (saved.status !== 'ready' || notesLoaded) return
    const l = logForDay(saved.value.logs, today)
    if (l) setNotes({ ledBy: l.ledBy, attendees: l.attendees, staffInput: l.staffInput, notes: l.notes })
    setNotesLoaded(true)
  }, [saved.status])
  const setN = <K extends keyof HuddleNotes>(k: K, v: string) => {
    setNotes((n) => ({ ...n, [k]: v }))
    setNotesMsg(null)
    setConfirming(false)
  }

  const counts = useMemo(() => countItems(items, today), [items, today])
  const carry = useMemo(() => carriedOver(items, today), [items, today])
  const fresh = useMemo(() => sortItems(raisedToday(items, today), today), [items, today])

  const counted = rooms.status === 'ready' ? rooms.value.filter((r) => r.countsInCensus) : []
  const occupiedUnits = counted.filter((r) => r.residentTopIds.length > 0).length
  const openBeds = counted.reduce((s, r) => s + (r.openBeds ?? 0), 0)
  const outOfCount = rooms.status === 'ready' ? rooms.value.filter((r) => !r.countsInCensus) : []
  const backSoon = outOfCount.filter((r) => r.outOfCountExpectedBack && r.outOfCountExpectedBack <= today)

  /** A copy of what is on screen, kept with the huddle. A part that never loaded is saved as "not saved", never guessed. */
  const takeSnapshot = () =>
    buildSnapshot({
      carried: saved.status === 'ready' ? carry.map((a) => ({ item: a.item, owner: a.owner, due: a.due, raised: a.raised })) : null,
      meds:
        meds.status === 'ready'
          ? { day: yesterday, doses: meds.value.doses, given: meds.value.given, followUp: meds.value.problems.length, groups: groupProblems(meds.value.problems).map((g) => ({ resident: g.resident, room: g.room ?? '', what: g.what, count: g.count, medications: g.medications })) }
          : null,
      watch: watch.status === 'ready' ? watch.value.map((r) => ({ name: r.name, room: r.room, signals: r.signals })) : null,
      staffing:
        staffing.status === 'ready'
          ? { shifts: staffing.value.shifts.map((s) => ({ shift: s.shift, time: s.time, scheduled: s.scheduled, required: s.required, status: s.status })), callOffs: staffing.value.callOffsToday, certsExpiring: staffing.value.certsExpiringIn30Days }
          : null,
      census:
        rooms.status === 'ready'
          ? { occupied: occupiedUnits, counted: counted.length, openBeds, offline: outOfCount.map((r) => ({ room: r.roomName, reason: r.outOfCountReason ?? '', expectedBack: r.outOfCountExpectedBack ?? '' })) }
          : null,
    })

  const save = async (finish: boolean) => {
    const found = validateNotes(notes)
    setNotesErrors(found)
    if (Object.keys(found).length > 0) {
      setConfirming(false)
      return
    }
    setNotesBusy(true)
    setNotesMsg(null)
    try {
      const log = await saveHuddleNotes(todays, today, notes, finish ? new Date() : undefined, finish ? snapshotText(takeSnapshot()) : undefined)
      setLogs((all) => [...all.filter((l) => l.id !== log.id), log])
      setNotesMsg({ ok: true, text: finish ? 'Huddle finished and saved.' : 'Draft saved.' })
      setConfirming(false)
      if (finish) setTimer((t) => ({ ...t, running: false }))
    } catch (err) {
      const changed = err instanceof GqlError && err.code === 'CONCURRENT_MODIFICATION'
      setNotesMsg({ ok: false, text: changed ? 'Someone else saved today’s notes a moment ago. Reload the page to see them, then add yours.' : `Could not save: ${err instanceof Error ? err.message : String(err)}` })
      setConfirming(false)
    } finally {
      setNotesBusy(false)
    }
  }

  // ---- the ten-minute clock
  const [timer, setTimer] = useState<{ running: boolean; startedAt: number | null; seconds: number }>({ running: false, startedAt: null, seconds: 0 })
  useEffect(() => {
    if (!timer.running) return
    const id = window.setInterval(() => setTimer((t) => (t.startedAt === null ? t : { ...t, seconds: Math.floor((Date.now() - t.startedAt) / 1000) })), 1000)
    return () => window.clearInterval(id)
  }, [timer.running])
  const startClock = () => setTimer({ running: true, startedAt: Date.now() - timer.seconds * 1000, seconds: timer.seconds })
  const clockClass = timer.seconds > TARGET_SECONDS ? 'hd-clock hd-clock-over' : 'hd-clock'

  const ready = saved.status === 'ready'

  return (
    <div class="staff-page hd-page">
      <header class="hd-head">
        <div>
          <span class="staff-muted">Morning Huddle · same agenda every day · about 10 minutes</span>
          <h1>{todayLabel}</h1>
        </div>
        <div class="hd-head-actions hd-noprint">
          {!finished && (
            <>
              <span class={clockClass} aria-live="off" title="The huddle should take about ten minutes">
                {clock(timer.seconds)} <span class="hd-clock-of">of 10:00</span>
              </span>
              {timer.running ? (
                <button type="button" class="staff-button" onClick={() => setTimer((t) => ({ ...t, running: false }))}>
                  Pause clock
                </button>
              ) : (
                <button type="button" class="staff-button staff-button-primary" onClick={startClock}>
                  {timer.seconds > 0 ? 'Resume clock' : 'Start the clock'}
                </button>
              )}
            </>
          )}
          <button type="button" class="staff-button" onClick={() => window.print()}>
            {finished ? 'Print this huddle' : 'Print huddle sheet'}
          </button>
        </div>
      </header>

      {saved.status === 'error' && <Problem state={saved} what="the huddle's action items" />}

      {finished && todays ? (
        <>
          <p class="hd-finished-note hd-noprint" role="status">
            Today’s huddle is finished and saved. It can no longer be changed.
          </p>
          <HuddleRecord log={todays} items={dayItems(items, today)} today={today} />
          <section class="staff-panel hd-section hd-noprint" aria-label="Action items still open">
            <div class="staff-panel-head">
              <h2>Action items still open</h2>
              <span class="staff-count">
                Select one when it is done · <Link href="/huddle/actions">See every action item</Link>
              </span>
            </div>
            {items.filter((a) => !a.done).length === 0 ? (
              <p class="staff-muted">Every action item is done.</p>
            ) : (
              <ul class="hd-items">
                {sortItems(
                  items.filter((a) => !a.done),
                  today,
                ).map((a) => (
                  <ItemRow key={a.id} a={a} today={today} busy={busyId === a.id} onToggle={toggle} />
                ))}
              </ul>
            )}
            {itemProblem && <p class="staff-error">{itemProblem}</p>}
          </section>
        </>
      ) : (
        <>
          <section class="staff-panel hd-section" aria-label="Who is here">
            <div class="staff-panel-head">
              <h2>Who is here</h2>
              <span class="staff-count">Saved when you save or finish</span>
            </div>
            <div class="hd-form">
              <Field label="Led by" error={notesErrors.ledBy}>
                <input type="text" value={notes.ledBy} maxLength={70} onInput={(e) => setN('ledBy', (e.target as HTMLInputElement).value)} />
              </Field>
              <Field label="Who attended" error={notesErrors.attendees} wide>
                <textarea rows={2} value={notes.attendees} placeholder="Names or departments: nursing, dietary, housekeeping, activities, maintenance…" onInput={(e) => setN('attendees', (e.target as HTMLTextAreaElement).value)} />
              </Field>
            </div>
          </section>

          <div class="hd-strip" aria-label="Open action items">
            <div class="hd-strip-cell">
              <span class="hd-strip-value">{counts.open}</span>
              <span class="staff-muted">open action items</span>
            </div>
            <div class={`hd-strip-cell${counts.overdue > 0 ? ' hd-strip-bad' : ''}`}>
              <span class="hd-strip-value">{counts.overdue}</span>
              <span class="staff-muted">overdue</span>
            </div>
            <div class="hd-strip-cell">
              <span class="hd-strip-value">{counts.dueToday}</span>
              <span class="staff-muted">due today</span>
            </div>
            <div class="hd-strip-cell">
              <span class="hd-strip-value">{counts.closedThisWeek}</span>
              <span class="staff-muted">closed this week</span>
            </div>
          </div>
          <p class="staff-muted hd-noprint hd-actions-link">
            <Link href="/huddle/actions">See every action item, by date or owner</Link>
          </p>

          <HuddleSection n={1} title="Close the loop on earlier items" note="Start here: what was promised at the last huddle?">
            {saved.status === 'loading' ? (
              <p class="staff-muted">Loading action items…</p>
            ) : carry.length === 0 ? (
              <p class="staff-muted">Nothing is carried over. Every earlier action item is done.</p>
            ) : (
              <ul class="hd-items">
                {carry.map((a) => (
                  <ItemRow key={a.id} a={a} today={today} busy={busyId === a.id} onToggle={toggle} />
                ))}
              </ul>
            )}
            {itemProblem && <p class="staff-error">{itemProblem}</p>}
          </HuddleSection>

          <HuddleSection n={2} title="The last 24 hours" note={`Since yesterday, ${shortDay(yesterday)}`}>
            <div class="hd-cols">
              <div>
                <h3>Medication pass, yesterday</h3>
                <MedPass state={meds} day={yesterday} />
              </div>
              <div>
                <h3>Residents to watch</h3>
                {watch.status === 'loading' && <p class="staff-muted">Loading…</p>}
                {watch.status === 'error' && <Problem state={watch} what="residents to watch" />}
                {watch.status === 'ready' &&
                  (watch.value.length === 0 ? (
                    <p class="staff-muted">No resident has an active warning.</p>
                  ) : (
                    <ul class="hd-list">
                      {watch.value.slice(0, 10).map((r) => (
                        <li key={r.residentTopId}>
                          <Link href={`/residents/${encodeURIComponent(r.residentTopId)}`}>{r.name}</Link> · room {r.room}
                          <span class="staff-muted"> · {r.signals.slice(0, 2).join('; ')}</span>
                        </li>
                      ))}
                      {watch.value.length > 10 && <li class="staff-muted">and {watch.value.length - 10} more on the Today page.</li>}
                    </ul>
                  ))}
              </div>
            </div>
            <div>
              <h3>Falls and incidents since yesterday</h3>
              {incidents.status === 'loading' && <p class="staff-muted">Loading incident reports…</p>}
              {incidents.status === 'error' && <Problem state={incidents} what="incident reports" />}
              {incidents.status === 'ready' &&
                (() => {
                  const now = new Date()
                  const recent = newestFirst(inRange(incidents.value.list, yesterday, today))
                  const open = openTooLong(incidents.value.list, now).length
                  const state = stateReportsDue(incidents.value.list, now, incidents.value.hours).length
                  return (
                    <>
                      {recent.length === 0 ? (
                        <p class="staff-muted">No falls or incidents reported since yesterday morning.</p>
                      ) : (
                        <ul class="hd-list">
                          {recent.map((i) => (
                            <li key={i.id}>
                              {i.resident ? <Link href={i.resident.href}>{i.resident.name}</Link> : 'Resident not found'} · {isFall(i) ? <strong>Fall</strong> : typeText(i)}
                              <span class="staff-muted">
                                {' '}
                                · {whenText(i)} · {statusOf(i, now, incidents.value.hours).text}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      <p class="staff-muted">
                        <Link href={incidentsHref('all', yesterday, today)}>Open these incidents</Link>
                        {open > 0 && (
                          <>
                            {' · '}
                            <Link href={incidentsHref('open')}>
                              {open} {open === 1 ? 'report' : 'reports'} open over 72 hours
                            </Link>
                          </>
                        )}
                        {state > 0 && (
                          <>
                            {' · '}
                            <Link href={incidentsHref('state')}>
                              {state} state {state === 1 ? 'report' : 'reports'} not filed
                            </Link>
                          </>
                        )}
                      </p>
                    </>
                  )
                })()}
            </div>
            <div>
              <h3>Hospital transfers</h3>
              {transfers.status === 'loading' && <p class="staff-muted">Loading hospital transfers…</p>}
              {transfers.status === 'error' && <Problem state={transfers} what="hospital transfers" />}
              {transfers.status === 'ready' &&
                (() => {
                  const now = new Date()
                  const recent = transfersInRange(transfers.value, yesterday, today)
                  const out = stillOut(transfers.value).filter((t) => !recent.includes(t))
                  return (
                    <>
                      {recent.length === 0 ? (
                        <p class="staff-muted">Nobody was sent to the hospital since yesterday morning.</p>
                      ) : (
                        <ul class="hd-list">
                          {recent.map((t) => (
                            <li key={t.move.id}>
                              {t.resident ? <Link href={t.resident.href}>{t.resident.name}</Link> : 'Resident not found'} · sent out
                              <span class="staff-muted">
                                {' '}
                                · {t.move.reason || 'reason not recorded'} · {outcomeText(t, now).text}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {out.length > 0 && (
                        <p class="staff-muted">
                          Still out:{' '}
                          {out.map((t, i) => (
                            <span key={t.move.id}>
                              {i > 0 ? ', ' : ''}
                              {t.resident ? <Link href={t.resident.href}>{t.resident.name}</Link> : 'Resident not found'} ({daysOut(t, now) ?? '?'} days)
                            </span>
                          ))}
                        </p>
                      )}
                      <p class="staff-muted">
                        <Link href={transfersHref('all', yesterday, today)}>Open these transfers</Link>
                      </p>
                    </>
                  )
                })()}
            </div>
            <p class="staff-muted hd-note">Ask the room: did anything else happen overnight? Add an action item below for anything that needs follow-up.</p>
          </HuddleSection>

          <HuddleSection n={3} title="Today" note={`${shortDay(today)}`}>
            <div class="hd-cols">
              <div>
                <h3>Staffing by shift</h3>
                {staffing.status === 'loading' && <p class="staff-muted">Loading the schedule…</p>}
                {staffing.status === 'error' && <Problem state={staffing} what="today’s staffing" />}
                {staffing.status === 'ready' && (
                  <div>
                    {staffing.value.shifts.length === 0 ? (
                      <p class="staff-muted">No shifts are set up for today.</p>
                    ) : (
                      <ul class="hd-list">
                        {staffing.value.shifts.map((s) => (
                          <li key={s.shift}>
                            <strong>{s.shift}</strong> {s.time && <span class="staff-muted">({s.time})</span>} · {s.scheduled} of {s.required}{' '}
                            <span class={`staff-chip ${s.tone === 'ok' ? 'staff-chip-ok' : 'staff-chip-high'}`}>{s.status}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p class="staff-muted">
                      {staffing.value.callOffsToday} {staffing.value.callOffsToday === 1 ? 'call-off' : 'call-offs'} today · {staffing.value.certsExpiringIn30Days} {staffing.value.certsExpiringIn30Days === 1 ? 'credential expires' : 'credentials expire'} within 30 days ·{' '}
                      <Link href="/schedule">Open the schedule</Link>
                    </p>
                  </div>
                )}
              </div>
              <div>
                <h3>Census and rooms</h3>
                {rooms.status === 'loading' && <p class="staff-muted">Loading rooms…</p>}
                {rooms.status === 'error' && <Problem state={rooms} what="rooms" />}
                {rooms.status === 'ready' && (
                  <div>
                    <p>
                      <strong>{occupiedUnits}</strong> of <strong>{counted.length}</strong> units occupied · <strong>{openBeds}</strong> open {openBeds === 1 ? 'bed' : 'beds'}
                    </p>
                    {outOfCount.length === 0 ? (
                      <p class="staff-muted">Every room is counted.</p>
                    ) : (
                      <ul class="hd-list">
                        {outOfCount.map((r) => (
                          <li key={r.id}>
                            Room {r.roomName} is out of the count{r.outOfCountReason ? `: ${r.outOfCountReason}` : ''}
                            {r.outOfCountExpectedBack ? ` · back ${shortDay(r.outOfCountExpectedBack)}` : ''}
                            {backSoon.includes(r) && <span class="staff-chip staff-chip-warn hd-gap">expected back</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                    <p class="staff-muted">
                      <Link href="/rooms">Open Rooms</Link>
                    </p>
                  </div>
                )}
              </div>
            </div>
          </HuddleSection>

          <HuddleSection n={4} title="Staff input and announcements" note="Anything the team wants everyone to hear">
            <div class="hd-form">
              <Field label="Staff input and announcements" error={notesErrors.staffInput} wide>
                <textarea rows={4} value={notes.staffInput} placeholder="Birthdays, outings, family visits, supply needs, shout-outs…" onInput={(e) => setN('staffInput', (e.target as HTMLTextAreaElement).value)} />
              </Field>
            </div>
          </HuddleSection>

          <HuddleSection n={5} title="New action items from today" note="Every item needs an owner and a due date">
            {fresh.length > 0 && (
              <ul class="hd-items">
                {fresh.map((a) => (
                  <ItemRow key={a.id} a={a} today={today} busy={busyId === a.id} onToggle={toggle} />
                ))}
              </ul>
            )}
            {ready ? (
              <div class="hd-noprint">
                <ItemForm today={today} onAdd={add} />
              </div>
            ) : (
              saved.status === 'loading' && <p class="staff-muted">Loading…</p>
            )}
          </HuddleSection>

          <HuddleSection n={6} title="Notes and wrap-up" note="Saved with today’s date">
            <div class="hd-form">
              <Field label="Huddle notes" error={notesErrors.notes} wide>
                <textarea rows={5} value={notes.notes} onInput={(e) => setN('notes', (e.target as HTMLTextAreaElement).value)} />
              </Field>
              <div class="hd-wide hd-noprint hd-actions">
                <button type="button" class="staff-button" disabled={notesBusy || !ready} onClick={() => void save(false)}>
                  {notesBusy && !confirming ? 'Saving…' : 'Save draft'}
                </button>
                <button type="button" class="staff-button staff-button-primary" disabled={notesBusy || !ready || confirming} onClick={() => setConfirming(true)}>
                  Finish huddle
                </button>
                {notesMsg && <span class={notesMsg.ok ? 'hd-msg-ok' : 'staff-error'}>{notesMsg.ok ? '✓ ' : ''}{notesMsg.text}</span>}
              </div>
              {confirming && (
                <div class="hd-wide hd-confirm hd-noprint" role="alertdialog" aria-label="Finish this huddle?">
                  <p>
                    <strong>Finish today’s huddle?</strong> Once finished, this huddle can’t be changed. The numbers on this page are saved with it, so you can read it in full later.
                  </p>
                  <div class="hd-actions">
                    <button type="button" class="staff-button staff-button-primary" disabled={notesBusy} onClick={() => void save(true)}>
                      {notesBusy ? 'Finishing…' : 'Yes, finish the huddle'}
                    </button>
                    <button type="button" class="staff-button" disabled={notesBusy} onClick={() => setConfirming(false)}>
                      Keep working
                    </button>
                  </div>
                </div>
              )}
            </div>
          </HuddleSection>
        </>
      )}
    </div>
  )
}
