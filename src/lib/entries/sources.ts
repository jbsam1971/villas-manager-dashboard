// Past Entries: every form that can be looked back at, grouped by the feature it belongs to.
//
// Adding a form here is all it takes to make it searchable on the Past Entries page. `dates` lists the form's date fields in the
// order to try: the first one that exists on the form is the entry's day. 'Creation DateTime' means "the day it was entered".

export interface EntrySource {
  /** Short name used in the page address (/history/<key>). */
  key: string
  feature: string
  /** What people call these entries. */
  label: string
  /** One line telling a person what is in this form. */
  about: string
  formId: string
  /** Date fields to try, best first. */
  dates: string[]
  /** What the dates mean, shown next to the date range ("Huddle date", "Day entered"). */
  dateMeaning: string
  /** 'community': entries belong to the community itself. 'record': each belongs to a resident or staff member. */
  scope: 'community' | 'record'
  /**
   * Who can change these from the list. 'full': add, change and delete. 'edit': change only. 'none': read-only, because the
   * dashboard writes them itself (logs, punches, admissions) or they hold fields that cannot be typed in (files, signatures).
   */
  write: 'full' | 'edit' | 'none'
  /** Where new entries are made when they cannot be made from the list ("Start today's huddle"). */
  newHref?: { href: string; label: string }
}

const fid = (name: string): string => `1000001__FID_${name}`
const ENTERED = 'Creation DateTime'

export const FEATURES = ['Morning Huddle', 'Rooms', 'Residents', 'Staff scheduling', 'Timekeeping', 'Staff records'] as const
export type Feature = (typeof FEATURES)[number]

