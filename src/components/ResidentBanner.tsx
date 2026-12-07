// The top of a resident's record: photo, name, where they live, and the safety alerts that must always be in view.
// Each alert opens (scrolls to) the part of the page that explains it, so nothing is more than one click away.

import type { Flag } from '../lib/residentSummary.ts'
import './residentBanner.css'

/**
 * Asks the record to show a part of itself: the layout (RecordLayout.tsx) opens the group that holds it and scrolls to it.
 * (An event, not a # link, so the page router is not involved.)
 */
export function jumpTo(target: string): void {
  window.dispatchEvent(new CustomEvent('rr-goto', { detail: target }))
}

const initials = (name: string): string =>
  name
    .split(/[\s,]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('')

export interface BannerProps {
  name: string
  /** Room and beds, or "Former resident". */
  where: string
  ageText: string
  stayText: string
  photoUrl: string | null
  /** null while the safety facts are still loading. */
  flags: Flag[] | null
  problem: string | null
  /** Extra line, for example a status badge. */
  badge?: string
}

export function ResidentBanner({ name, where, ageText, stayText, photoUrl, flags, problem, badge }: BannerProps) {
  return (
    <header class="rb">
      <div class="rb-top">
        {photoUrl ? <img class="rb-photo" src={photoUrl} alt={`Photo of ${name}`} /> : <span class="rb-photo rb-initials" aria-hidden="true">{initials(name)}</span>}
        <div class="rb-id">
          <h1 class="rb-name">{name}</h1>
          <p class="rb-meta">
            <span>{where}</span>
            {badge && <span class="rb-badge">{badge}</span>}
          </p>
          {(ageText || stayText) && <p class="rb-meta rb-meta-soft">{[ageText, stayText].filter(Boolean).join(' · ')}</p>}
        </div>
      </div>
      <div class="rb-flags" role="group" aria-label="Safety alerts">
        {problem ? (
          <p class="rb-problem">Safety information could not be loaded: {problem}</p>
        ) : flags === null ? (
          <p class="rb-loading">Checking safety information…</p>
        ) : (
          flags.map((f) => (
            <button key={f.key} type="button" class={`rb-flag rb-flag-${f.tone}`} onClick={() => jumpTo(f.target)} title={`Show details: ${f.label}`}>
              <span class="rb-flag-label">{f.label}</span>
              <span class="rb-flag-value">{f.value}</span>
              {f.detail && <span class="rb-flag-detail">{f.detail}</span>}
            </button>
          ))
        )}
      </div>
    </header>
  )
}
