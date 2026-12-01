// Staff onboarding checklist and employee documents — the rules, with no platform calls (tested in tests/onboarding.test.ts).
//
// A new hire gets a standard checklist (offer letter, background check, I-9, W-4, ...), each task with a due date counted from
// the hire date. Documents carry an expiry and a "signed" flag. The screens only show and save; everything that decides
// "overdue", "expires soon", "still missing" lives here.

export type TaskStatus = 'not_started' | 'in_progress' | 'done' | 'waived'

export interface OnboardingTask {
  id: string
  version: number
  task: string
  /** 'YYYY-MM-DD' or null */
  due: string | null
  status: TaskStatus
  completedOn: string | null
  completedBy: string | null
  notes: string | null
}

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { not_started: 'Not started', in_progress: 'In progress', done: 'Done', waived: 'Waived' }

/** The standard checklist. `dueDays` counts from the hire date (negative = before the first day). */
export const STANDARD_CHECKLIST: Array<{ task: string; dueDays: number; onlyFor?: string[] }> = [
  { task: 'Offer letter signed', dueDays: -7 },
  { task: 'Background check', dueDays: -5 },
  { task: 'Exclusion list check', dueDays: -5 },
  { task: 'I-9 employment verification', dueDays: 3 },
  { task: 'W-4 tax form', dueDays: 0 },
  { task: 'Direct deposit form', dueDays: 0 },
  { task: 'Photo ID copy', dueDays: 0 },
  { task: 'Employee handbook acknowledged', dueDays: 7 },
  { task: 'Emergency contact confirmed', dueDays: 7 },
  { task: 'Orientation', dueDays: 7 },
  { task: 'Competency check-off', dueDays: 30 },
  { task: 'Dementia care training', dueDays: 30 },
  { task: 'Medication delegation training', dueDays: 30, onlyFor: ['CMA', 'Med-Tech'] },
]

export function addIsoDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}

const daysUntil = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

/**
 * The tasks still to create so this person has the whole standard checklist: anything already on the list (same name) is left alone,
 * and tasks that only apply to some positions are skipped for everyone else. Due dates count from the hire date (today when unknown).
 */
export function checklistToStart(existing: Array<Pick<OnboardingTask, 'task'>>, hireDate: string | null, position: string | null, today: string): Array<{ task: string; due: string }> {
  const have = new Set(existing.map((t) => t.task.toLowerCase()))
  const base = hireDate ?? today
  return STANDARD_CHECKLIST.filter((c) => !have.has(c.task.toLowerCase()) && (!c.onlyFor || (position !== null && c.onlyFor.some((p) => p.toLowerCase() === position.toLowerCase())))).map((c) => ({ task: c.task, due: addIsoDays(base, c.dueDays) }))
}

export type TaskState = 'done' | 'waived' | 'overdue' | 'due_soon' | 'upcoming'

/** Overdue = not done and past due; due soon = due within 7 days. */
export function taskState(t: Pick<OnboardingTask, 'status' | 'due'>, today: string): TaskState {
  if (t.status === 'done') return 'done'
  if (t.status === 'waived') return 'waived'
  if (!t.due) return 'upcoming'
  const d = daysUntil(today, t.due)
  return d < 0 ? 'overdue' : d <= 7 ? 'due_soon' : 'upcoming'
}

export interface OnboardingSummary {
  total: number
  finished: number
  overdue: number
  dueSoon: number
  /** 0 to 100, done and waived tasks count as finished. */
  percent: number
  complete: boolean
}

export function summarizeOnboarding(tasks: Array<Pick<OnboardingTask, 'status' | 'due'>>, today: string): OnboardingSummary {
  const states = tasks.map((t) => taskState(t, today))
  const finished = states.filter((s) => s === 'done' || s === 'waived').length
  return {
    total: tasks.length,
    finished,
    overdue: states.filter((s) => s === 'overdue').length,
    dueSoon: states.filter((s) => s === 'due_soon').length,
    percent: tasks.length === 0 ? 0 : Math.round((finished / tasks.length) * 100),
    complete: tasks.length > 0 && finished === tasks.length,
  }
}