export const SOURCES: EntrySource[] = [
  // Morning Huddle
  { key: 'huddle-notes', feature: 'Morning Huddle', label: 'Huddle notes', about: 'Who led each morning huddle, who came, and the notes taken.', formId: fid('huddleLog'), dates: ['Huddle Date', ENTERED], dateMeaning: 'Huddle date', scope: 'community', write: 'edit', newHref: { href: '/huddle', label: 'Start today’s huddle' } },
  { key: 'huddle-actions', feature: 'Morning Huddle', label: 'Action items', about: 'Things raised at a huddle, who owns them, and when they were done.', formId: fid('huddleActionItems'), dates: ['Date Raised', ENTERED], dateMeaning: 'Date raised', scope: 'community', write: 'full' },

  // Rooms
  { key: 'room-changes', feature: 'Rooms', label: 'Room changes', about: 'Every change to a room: rate, beds, and taking it in or out of the count.', formId: fid('roomChangeLog'), dates: ['Effective Date', ENTERED], dateMeaning: 'Effective date', scope: 'community', write: 'none' },

  { key: 'room-rates', feature: 'Rooms', label: 'Rate charged', about: 'The rate the community actually charges for each room, and when each rate starts.', formId: fid('roomRates'), dates: ['Effective Date', ENTERED], dateMeaning: 'Starts on', scope: 'community', write: 'edit' },

  // Residents
  { key: 'admissions', feature: 'Residents', label: 'Admissions', about: 'Admissions, transfers and discharges.', formId: fid('admissions'), dates: ['Date', ENTERED], dateMeaning: 'Admission date', scope: 'record', write: 'none' },
  { key: 'vitals', feature: 'Residents', label: 'Vital signs', about: 'Blood pressure, heart rate, temperature, weight and the rest.', formId: fid('vitalSigns'), dates: ['Date/Time Taken', 'Date', ENTERED], dateMeaning: 'Date taken', scope: 'record', write: 'full' },
  { key: 'diagnoses', feature: 'Residents', label: 'Diagnoses', about: 'Diagnoses on residents’ charts.', formId: fid('diagnoses'), dates: [ENTERED], dateMeaning: 'Day entered', scope: 'record', write: 'none' },
  { key: 'allergies', feature: 'Residents', label: 'Allergies', about: 'Allergies on residents’ charts.', formId: fid('allergies'), dates: [ENTERED], dateMeaning: 'Day entered', scope: 'record', write: 'none' },
  { key: 'warnings', feature: 'Residents', label: 'Dashboard warnings', about: 'Warnings shown on a resident’s dashboard.', formId: fid('clientDashWarn'), dates: ['Date', ENTERED], dateMeaning: 'Warning date', scope: 'record', write: 'none' },

  // Staff scheduling
  { key: 'shift-changes', feature: 'Staff scheduling', label: 'Shift changes', about: 'Every change made to the schedule.', formId: fid('scheduleShiftChange'), dates: ['Changed At', ENTERED], dateMeaning: 'Changed on', scope: 'community', write: 'none' },
  { key: 'call-offs', feature: 'Staff scheduling', label: 'Call-offs', about: 'Staff who called off, and how they reported it.', formId: fid('scheduleCallOff'), dates: ['Reported At', ENTERED], dateMeaning: 'Reported on', scope: 'community', write: 'none' },
  { key: 'shift-offers', feature: 'Staff scheduling', label: 'Open shift offers', about: 'Open shifts offered to staff and how they answered.', formId: fid('scheduleOffer'), dates: ['Sent At', ENTERED], dateMeaning: 'Sent on', scope: 'community', write: 'none' },
  { key: 'text-messages', feature: 'Staff scheduling', label: 'Text messages', about: 'Texts sent to and received from staff.', formId: fid('scheduleMessageLog'), dates: ['Logged At', ENTERED], dateMeaning: 'Logged on', scope: 'community', write: 'none' },

  // Timekeeping
  { key: 'timecards', feature: 'Timekeeping', label: 'Timecards', about: 'Clock-in and clock-out records.', formId: fid('timecard'), dates: ['Start Date/Time', 'Date', ENTERED], dateMeaning: 'Shift start', scope: 'record', write: 'none' },
  { key: 'time-exceptions', feature: 'Timekeeping', label: 'Time exceptions', about: 'Missed punches and other problems found on timecards.', formId: fid('timeException'), dates: ['Exception Date', ENTERED], dateMeaning: 'Exception date', scope: 'record', write: 'none' },
  { key: 'punch-adjustments', feature: 'Timekeeping', label: 'Punch adjustments', about: 'Requests to correct a punch, and the decision.', formId: fid('punchAdjustment'), dates: ['Requested At', ENTERED], dateMeaning: 'Requested on', scope: 'record', write: 'none' },
  { key: 'time-off', feature: 'Timekeeping', label: 'Time off requests', about: 'Time off asked for, and whether it was approved.', formId: fid('timeOffReq'), dates: ['Date Request Made', ENTERED], dateMeaning: 'Requested on', scope: 'record', write: 'none' },

  // Staff records
  { key: 'pay-history', feature: 'Staff records', label: 'Pay history', about: 'Changes to a staff member’s pay.', formId: fid('payHistory'), dates: ['Effective Date', ENTERED], dateMeaning: 'Effective date', scope: 'record', write: 'full' },
  { key: 'job-history', feature: 'Staff records', label: 'Job history', about: 'Promotions, transfers and other job changes.', formId: fid('jobHistory'), dates: ['Effective Date', ENTERED], dateMeaning: 'Effective date', scope: 'record', write: 'full' },
  { key: 'reviews', feature: 'Staff records', label: 'Performance reviews', about: 'Performance and goal reviews.', formId: fid('performReview'), dates: ['Date', ENTERED], dateMeaning: 'Review date', scope: 'record', write: 'full' },
  { key: 'certifications', feature: 'Staff records', label: 'Certifications', about: 'Certifications and in-services.', formId: fid('certifications'), dates: [ENTERED], dateMeaning: 'Day entered', scope: 'record', write: 'full' },
  { key: 'onboarding', feature: 'Staff records', label: 'Onboarding tasks', about: 'Tasks for new hires.', formId: fid('onboardingTask'), dates: [ENTERED], dateMeaning: 'Day entered', scope: 'record', write: 'full' },
  { key: 'documents', feature: 'Staff records', label: 'Employee documents', about: 'Documents filed on staff records.', formId: fid('employeeDocument'), dates: ['Added On', ENTERED], dateMeaning: 'Added on', scope: 'record', write: 'none' },
  { key: 'exclusion-checks', feature: 'Staff records', label: 'Exclusion checks', about: 'Exclusion list checks and their results.', formId: fid('exclusionCheck'), dates: ['Date Run', ENTERED], dateMeaning: 'Run on', scope: 'record', write: 'none' },
]

export const sourceByKey = (key: string): EntrySource | undefined => SOURCES.find((s) => s.key === key)

export const sourcesIn = (feature: string): EntrySource[] => SOURCES.filter((s) => s.feature === feature)
