import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { afterClick, groupOpen, HOVER_CLOSE_DELAY_MS, HOVER_OPEN_DELAY_MS } from '../lib/navGroup.ts'

function Chevron() {
  return (
    <svg class="db-nav-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  )
}

/**
 * One group in the left menu: a heading with its links tucked underneath.
 * The links show while the mouse is over the group, or once the heading is clicked (see lib/navGroup.ts).
 */
export function NavGroup({ icon, label, active, children }: { icon: ComponentChildren; label: string; active: boolean; children: ComponentChildren }) {
  const [pinned, setPinned] = useState<boolean | null>(null)
  const [hover, setHover] = useState(false)
  const [hoverBlocked, setHoverBlocked] = useState(false)
  const leaveTimer = useRef<number | undefined>(undefined)
  const enterTimer = useRef<number | undefined>(undefined)
  const id = `nav-group-${label.toLowerCase().replace(/[^a-z]+/g, '-')}`

  // Going to a page in this group puts it back to "open because you are here".
  useEffect(() => {
    if (active) setPinned(null)
  }, [active])
  useEffect(
    () => () => {
      window.clearTimeout(leaveTimer.current)
      window.clearTimeout(enterTimer.current)
    },
    []
  )

  const state = { pinned, active, hover, hoverBlocked }
  const open = groupOpen(state)

  return (
    <div
      class="db-nav-groupwrap"
      onMouseEnter={() => {
        window.clearTimeout(leaveTimer.current)
        // The mouse has to rest here a moment before the links open, so passing over a heading does not open it.
        window.clearTimeout(enterTimer.current)
        enterTimer.current = window.setTimeout(() => setHover(true), HOVER_OPEN_DELAY_MS)
      }}
      onMouseLeave={() => {
        window.clearTimeout(enterTimer.current)
        // A long pause so drifting off the edge does not snap the links shut.
        leaveTimer.current = window.setTimeout(() => {
          setHover(false)
          setHoverBlocked(false)
        }, HOVER_CLOSE_DELAY_MS)
      }}
    >
      <button
        type="button"
        class={`db-nav-group${active ? ' db-nav-group-current' : ''}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          const next = afterClick(state)
          setPinned(next.pinned)
          setHoverBlocked(next.hoverBlocked)
        }}
      >
        {icon}
        <span class="db-nav-group-label">{label}</span>
        <Chevron />
      </button>
      <div class="db-nav-sub" id={id} data-open={open ? 'true' : 'false'}>
        <div class="db-nav-sub-inner">{children}</div>
      </div>
    </div>
  )
}
