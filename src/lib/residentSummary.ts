// The safety banner and at-a-glance facts at the top of a resident's record. Pure rules only (tested in tests/residentSummary.test.ts);
// reading the platform is in residentFacts.ts.
//
// Rule of the banner: say what is known, and say plainly when something is NOT recorded. A blank must never look like "all clear".

import { ageOn, daysBetween, parseDay, stayText } from './reports/reportLogic.ts'
import { reviewStatus } from './residentCare.ts'

export type Tone = 'high' | 'warn' | 'ok' | 'info'

export interface Flag {
  key: string
  label: string
  /** What to show. */
  value: string
  tone: Tone
  /** Smaller line under the value: when it was recorded, how many, etc. */
  detail?: string
  /** The page section this flag opens (a jump link). */
  target: string
}

export interface FallFacts {
  /** The latest Fall Risk Assessment: its date, total score, and level ("7+ Higher Risk"). */
  assessedOn: string | null
  score: number | null
  level: string | null
  /** Falls reported in the last 120 days (incident reports with the type "Fall"). */
  recentFalls: number
  lastFallOn: string | null
}

export interface DietFacts {
  order: string
  assessedOn: string | null
  /** The nutrition form's "Swallowing ability" answer, when recorded. */
  swallowing: boolean | null
}

export interface CodeStatusFacts {
  /** The words the platform shows for the answer (for example "DNR"), exactly as recorded. */
  text: string
  /** True when the answer is one that needs to stand out (anything but full code). */
  standsOut: boolean
}

export interface SafetyInput {
  allergies: Array<{ name: string | null; severity: string | null }>
  fall: FallFacts | null
  diet: DietFacts | null
  hospiceAgency: string
  /** Antibiotic-resistant infection flag from Temporary Warnings. */
  resistantInfection: boolean
  /** Short warning texts from the platform's own generated warnings (high resp rate, low O2…). */
  watch: string[]
  codeStatus: CodeStatusFacts | null
  /**
   * The newest service plan's next review date. Leave out (undefined) while the care facts are still loading; null means the
   * resident has no service plan on file.
   */
  carePlan?: { nextReview: string | null } | null
  /**
   * Documents filed with an expiry date. undefined while still loading (no flag); an empty result gives no flag either,
   * because a document with no expiry date is simply not tracked for expiry.
   */
  documents?: { expired: string[]; soon: string[] }
  today: string
}

/** A fall-risk assessment older than this is shown as due again. A common community practice, not a platform rule. */
export const FALL_REASSESS_DAYS = 90

const FALL_WINDOW_DAYS = 120

const shortDate = (iso: string | null): string => {
  const d = parseDay(iso)
  return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''
}

const severe = (s: string | null): boolean => /sever|life|anaphyl|high/i.test(s ?? '')

