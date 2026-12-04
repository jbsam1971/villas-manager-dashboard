// Phase 2 of the resident record: who is who (People and legal), the care plan, and safety detail.
// Pure rules only (tested in tests/residentCare.test.ts); reading the platform is in residentCareFacts.ts.
//
// Same rule as the banner: say what is recorded and say plainly when something is NOT. A blank is never "all clear".

import { daysBetween, parseDay } from './reports/reportLogic.ts'
import type { Tone } from './residentSummary.ts'

const longDate = (d: Date): string => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

// ---------- People: contacts grouped by the job they do ----------

export interface ContactLike {
  fullName: string | null
  relationship: string | null
  contactType: string | null
  homePhone: string | null
  cellPhone: string | null
  workPhone: string | null
  email: string | null
}

export interface Person {
  name: string
  relationship: string
  /** "Cell (555) 555-1234", "Home …", "Work …": every number, labelled. */
  phones: string[]
  email: string
}

export interface RoleGroup {
  role: string
  people: Person[]
}

/** The roles in the order a nurse needs them: who decides, who pays, who to call. Anything else follows. */
export const ROLE_ORDER = [
  'Emergency contact',
  'Responsible party',
  'Medical POA',
  'Mental Health POA',
  'Durable POA',
  'Guardian',
  'Decision maker',
  'Financially responsible party',
  'Main family notification',
]

const OTHER_ROLE = 'Other contacts'

/** The platform joins several chosen roles with ", " (their names never contain a comma). */
export function splitRoles(contactType: string | null): string[] {
  return (contactType ?? '')
    .split(',')
    .map((r) => r.trim())
    .filter(Boolean)
}

const personOf = (c: ContactLike): Person => ({
  name: c.fullName?.trim() || 'Unnamed contact',
  relationship: c.relationship?.trim() ?? '',
  phones: [
    c.cellPhone?.trim() ? `Cell ${c.cellPhone.trim()}` : '',
    c.homePhone?.trim() ? `Home ${c.homePhone.trim()}` : '',
    c.workPhone?.trim() ? `Work ${c.workPhone.trim()}` : '',
  ].filter(Boolean),
  email: c.email?.trim() ?? '',
})

/**
 * Contacts grouped by role, so a responsible party, a power of attorney and an emergency contact are never mixed up. A person with
 * several roles appears under each. Contacts with no role go last under "Other contacts". Contacts keep the order they came in.
 */
export function groupByRole(contacts: ContactLike[]): RoleGroup[] {
  const groups = new Map<string, Person[]>()
  for (const c of contacts) {
    const roles = splitRoles(c.contactType)
    for (const role of roles.length > 0 ? roles : [OTHER_ROLE]) {
      const list = groups.get(role) ?? []
      list.push(personOf(c))
      groups.set(role, list)
    }
  }
  const rank = (r: string): number => {
    if (r === OTHER_ROLE) return 1000
    const i = ROLE_ORDER.indexOf(r)
    return i === -1 ? 500 : i
  }
  return [...groups.entries()].map(([role, people]) => ({ role, people })).sort((a, b) => rank(a.role) - rank(b.role))
}

/** The roles a record should have. Missing ones are listed so the community can fill the gap (never hidden). */
export const EXPECTED_ROLES = ['Emergency contact', 'Responsible party']

export function missingRoles(groups: RoleGroup[]): string[] {
  return EXPECTED_ROLES.filter((r) => !groups.some((g) => g.role === r))
}

// ---------- Legal: advance directive documents ----------

export interface DirectiveSlot {
  type: string | null
  signed: boolean
  dated: string | null
  /** Web address of the filed document, when one is attached. */
  url: string | null
}

export interface Directive {
  type: string
  dated: string
  url: string | null
  /** Plain note when something is missing (no date, no signature, no document). */
  gaps: string[]
}

/** The four directive slots on the Individual Worksheet. A slot with no type is empty and left out. */
export function directivesFrom(slots: DirectiveSlot[]): Directive[] {
  return slots
    .filter((s) => (s.type ?? '').trim() !== '')
    .map((s) => {
      const d = parseDay(s.dated)
      return {
        type: s.type!.trim(),
        dated: d ? longDate(d) : '',
        url: s.url,
        gaps: [d ? '' : 'No date recorded', s.signed ? '' : 'Not signed', s.url ? '' : 'No document attached'].filter(Boolean),
      }
    })
}

// ---------- Care plan ----------

export interface ReviewStatus {
  tone: Tone
  text: string
  overdue: boolean
}

/** A review is "due soon" this many days ahead. A common practice, not a platform rule. */
export const REVIEW_SOON_DAYS = 14

/** A span of days in the words a person would use: days up to two months, then months, then years. */
export function spanText(days: number): string {
  if (days < 60) return `${days} ${days === 1 ? 'day' : 'days'}`
  if (days < 730) return `${Math.round(days / 30.4)} months`
  const years = Math.round((days / 365.25) * 10) / 10
  return `${years} years`
}

/** Where a review date stands today. A missing date is said plainly, never treated as fine. */
export function reviewStatus(nextReview: string | null, today: string): ReviewStatus {
  const due = parseDay(nextReview)
  const t = parseDay(today) ?? new Date()
  if (!due) return { tone: 'warn', text: 'No review date recorded', overdue: false }
  const days = daysBetween(t, due)
  if (days < 0) return { tone: 'high', text: `Review overdue by ${spanText(-days)} (was due ${longDate(due)})`, overdue: true }
  if (days === 0) return { tone: 'warn', text: 'Review due today', overdue: false }
  if (days <= REVIEW_SOON_DAYS) return { tone: 'warn', text: `Review due in ${days} ${days === 1 ? 'day' : 'days'} (${longDate(due)})`, overdue: false }
  return { tone: 'ok', text: `Next review ${longDate(due)}`, overdue: false }
}

