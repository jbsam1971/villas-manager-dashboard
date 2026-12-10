// The Morning Huddle's three simple places, and the rules behind the two report pages:
//   1. Start (or continue) today's huddle: /huddle
//   2. Action items: /huddle/actions, a date range report where an item is marked done
//   3. Past huddles: /huddle/past, every huddle held and whether it was finished
// Plain functions only, so they can be tested without the platform (tests/huddleActions.test.ts).

import { isRealIso } from './entries/entryLogic.ts'
import { itemStatus, sortItems } from './huddle.ts'
import type { ActionItem, HuddleLog } from './huddle.ts'

// ------------------------------------------------------------------ action items report

export type StatusKey = 'outstanding' | 'overdue' | 'done' | 'all'

export const STATUS_KEYS: Array<{ key: StatusKey; label: string }> = [
  { key: 'outstanding', label: 'Outstanding' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'done', label: 'Done' },
  { key: 'all', label: 'All' },
]

export interface ActionFilter {
  status: StatusKey
  /** '' = everyone */
  owner: string
  /** The day the item was raised (the huddle it came from), first and last. '' = no limit. */
  from: string
  to: string
  /** Every word must appear in the item, its owner, its details or what it was raised about. */
  q: string
}

export const BLANK_FILTER: ActionFilter = { status: 'outstanding', owner: '', from: '', to: '', q: '' }

const matchesWords = (a: ActionItem, q: string): boolean => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = `${a.item} ${a.owner} ${a.details} ${a.about}`.toLowerCase()
  return words.every((w) => hay.includes(w))
}

/** The items inside the date range, owner and search, before the status is looked at (so each status can be counted). */
export function inScope(items: ActionItem[], f: Pick<ActionFilter, 'owner' | 'from' | 'to' | 'q'>): ActionItem[] {
  return items.filter((a) => {
    if (f.owner && a.owner !== f.owner) return false
    if (f.from && (!a.raised || a.raised < f.from)) return false
    if (f.to && (!a.raised || a.raised > f.to)) return false
    return matchesWords(a, f.q)
  })
}

export const isOutstanding = (a: ActionItem): boolean => !a.done

/** How many items each status button would show. */
export function statusCounts(scope: ActionItem[], today: string): Record<StatusKey, number> {
  const c: Record<StatusKey, number> = { outstanding: 0, overdue: 0, done: 0, all: scope.length }
  for (const a of scope) {
    const s = itemStatus(a, today)
    if (s === 'done') c.done++
    else {
      c.outstanding++
      if (s === 'overdue') c.overdue++
    }
  }
  return c
}

/**
 * What the report lists. Outstanding and overdue lead with the most urgent; done leads with the latest finished;
 * "all" puts what still needs doing first.
 */
export function listItems(items: ActionItem[], today: string, f: ActionFilter): ActionItem[] {
  const scope = inScope(items, f)
  const wanted = scope.filter((a) => {
    const s = itemStatus(a, today)
    if (f.status === 'outstanding') return s !== 'done'
    if (f.status === 'overdue') return s === 'overdue'
    if (f.status === 'done') return s === 'done'
    return true
  })
  if (f.status === 'done') return [...wanted].sort((a, b) => b.doneOn.localeCompare(a.doneOn) || a.item.localeCompare(b.item))
  return sortItems(wanted, today)
}

/** The owners to choose from, each once, in alphabetical order. */
export const ownersOf = (items: ActionItem[]): string[] => [...new Set(items.map((a) => a.owner).filter(Boolean))].sort((a, b) => a.localeCompare(b))

/** The address of the action items page for one huddle's items ("2 still open" on the past huddles list). */
export const actionsLink = (day: string, status: StatusKey = 'outstanding'): string => `/huddle/actions?raised=${day}&status=${status}`

/** What a link to the action items page asks for: `?raised=2026-12-04&status=all`. Anything not understood is ignored. */
export function parseActionsQuery(search: string): Partial<Pick<ActionFilter, 'status' | 'from' | 'to'>> {
  const p = new URLSearchParams(search)
  const out: Partial<Pick<ActionFilter, 'status' | 'from' | 'to'>> = {}
  const raised = p.get('raised') ?? ''
  if (isRealIso(raised)) {
    out.from = raised
    out.to = raised
  }
  const status = p.get('status') ?? ''
  if (STATUS_KEYS.some((s) => s.key === status)) out.status = status as StatusKey
  return out
}

// ------------------------------------------------------------------ past huddles

export type HuddleStatusKey = 'all' | 'finished' | 'unfinished'

export const HUDDLE_STATUS_KEYS: Array<{ key: HuddleStatusKey; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'finished', label: 'Finished' },
  { key: 'unfinished', label: 'Not finished' },
]

export const huddleStatusCounts = (logs: HuddleLog[]): Record<HuddleStatusKey, number> => {
  const finished = logs.filter((l) => l.finishedAt).length
  return { all: logs.length, finished, unfinished: logs.length - finished }
}

export const huddleHasStatus = (l: HuddleLog, key: HuddleStatusKey): boolean => key === 'all' || (key === 'finished' ? !!l.finishedAt : !l.finishedAt)

export interface RaisedCount {
  raised: number
  open: number
}

/** For each day: how many action items that day's huddle raised, and how many of them are still not done. */
export function raisedByDay(items: ActionItem[]): Map<string, RaisedCount> {
  const by = new Map<string, RaisedCount>()
  for (const a of items) {
    if (!a.raised) continue
    const c = by.get(a.raised) ?? { raised: 0, open: 0 }
    c.raised++
    if (!a.done) c.open++
    by.set(a.raised, c)
  }
  return by
}

// ------------------------------------------------------------------ today's huddle, for the Today page's one button

export type TodayHuddle = 'not-started' | 'in-progress' | 'finished'

/** Not started (no log for today), in progress (a draft is saved), or finished (locked). */
export function todayHuddle(logs: HuddleLog[], today: string): TodayHuddle {
  const mine = logs.filter((l) => l.date === today)
  if (mine.length === 0) return 'not-started'
  return mine.some((l) => l.finishedAt) ? 'finished' : 'in-progress'
}

export const TODAY_BUTTON: Record<TodayHuddle, string> = {
  'not-started': 'Start morning huddle',
  'in-progress': 'Continue today’s huddle',
  finished: 'View today’s huddle',
}