/** The always-visible alerts, most urgent first. Items that do not apply are left out; items that are missing say so. */
export function buildFlags(i: SafetyInput): Flag[] {
  const flags: Flag[] = []
  const today = parseDay(i.today) ?? new Date()

  // Code status first: the one fact a responder must never guess.
  if (i.codeStatus) {
    flags.push({ key: 'code', label: 'Code status', value: i.codeStatus.text, tone: i.codeStatus.standsOut ? 'high' : 'info', target: 'people' })
  } else {
    flags.push({ key: 'code', label: 'Code status', value: 'Not recorded', tone: 'warn', detail: 'Ask the family and record it', target: 'people' })
  }

  const names = i.allergies.map((a) => a.name).filter((n): n is string => !!n)
  if (names.length === 0) {
    flags.push({ key: 'allergies', label: 'Allergies', value: 'None recorded', tone: 'warn', detail: 'Not the same as “no known allergies”. Confirm and record it.', target: 'health' })
  } else {
    const anySevere = i.allergies.some((a) => severe(a.severity))
    flags.push({ key: 'allergies', label: 'Allergies', value: names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3} more` : ''), tone: anySevere ? 'high' : 'warn', detail: anySevere ? 'Includes a severe allergy' : undefined, target: 'health' })
  }

  if (i.fall && (i.fall.level || i.fall.score !== null)) {
    const f = i.fall
    const high = /high|7\+/i.test(f.level ?? '') || (f.score ?? 0) >= 7
    const moderate = /moderate/i.test(f.level ?? '') || ((f.score ?? 0) >= 4 && (f.score ?? 0) < 7)
    const age = f.assessedOn && parseDay(f.assessedOn) ? daysBetween(parseDay(f.assessedOn)!, today) : null
    const due = age !== null && age > FALL_REASSESS_DAYS
    const parts = [f.assessedOn ? `Assessed ${shortDate(f.assessedOn)}` : '', f.recentFalls > 0 ? `${f.recentFalls} ${f.recentFalls === 1 ? 'fall' : 'falls'} in 120 days` : '', due ? 'Reassessment due' : ''].filter(Boolean)
    flags.push({ key: 'falls', label: 'Fall risk', value: f.level ?? `Score ${f.score}`, tone: high || f.recentFalls > 0 ? 'high' : moderate || due ? 'warn' : 'ok', detail: parts.join(' · ') || undefined, target: 'safety' })
  } else {
    const n = i.fall?.recentFalls ?? 0
    flags.push({ key: 'falls', label: 'Fall risk', value: 'Not assessed', tone: 'warn', detail: n > 0 ? `${n} ${n === 1 ? 'fall' : 'falls'} in 120 days` : 'No Fall Risk Assessment on file', target: 'safety' })
  }

  if (i.diet && i.diet.order.trim()) {
    const swallow = i.diet.swallowing === false
    const first = i.diet.order.trim().split(/\r?\n/)[0]
    flags.push({ key: 'diet', label: 'Diet', value: first.length > 70 ? `${first.slice(0, 67)}…` : first, tone: swallow ? 'high' : 'info', detail: [swallow ? 'Swallowing problem noted' : '', i.diet.assessedOn ? `As of ${shortDate(i.diet.assessedOn)}` : ''].filter(Boolean).join(' · ') || undefined, target: 'health' })
  } else {
    flags.push({ key: 'diet', label: 'Diet', value: 'No diet order recorded', tone: 'warn', detail: 'Check with the nurse or kitchen', target: 'health' })
  }

  if (i.carePlan === null) {
    flags.push({ key: 'care', label: 'Care plan', value: 'No service plan on file', tone: 'warn', target: 'care' })
  } else if (i.carePlan) {
    const r = reviewStatus(i.carePlan.nextReview, i.today)
    if (r.overdue) flags.push({ key: 'care', label: 'Care plan', value: 'Review overdue', tone: 'high', detail: r.text.split(' (')[0].replace('Review overdue by', 'Overdue by'), target: 'care' })
  }

  if (i.documents && i.documents.expired.length > 0) {
    const n = i.documents.expired.length
    flags.push({ key: 'docs', label: 'Documents', value: `${n} expired`, tone: 'high', detail: i.documents.expired.slice(0, 2).join(', ') + (n > 2 ? ` +${n - 2} more` : ''), target: 'coverage' })
  } else if (i.documents && i.documents.soon.length > 0) {
    const n = i.documents.soon.length
    flags.push({ key: 'docs', label: 'Documents', value: `${n} expiring soon`, tone: 'warn', detail: i.documents.soon.slice(0, 2).join(', ') + (n > 2 ? ` +${n - 2} more` : ''), target: 'coverage' })
  }

  if (i.hospiceAgency.trim()) flags.push({ key: 'hospice', label: 'Hospice', value: i.hospiceAgency.trim(), tone: 'info', target: 'people' })
  if (i.resistantInfection) flags.push({ key: 'infection', label: 'Infection', value: 'Antibiotic-resistant infection', tone: 'high', detail: 'Follow precautions', target: 'health' })
  if (i.watch.length > 0) flags.push({ key: 'watch', label: 'Watch', value: i.watch.slice(0, 3).join('; '), tone: 'warn', detail: i.watch.length > 3 ? `+${i.watch.length - 3} more` : 'From recent vitals', target: 'health' })

  const rank: Record<Tone, number> = { high: 0, warn: 1, info: 2, ok: 3 }
  return flags.map((f, n) => ({ f, n })).sort((a, b) => rank[a.f.tone] - rank[b.f.tone] || a.n - b.n).map((x) => x.f)
}

export interface BannerFacts {
  /** "84 years old · born Mar 3, 1942", or ''. */
  ageText: string
  /** "Moved in Jan 12, 2025 · 11 months", or ''. */
  stayText: string
}

/** Age and length of stay in plain words. `birth` and `admitted` are the platform's date text (MM/DD/YYYY). */
export function bannerFacts(birth: string | null, admitted: string | null, today: string): BannerFacts {
  const t = parseDay(today) ?? new Date()
  const b = parseDay(birth)
  const a = parseDay(admitted)
  const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  return {
    ageText: b ? `${ageOn(b, t)} years old · born ${fmt(b)}` : '',
    stayText: a ? `Moved in ${fmt(a)}${daysBetween(a, t) >= 0 ? ` · ${stayText(daysBetween(a, t))}` : ''}` : '',
  }
}

/** The latest of several dated entries (newest date wins; an entry with no date counts as oldest). */
export function latestBy<T>(items: T[], dateOf: (t: T) => string | null): T | undefined {
  let best: T | undefined
  let bestTime = -Infinity
  for (const it of items) {
    const d = parseDay(dateOf(it))
    const time = d ? d.getTime() : -Infinity
    if (best === undefined || time > bestTime) {
      best = it
      bestTime = time
    }
  }
  return best
}

export interface PhotoEntry {
  title: string
  /** The platform's date text for the photo. */
  date: string
  /** The "Display" checkbox on the Photos form. */
  display: boolean
  url: string
}

const HEADSHOT = /profile|headshot|face|portrait|resident photo|id photo/i

/**
 * Which photo to show beside the name. The platform keeps one photo album per resident (parties, outings and portraits together),
 * so a photo is used only if it is marked "Display" AND is either a titled portrait or has no title at all (an event photo such as
 * "Freda's Birthday" is not a portrait). Newest wins. Returns null when nothing fits, and the page shows initials instead.
 */
export function pickProfilePhoto(photos: PhotoEntry[]): PhotoEntry | null {
  const usable = photos.filter((p) => p.display && p.url && (p.title.trim() === '' || HEADSHOT.test(p.title)))
  if (usable.length === 0) return null
  const portraits = usable.filter((p) => HEADSHOT.test(p.title))
  return latestBy(portraits.length > 0 ? portraits : usable, (p) => p.date) ?? null
}

/** The code status answer as the community reads it: Yes means DNR (Jennifer, 2026-12-04). A blank is "not recorded", never full code. */
export function codeStatusFrom(answer: boolean | null): CodeStatusFacts | null {
  if (answer === null) return null
  return answer ? { text: 'DNR', standsOut: true } : { text: 'Full code', standsOut: false }
}

/** Falls among incident reports: how many in the last 120 days and the date of the latest. Each report lists its types (a report can have several). */
export function fallsFrom(incidents: Array<{ when: string | null; types: string[] }>, today: string): { recentFalls: number; lastFallOn: string | null } {
  const t = parseDay(today) ?? new Date()
  const falls = incidents.filter((x) => x.types.some((ty) => /^fall\b/i.test(ty.trim())))
  const dated = falls.map((x) => ({ d: parseDay(x.when), when: x.when })).filter((x): x is { d: Date; when: string | null } => x.d !== null)
  const recent = dated.filter((x) => daysBetween(x.d, t) >= 0 && daysBetween(x.d, t) <= FALL_WINDOW_DAYS)
  const last = dated.sort((a, b) => b.d.getTime() - a.d.getTime())[0]
  return { recentFalls: recent.length, lastFallOn: last?.when ?? null }
}
