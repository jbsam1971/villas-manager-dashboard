// The body of a resident's record: a menu down the left, and only the chosen group on the right.
// The banner (above this) stays put; the safety alerts in it open the group that explains them.

import { useEffect, useRef, useState } from 'preact/hooks'
import { GROUPS, groupFromHash, groupOf, sectionIdOf } from '../lib/recordNav.ts'
import type { GroupId } from '../lib/recordNav.ts'

export function RecordLayout({ panels }: { panels: Partial<Record<GroupId, preact.ComponentChildren>> }) {
  const groups = GROUPS.filter((g) => panels[g.id] !== undefined)
  const [group, setGroup] = useState<GroupId>(() => groupFromHash(typeof location === 'undefined' ? '' : location.hash))
  const [pending, setPending] = useState<string | null>(null)
  const top = useRef<HTMLDivElement>(null)

  const open = (g: GroupId) => {
    setGroup(g)
    setPending(null)
    // Keep the group in the web address so a link to it works; replaceState does not touch the page router.
    history.replaceState(history.state, '', `${location.pathname}${location.search}#${g}`)
  }

  // A banner alert asks for a part of the record: open its group, then scroll to it.
  useEffect(() => {
    const on = (e: Event) => {
      const target = String((e as CustomEvent<string>).detail ?? '')
      const g = groupOf(target)
      setGroup(g)
      setPending(sectionIdOf(target))
      history.replaceState(history.state, '', `${location.pathname}${location.search}#${g}`)
    }
    window.addEventListener('rr-goto', on)
    return () => window.removeEventListener('rr-goto', on)
  }, [])

  useEffect(() => {
    if (pending) {
      document.getElementById(pending)?.scrollIntoView({ behavior: 'auto', block: 'start' })
      setPending(null)
    }
  }, [group, pending])

  const current = groups.some((g) => g.id === group) ? group : (groups[0]?.id ?? 'overview')

  return (
    <div class="rr-layout" ref={top}>
      <nav class="rr-rail" aria-label="Parts of this record">
        {groups.map((g) => (
          <button key={g.id} type="button" class={g.id === current ? 'rr-rail-item rr-rail-on' : 'rr-rail-item'} aria-current={g.id === current ? 'true' : undefined} title={g.hint} onClick={() => {
            open(g.id)
            top.current?.scrollIntoView({ behavior: 'auto', block: 'nearest' })
          }}>
            {g.label}
          </button>
        ))}
        <button type="button" class="rr-rail-item rr-rail-print" onClick={() => window.print()}>
          Print
        </button>
      </nav>
      <div class="rr-panels">
        {groups.map((g) => (
          <div key={g.id} class={g.id === current ? 'rr-panel' : 'rr-panel rr-panel-off'} id={`rr-group-${g.id}`}>
            {panels[g.id]}
          </div>
        ))}
      </div>
    </div>
  )
}
