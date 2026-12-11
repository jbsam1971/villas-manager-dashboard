// When a group in the left menu (HR & Staffing, Residents, ...) shows its links.
//
// - A group opens while the mouse is over it, and stays open once its heading is clicked.
// - Clicking an open heading closes it, even while the mouse is still over it.
// - The group holding the page you are on starts open, so you can see where you are; clicking it closes it.
// - A group the person opened or closed by clicking keeps that choice until they go to a page in another group.

/**
 * How long the mouse has to rest on a heading before its links open, and how long it can be away before they close again.
 * Both are deliberately slow so brushing past a heading, or drifting off the edge for a moment, does not make the menu jump.
 */
export const HOVER_OPEN_DELAY_MS = 350
export const HOVER_CLOSE_DELAY_MS = 800

export interface NavGroupState {
  /** What a click chose: true = open, false = closed, null = no choice yet (follow the page you are on). */
  pinned: boolean | null
  /** The page you are on belongs to this group. */
  active: boolean
  /** The mouse is over the group. */
  hover: boolean
  /** The mouse is still over the group after a click closed it, so hovering must not reopen it. */
  hoverBlocked: boolean
}

/** Whether the group's links show right now. */
export function groupOpen(s: NavGroupState): boolean {
  return (s.pinned ?? s.active) || (s.hover && !s.hoverBlocked)
}

/**
 * What a click on the heading does. It toggles the group's lasting state, not the hover: a group that is only open
 * because the mouse is over it gets pinned open; one that is lastingly open gets closed (and hovering is ignored
 * until the mouse leaves, so it really does close).
 */
export function afterClick(s: NavGroupState): { pinned: boolean; hoverBlocked: boolean } {
  const lastinglyOpen = s.pinned ?? s.active
  return { pinned: !lastinglyOpen, hoverBlocked: lastinglyOpen }
}

/** Whether a page belongs to one of the menu groups, from its address. */
export function groupOfPath(path: string): 'staff' | 'residents' | 'providers' | 'medications' | 'reports' | 'huddle' | null {
  const p = path.split('?')[0]
  if (p === '/staff' || p.startsWith('/staff/') || p === '/schedule' || p.startsWith('/schedule/') || p === '/timecards' || p.startsWith('/timecards/') || p === '/payroll' || p.startsWith('/payroll/')) return 'staff'
  if (p === '/residents' || p.startsWith('/residents/') || p === '/rooms' || p.startsWith('/rooms/') || p === '/incidents' || p === '/transfers' || p === '/survey') return 'residents'
  if (p === '/providers' || p.startsWith('/providers/')) return 'providers'
  if (p === '/mar' || p.startsWith('/mar/')) return 'medications'
  if (p === '/huddle' || p.startsWith('/huddle/')) return 'huddle'
  if (p === '/reports' || p.startsWith('/reports/')) return 'reports'
  return null
}
