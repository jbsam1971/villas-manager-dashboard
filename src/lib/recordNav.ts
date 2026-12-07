// How a resident's record is organised for navigation: seven groups, one shown at a time, opened from a menu down the left.
// Pure rules only (tested in tests/recordNav.test.ts).

export type GroupId = 'overview' | 'health' | 'care' | 'about' | 'people' | 'timeline' | 'records'

export const GROUPS: Array<{ id: GroupId; label: string; hint: string }> = [
  { id: 'overview', label: 'Overview', hint: 'The most important things, first' },
  { id: 'health', label: 'Health', hint: 'Allergies, diagnoses, vitals, immunizations' },
  { id: 'care', label: 'Care', hint: 'Care plan and safety' },
  { id: 'about', label: 'About me', hint: 'Life story, interests, food' },
  { id: 'people', label: 'People and legal', hint: 'Contacts, code status, directives' },
  { id: 'timeline', label: 'Timeline', hint: 'Every note, incident and vital sign' },
  { id: 'records', label: 'Room, billing and records', hint: 'Room, billing, insurance, documents, changes' },
]

/** Which group each part of the record lives in. */
const SECTION_GROUP: Record<string, GroupId> = {
  'rr-glance': 'overview',
  'rr-latest': 'overview',
  'rr-health': 'health',
  'rr-immun': 'health',
  'rr-care': 'care',
  'rr-safety': 'care',
  'rr-about': 'about',
  'rr-people': 'people',
  'rr-timeline': 'timeline',
  'rr-billing': 'records',
  'rr-coverage': 'records',
  'rr-changes': 'records',
  'rr-history': 'records',
}

const isGroup = (s: string): s is GroupId => GROUPS.some((g) => g.id === s)

/** Which group holds a part of the record. Accepts "rr-safety", "safety" or a group name; anything unknown opens the Overview. */
export function groupOf(target: string): GroupId {
  const t = target.replace(/^#/, '')
  const full = t.startsWith('rr-') ? t : `rr-${t}`
  return SECTION_GROUP[full] ?? (isGroup(t) ? t : 'overview')
}

/** The group named in a web address's # part, so a link to "…#care" opens Care. */
export function groupFromHash(hash: string): GroupId {
  const t = hash.replace(/^#/, '')
  return isGroup(t) ? t : 'overview'
}

/** The part of the record to scroll to after opening a group, or null when the target is just the group itself. */
export function sectionIdOf(target: string): string | null {
  const t = target.replace(/^#/, '')
  const full = t.startsWith('rr-') ? t : `rr-${t}`
  return full in SECTION_GROUP ? full : null
}