export interface ServicePlanLike {
  planDate: string | null
  nextReview: string | null
}

/** The current plan is the one with the newest plan date. */
export function currentPlan<T extends ServicePlanLike>(plans: T[]): T | undefined {
  let best: T | undefined
  let bestTime = -Infinity
  for (const p of plans) {
    const d = parseDay(p.planDate)
    const time = d ? d.getTime() : -Infinity
    if (best === undefined || time > bestTime) {
      best = p
      bestTime = time
    }
  }
  return best
}

export interface CareTask {
  service: string
  category: string
  /** "Total Assistance", "Moderate Assistance"… as the plan states it. */
  assistance: string
}

/** The platform stores the level as "<!--04-->Total Assistance" (a sort code in a comment). */
export function cleanAssistance(raw: string | null): string {
  return (raw ?? '').replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, '').trim()
}

const ASSIST_RANK: Array<[RegExp, number]> = [
  [/total|dependent/i, 0],
  [/extensive/i, 1],
  [/moderate/i, 2],
  [/limited|minimal/i, 3],
  [/supervis|stand.?by|cue/i, 4],
  [/independ/i, 5],
]

const assistRank = (a: string): number => ASSIST_RANK.find(([re]) => re.test(a))?.[1] ?? 9

/**
 * The care tasks on the plan, each once, most hands-on first. The platform writes one entry per task per day, so the same task
 * repeats many times; they are folded into one line per task and level.
 */
export function carePlanTasks(rows: Array<{ service: string | null; category: string | null; assistance: string | null }>): CareTask[] {
  const seen = new Map<string, CareTask>()
  for (const r of rows) {
    const service = r.service?.trim() ?? ''
    if (!service) continue
    const assistance = cleanAssistance(r.assistance)
    const key = `${service.toLowerCase()}|${assistance.toLowerCase()}`
    if (!seen.has(key)) seen.set(key, { service, category: r.category && r.category !== 'null' ? r.category.trim() : '', assistance })
  }
  return [...seen.values()].sort((a, b) => assistRank(a.assistance) - assistRank(b.assistance) || a.service.localeCompare(b.service))
}

// ---------- Safety ----------

export interface BehaviorPlanLike {
  behavior: string
  startedOn: string | null
  nextReview: string | null
  /** True when the plan has been discontinued (its discontinue signature is present). */
  discontinued: boolean
  details: string
}

export interface BehaviorSummary {
  active: Array<BehaviorPlanLike & { review: ReviewStatus }>
  discontinuedCount: number
}

/** Behaviors still being managed, each with where its review stands; the discontinued ones are only counted. */
export function behaviorSummary(plans: BehaviorPlanLike[], today: string): BehaviorSummary {
  const active = plans.filter((p) => !p.discontinued).map((p) => ({ ...p, review: reviewStatus(p.nextReview, today) }))
  active.sort((a, b) => Number(b.review.overdue) - Number(a.review.overdue) || (a.behavior || '').localeCompare(b.behavior || ''))
  return { active, discontinuedCount: plans.length - active.length }
}

export interface WanderingFacts {
  assessedOn: string | null
  /** The nursing form's box is worded "No wandering problems". Checked = cleared. Unchecked can mean a problem OR just not answered. */
  markedNoProblems: boolean
}

/**
 * The wandering line on the safety card. The box cannot tell "a problem" from "not answered", so unchecked is worded neutrally
 * ("not marked as clear") and never as a confirmed problem or as safe.
 */
export function wanderingText(w: WanderingFacts | null): { tone: Tone; text: string } {
  if (!w) return { tone: 'warn', text: 'No nursing assessment on file' }
  const when = parseDay(w.assessedOn)
  const on = when ? ` (assessed ${longDate(when)})` : ''
  return w.markedNoProblems ? { tone: 'ok', text: `Marked “no wandering problems”${on}` } : { tone: 'warn', text: `Not marked as free of wandering problems${on}` }
}

export interface FallInterventionLike {
  initiated: string | null
  intervention: string
  effective: boolean | null
  followUpRequired: boolean | null
  reviewedOn: string | null
}

/** Fall interventions that still need a person: follow-up required, or not marked effective. Newest first. */
export function interventionsToWatch(items: FallInterventionLike[]): FallInterventionLike[] {
  const t = (s: string | null) => parseDay(s)?.getTime() ?? -Infinity
  return items.filter((i) => i.followUpRequired === true || i.effective === false).sort((a, b) => t(b.initiated) - t(a.initiated))
}

export interface IncidentLike {
  when: string | null
  types: string[]
  description: string
  familyNotified: string | null
}

/** Incidents from the last `days` days (default 90), newest first. Each says whether the family was told. */
export function recentIncidents<T extends IncidentLike>(items: T[], today: string, days = 90): Array<T & { familyLine: string }> {
  const t = parseDay(today) ?? new Date()
  return items
    .map((i) => ({ i, d: parseDay(i.when) }))
    .filter((x): x is { i: T; d: Date } => x.d !== null && daysBetween(x.d, t) >= 0 && daysBetween(x.d, t) <= days)
    .sort((a, b) => b.d.getTime() - a.d.getTime())
    .map(({ i }) => ({ ...i, familyLine: i.familyNotified ? `Family told ${i.familyNotified}` : 'Family notification not recorded' }))
}