/** What "mark done" saves: today's date and who did it. Reopening clears both. */
export function completionPatch(status: TaskStatus, today: string, by: string): { status: TaskStatus; completedOn: string | null; completedBy: string | null } {
  return status === 'done' || status === 'waived' ? { status, completedOn: today, completedBy: by } : { status, completedOn: null, completedBy: null }
}

// ---------------------------------------------------------------- documents

export interface EmployeeDocument {
  id: string
  version: number
  type: string
  title: string | null
  /** The attached file's name, when a file is linked. */
  file: string | null
  addedOn: string | null
  expiresOn: string | null
  visibleTo: string | null
  signed: boolean | null
  signedOn: string | null
  notes: string | null
}

/** Papers every new hire should have on file. */
export const REQUIRED_DOCUMENTS = ['Offer letter', 'I-9', 'W-4', 'Handbook acknowledgment']

/** Papers that must be signed to count. */
const NEEDS_SIGNATURE = new Set(['offer letter', 'i-9', 'w-4', 'direct deposit form', 'handbook acknowledgment'])

export type DocumentState = 'expired' | 'expiring' | 'unsigned' | 'ok'

export function documentState(d: Pick<EmployeeDocument, 'type' | 'expiresOn' | 'signed'>, today: string): DocumentState {
  if (d.expiresOn) {
    const left = daysUntil(today, d.expiresOn)
    if (left < 0) return 'expired'
    if (left <= 30) return 'expiring'
  }
  if (NEEDS_SIGNATURE.has(d.type.toLowerCase()) && d.signed !== true) return 'unsigned'
  return 'ok'
}

/** Required papers with no record at all. */
export function missingDocuments(docs: Array<Pick<EmployeeDocument, 'type'>>): string[] {
  const have = new Set(docs.map((d) => d.type.toLowerCase()))
  return REQUIRED_DOCUMENTS.filter((r) => !have.has(r.toLowerCase()))
}

export interface DocumentSummary {
  total: number
  expired: number
  expiring: number
  unsigned: number
  missing: string[]
}

export function summarizeDocuments(docs: EmployeeDocument[], today: string): DocumentSummary {
  const states = docs.map((d) => documentState(d, today))
  return { total: docs.length, expired: states.filter((s) => s === 'expired').length, expiring: states.filter((s) => s === 'expiring').length, unsigned: states.filter((s) => s === 'unsigned').length, missing: missingDocuments(docs) }
}

export interface OnboardingAttention {
  tone: 'high' | 'warn' | 'info'
  title: string
  text: string
}

/** The "Needs attention" lines this adds to an employee's overview. */
export function onboardingAttention(tasks: OnboardingTask[], docs: EmployeeDocument[], today: string): OnboardingAttention[] {
  const out: OnboardingAttention[] = []
  const s = summarizeOnboarding(tasks, today)
  if (s.overdue > 0) {
    const names = tasks.filter((t) => taskState(t, today) === 'overdue').map((t) => t.task)
    out.push({ tone: 'high', title: `${s.overdue} onboarding task${s.overdue === 1 ? ' is' : 's are'} overdue`, text: names.slice(0, 3).join(', ') + (names.length > 3 ? `, and ${names.length - 3} more` : '') + '.' })
  } else if (s.total > 0 && !s.complete && s.dueSoon > 0) {
    out.push({ tone: 'info', title: `${s.dueSoon} onboarding task${s.dueSoon === 1 ? '' : 's'} due this week`, text: `${s.finished} of ${s.total} finished.` })
  }
  const d = summarizeDocuments(docs, today)
  if (d.expired > 0) out.push({ tone: 'high', title: `${d.expired} document${d.expired === 1 ? ' has' : 's have'} expired`, text: docs.filter((x) => documentState(x, today) === 'expired').map((x) => x.title || x.type).join(', ') + '.' })
  if (d.expiring > 0) out.push({ tone: 'warn', title: `${d.expiring} document${d.expiring === 1 ? ' expires' : 's expire'} within 30 days`, text: docs.filter((x) => documentState(x, today) === 'expiring').map((x) => `${x.title || x.type} (${x.expiresOn})`).join(', ') + '.' })
  return out
}
