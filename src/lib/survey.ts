// Survey readiness: is every current resident's service plan and nursing assessment up to date, and does every active staff
// member hold their required certifications? Used by the Executive Dashboard and the Survey Readiness page.
//
// Rules:
// - Each current resident's NEWEST service plan (by Plan Date) and newest nursing assessment (by Assessment Date) decide it.
// - CURRENT: its Next Review Date is more than 14 days away. DUE SOON: within the next 14 days (today included).
//   OVERDUE: the Next Review Date has passed. NO REVIEW DATE: the newest one has no Next Review Date. NONE ON FILE: there is none.
// - Staff: CURRENT when none of their credentials has expired and none their position requires is missing (the same checks as
//   the Staff Certification Report).
// The reading of the platform is in surveyData.ts; everything here is pure and tested in tests/survey.test.ts.

export const DUE_SOON_DAYS = 14

export type ReviewStatus = 'current' | 'soon' | 'overdue' | 'nodate' | 'none'

export interface Review {
  /** The plan or assessment date, "YYYY-MM-DD". */
  done: string | null
  /** Its Next Review Date, "YYYY-MM-DD". */
  next: string | null
}

export interface ReviewState extends Review {
  status: ReviewStatus
  /** Days until the review (negative = days overdue); null without a date. */
  days: number | null
}

const dayNum = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000)
}

/** The newest of a resident's plans or assessments (by its own date; undated ones only when nothing is dated). */
export function newest(list: Review[]): Review | null {
  let best: Review | null = null
  for (const r of list) {
    if (!best) best = r
    else if (r.done && (!best.done || r.done > best.done)) best = r
  }
  return best
}

export function reviewStatus(r: Review | null, today: string): ReviewState {
  if (!r) return { done: null, next: null, status: 'none', days: null }
  if (!r.next) return { ...r, status: 'nodate', days: null }
  const days = dayNum(r.next) - dayNum(today)
  return { ...r, status: days < 0 ? 'overdue' : days <= DUE_SOON_DAYS ? 'soon' : 'current', days }
}

const short = (iso: string): string => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

/** The words for a status, with a tone for its chip. */
export function reviewText(r: ReviewState): { text: string; tone: 'high' | 'med' | 'done' } {
  switch (r.status) {
    case 'none':
      return { text: 'None on file', tone: 'high' }
    case 'nodate':
      return { text: `No review date set${r.done ? ` (last ${short(r.done)})` : ''}`, tone: 'med' }
    case 'overdue':
      return { text: `Overdue ${-(r.days ?? 0)} days (was due ${short(r.next!)})`, tone: 'high' }
    case 'soon':
      return { text: r.days === 0 ? 'Due today' : `Due in ${r.days} ${r.days === 1 ? 'day' : 'days'} (${short(r.next!)})`, tone: 'med' }
    default:
      return { text: `Current · next review ${short(r.next!)}`, tone: 'done' }
  }
}

export interface ResidentReadiness {
  recordId: string
  name: string
  room: string | null
  href: string
  plan: ReviewState
  assessment: ReviewState
}

export const needsAttention = (r: ReviewState): boolean => r.status !== 'current'

export interface StaffReadiness {
  name: string
  position: string | null
  href: string
  expired: string[]
  missing: string[]
  /** Credentials that expire within 30 days (not counted against them yet). */
  expiringSoon: string[]
}

export const staffCurrent = (s: StaffReadiness): boolean => s.expired.length === 0 && s.missing.length === 0

export interface ReadinessLine {
  label: string
  done: number
  total: number
  note: string
  href: string
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function residentNote(list: ReviewState[]): string {
  const overdue = list.filter((r) => r.status === 'overdue')
  const soon = list.filter((r) => r.status === 'soon').length
  const missing = list.filter((r) => r.status === 'none' || r.status === 'nodate').length
  const parts: string[] = []
  if (overdue.length > 0) parts.push(`${overdue.length} past due · oldest ${Math.max(...overdue.map((r) => -(r.days ?? 0)))} days`)
  if (soon > 0) parts.push(`${soon} due within ${DUE_SOON_DAYS} days`)
  if (missing > 0) parts.push(`${missing} missing or with no review date`)
  return parts.length > 0 ? parts.join(' · ') : 'All current'
}

/** The dashboard's progress lines. */
export function readinessLines(residents: ResidentReadiness[], staff: StaffReadiness[]): ReadinessLine[] {
  const plans = residents.map((r) => r.plan)
  const assessments = residents.map((r) => r.assessment)
  const staffOk = staff.filter(staffCurrent).length
  const expired = staff.filter((s) => s.expired.length > 0).length
  const missing = staff.filter((s) => s.missing.length > 0).length
  const soon = staff.filter((s) => s.expiringSoon.length > 0).length
  const staffParts: string[] = []
  if (expired > 0) staffParts.push(`${plural(expired, 'person', 'people')} with an expired credential`)
  if (missing > 0) staffParts.push(`${plural(missing, 'person', 'people')} missing a required one`)
  if (soon > 0) staffParts.push(`${soon} with one expiring within 30 days`)
  return [
    { label: 'Service plans current', done: plans.filter((p) => p.status === 'current').length, total: residents.length, note: residentNote(plans), href: '/survey?part=plans' },
    { label: 'Nursing assessments current', done: assessments.filter((p) => p.status === 'current').length, total: residents.length, note: residentNote(assessments), href: '/survey?part=assessments' },
    { label: 'Staff certifications current', done: staffOk, total: staff.length, note: staffParts.length > 0 ? staffParts.join(' · ') : 'All current', href: '/reports/staff/certifications' },
  ]
}

export type SurveyPart = 'all' | 'plans' | 'assessments'

/** Residents needing attention for a part, the most urgent first (none on file, overdue longest, no date, due soonest). */
export function attentionList(residents: ResidentReadiness[], part: SurveyPart, everyone: boolean): ResidentReadiness[] {
  const pick = (r: ResidentReadiness): ReviewState[] => (part === 'plans' ? [r.plan] : part === 'assessments' ? [r.assessment] : [r.plan, r.assessment])
  const rank = (x: ReviewState): number =>
    x.status === 'none' ? -1e6 : x.status === 'overdue' ? -1e5 + (x.days ?? 0) : x.status === 'nodate' ? -1e4 : x.status === 'soon' ? (x.days ?? 0) : 1e5 + (x.days ?? 0)
  const worst = (r: ResidentReadiness) => Math.min(...pick(r).map(rank))
  return residents.filter((r) => everyone || pick(r).some(needsAttention)).sort((a, b) => worst(a) - worst(b) || a.name.localeCompare(b.name))
}
