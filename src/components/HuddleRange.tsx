// The date choice shared by the two huddle report pages (Action items, Past huddles): quick buttons plus a From / To pair.

import { useEffect, useState } from 'preact/hooks'
import { presetRange, rangeKeyFor, RANGE_CHOICES, validateRange } from '../lib/entries/entryLogic.ts'
import type { RangeKey } from '../lib/entries/entryLogic.ts'
import '../pages/pastEntries.css'

/** The quick buttons, in the order shown. "Today" and "Yesterday" are left out: a huddle report looks back over days. */
const CHOICES = RANGE_CHOICES.filter((c) => c.key !== 'today' && c.key !== 'yesterday')

export function HuddleRange({ label, from, to, today, onChange }: { label: string; from: string; to: string; today: string; onChange: (from: string, to: string) => void }) {
  const [fromBox, setFromBox] = useState(from)
  const [toBox, setToBox] = useState(to)
  const [error, setError] = useState<string | null>(null)
  // A quick button, or a link that arrived with its own dates, changes what the boxes show.
  useEffect(() => {
    setFromBox(from)
    setToBox(to)
    setError(null)
  }, [from, to])

  const active: RangeKey = rangeKeyFor(from, to, today)
  const apply = () => {
    const err = validateRange(fromBox, toBox)
    setError(err)
    if (!err) onChange(fromBox, toBox)
  }

  return (
    <div class="pe-dates">
      <span class="pe-dates-label">{label}</span>
      <div class="pe-presets" role="group" aria-label={label}>
        {CHOICES.map((c) => {
          const r = presetRange(c.key, today)
          return (
            <button key={c.key} type="button" class={`pe-preset${active === c.key ? ' pe-preset-on' : ''}`} aria-pressed={active === c.key} onClick={() => onChange(r.from, r.to)}>
              {c.label}
            </button>
          )
        })}
      </div>
      <div class="pe-custom">
        <label>
          <span>From</span>
          <input type="date" value={fromBox} max={toBox || undefined} onInput={(e) => setFromBox((e.target as HTMLInputElement).value)} />
        </label>
        <label>
          <span>To</span>
          <input type="date" value={toBox} min={fromBox || undefined} onInput={(e) => setToBox((e.target as HTMLInputElement).value)} />
        </label>
        <button type="button" class="staff-button" onClick={apply}>
          Show these dates
        </button>
      </div>
      {error && <p class="staff-error">{error}</p>}
    </div>
  )
}
