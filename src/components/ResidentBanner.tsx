// The top of a resident's record: photo, name, where they live, and the safety alerts that must always be in view.
// Each alert opens (scrolls to) the part of the page that explains it, so nothing is more than one click away.

import { useEffect, useRef, useState } from 'preact/hooks'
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
  // Once the banner has scrolled out of sight, a slim strip (name and alerts) stays pinned at the top so a severe allergy or
  // DNR is never out of view. It is drawn over the content (zero height), so showing it does not push the page down.
  const banner = useRef<HTMLElement>(null)
  const [pinned, setPinned] = useState(false)
  useEffect(() => {
    const el = banner.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const watch = new IntersectionObserver(([entry]) => setPinned(!!entry && !entry.isIntersecting && entry.boundingClientRect.top < 0))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  return (
    <>
    <header class="rb" ref={banner}>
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
    <div class="rb-strip-wrap">
      {pinned && flags && flags.length > 0 && (
        <div class="rb-strip" role="group" aria-label={`Safety alerts for ${name}`}>
          <strong class="rb-strip-name">{name}</strong>
          {flags.map((f) => (
            <button key={f.key} type="button" class={`rb-chip rb-flag-${f.tone}`} onClick={() => jumpTo(f.target)} title={`Show details: ${f.label}${f.detail ? ` — ${f.detail}` : ''}`}>
              <span class="rb-chip-label">{f.label}</span> {f.value}
            </button>
          ))}
        </div>
      )}
    </div>
    </>
  )
}
