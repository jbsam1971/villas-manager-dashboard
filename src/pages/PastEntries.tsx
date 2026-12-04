// The all-forms view of past entries: a finder for every form, and one form's entries across the whole community.
// The same list sits inside each feature's own page (Huddle, Rooms, resident and staff records); this page is for looking across them.

import { useState } from 'preact/hooks'
import { Link, route } from 'preact-router'
import { EntryPanel } from '../components/EntryPanel.tsx'
import { FEATURES, SOURCES, sourceByKey } from '../lib/entries/sources.ts'
import './staff.css'
import './pastEntries.css'

export function PastEntriesHome() {
  const [find, setFind] = useState('')
  const words = find.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = SOURCES.filter((s) => words.every((w) => `${s.label} ${s.about} ${s.feature}`.toLowerCase().includes(w)))
  return (
    <div class="staff-page pe-page">
      <div class="pe-head">
        <h1>Past Entries</h1>
      </div>
      <p class="staff-sub">
        Each feature shows its own past entries inside its page (Morning Huddle, Rooms, a resident’s or staff member’s record). This page lets you look across a whole form at once. Nothing is loaded until you choose one.
      </p>
      <div class="pe-find">
        <label for="pe-find-input">Find a form</label>
        <input id="pe-find-input" type="search" placeholder="Try “huddle”, “call-off” or “vital”" value={find} onInput={(e) => setFind((e.target as HTMLInputElement).value)} />
      </div>
      {shown.length === 0 && <p class="staff-muted">No form matches “{find}”.</p>}
      {FEATURES.map((f) => {
        const list = shown.filter((s) => s.feature === f)
        if (list.length === 0) return null
        return (
          <section key={f} class="pe-feature" aria-label={f}>
            <h2>{f}</h2>
            <div class="pe-cards">
              {list.map((s) => (
                <Link key={s.key} class="pe-card" href={`/history/${s.key}`}>
                  <span class="pe-card-title">{s.label}</span>
                  <span class="pe-card-about">{s.about}</span>
                </Link>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

export function PastEntries({ source: key }: { source?: string }) {
  const source = sourceByKey(key ?? '')
  const params = new URLSearchParams(window.location.search)
  if (!source) {
    return (
      <div class="staff-page pe-page">
        <div class="pe-head">
          <h1>Past Entries</h1>
        </div>
        <p class="staff-error">That form is not in the list.</p>
        <Link href="/history">← Choose a form</Link>
      </div>
    )
  }
  return (
    <div class="staff-page pe-page">
      <nav class="staff-crumbs rpt-noprint" aria-label="Where you are">
        <Link href="/history">Past Entries</Link> <span aria-hidden="true">›</span> {source.feature} <span aria-hidden="true">›</span> {source.label}
      </nav>
      <p class="staff-sub">{source.about}</p>
      <label class="pe-field pe-switch rpt-noprint">
        <span>Form</span>
        <select value={source.key} onChange={(e) => route(`/history/${(e.target as HTMLSelectElement).value}`)}>
          {FEATURES.map((f) => (
            <optgroup key={f} label={f}>
              {SOURCES.filter((s) => s.feature === f).map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <EntryPanel key={source.key} source={source} openId={params.get('entry') ?? undefined} />
    </div>
  )
}
