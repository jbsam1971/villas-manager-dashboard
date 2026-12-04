// Holds the community's saved name, line and logo for the whole page, so the menu changes the moment Settings is saved.

import { useEffect, useState } from 'preact/hooks'
import { DEFAULT_BRANDING, fetchBranding } from './branding.ts'
import type { SavedBranding } from './branding.ts'

let current: SavedBranding = { ...DEFAULT_BRANDING, entry: null, isSet: false }
let loaded = false
let loading: Promise<void> | null = null
const listeners = new Set<(b: SavedBranding) => void>()

export function setBranding(b: SavedBranding): void {
  current = b
  loaded = true
  for (const l of listeners) l(b)
}

/** Reads the saved settings once. A failed read (not signed in yet, no permission) leaves the defaults showing. */
export function loadBranding(): Promise<void> {
  if (loaded) return Promise.resolve()
  loading ??= fetchBranding()
    .then(setBranding)
    .catch(() => {})
    .finally(() => {
      loading = null
    })
  return loading
}

/** The current settings, kept up to date; loads them the first time it is used. */
export function useBranding(): SavedBranding {
  const [b, setB] = useState(current)
  useEffect(() => {
    listeners.add(setB)
    setB(current)
    void loadBranding()
    return () => {
      listeners.delete(setB)
    }
  }, [])
  return b
}
