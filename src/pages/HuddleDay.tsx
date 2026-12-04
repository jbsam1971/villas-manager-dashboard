// One past huddle on one page, read only: /huddle/day/2026-12-04

import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { HuddleRecord, longDay } from '../components/HuddleRecord.tsx'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { isRealIso } from '../lib/entries/entryLogic.ts'
import { GqlError } from '../lib/gql.ts'
import type { HuddleLog } from '../lib/huddle.ts'
import { fetchDayItems, fetchLogForDay } from '../lib/huddleRecord.ts'
import type { DayItems } from '../lib/huddleRecord.ts'
import { toIso } from '../lib/roomRules.ts'
import './staff.css'
import './huddle.css'

type Props = { date?: string; path?: string }

const problemText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export function HuddleDay({ date = '' }: Props) {
  const today = useMemo(() => toIso(new Date()), [])
  const valid = isRealIso(date)
  const [log, setLog] = useState<HuddleLog | null | undefined>(undefined)
  const [items, setItems] = useState<DayItems | null>(null)
  const [problem, setProblem] = useState<unknown>(null)
  const [itemsProblem, setItemsProblem] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let live = true
    setLog(undefined)
    setItems(null)
    setProblem(null)
    setItemsProblem(null)
    fetchLogForDay(date)
      .then((l) => live && setLog(l ?? null))
      .catch((e: unknown) => live && setProblem(e))
    fetchDayItems(date)
      .then((d) => live && setItems(d))
      .catch((e: unknown) => live && setItemsProblem(problemText(e)))
    return () => {
      live = false
    }
  }, [date])

  const back = (
    <p class="hd-noprint hd-back">
      <Link href="/huddle/past">← All past huddles</Link>
    </p>
  )

  if (!valid) {
    return (
      <div class="staff-page hd-page">
        {back}
        <h1>Huddle</h1>
        <p class="staff-error">That is not a date this page can show. Choose a huddle from the list of past huddles.</p>
      </div>
    )
  }

  return (
    <div class="staff-page hd-page">
      {back}
      <header class="hd-head">
        <div>
          <span class="staff-muted">Past huddle · read only</span>
          <h1>{longDay(date)}</h1>
        </div>
        <div class="hd-head-actions hd-noprint">
          {date === today && (
            <Link class="staff-button" href="/huddle">
              Open today’s huddle
            </Link>
          )}
          <button type="button" class="staff-button" onClick={() => window.print()} disabled={!log}>
            Print this huddle
          </button>
        </div>
      </header>

      {problem !== null ? (
        problem instanceof GqlError && problem.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load this huddle: {problemText(problem)}</p>
      ) : log === undefined ? (
        <p class="staff-muted">Loading this huddle…</p>
      ) : log === null ? (
        <section class="staff-panel">
          <p>No huddle was saved for {longDay(date)}.</p>
        </section>
      ) : (
        <HuddleRecord log={log} items={items} itemsProblem={itemsProblem} today={today} />
      )}
    </div>
  )
}
