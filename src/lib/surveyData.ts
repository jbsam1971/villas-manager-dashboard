// Reads what survey readiness needs: every Service Plan and Nursing Assessment in the community (by resident), the current
// residents, and each active staff member's credentials. The rules are in survey.ts.

import { fetchAllPages } from './formRows.ts'
import { getField } from './formData.ts'
import type { FormEntryDataItem } from './formData.ts'
import { DEMO_UNIT_ID } from './rooms.ts'
import { fetchResidentLists } from './residentRecords.ts'
import { residentLink } from './incidentData.ts'
import { fetchStaffCredentials } from './staff.ts'
import type { StaffCredentials } from './staff.ts'
import { newest, reviewStatus } from './survey.ts'
import type { ResidentReadiness, Review, StaffReadiness } from './survey.ts'

const PLAN_FORM = '1000001__FID_servPlan'
const ASSESSMENT_FORM = '1000001__FID_nursingAssess'
// Plan Date, Next Review Date (the ids that read in the sandbox, as in residentCareFacts.ts).
const PLAN_FIELDS = ['1000101__GID_2168079', '1000101__GID_2265700']
// Assessment Date, Next Review Date.
const ASSESSMENT_FIELDS = ['1000101___2164660', '1000101___2200947']

const QUERY = `
  query($formId: String!, $unitId: String, $fields: [String!], $start: Int) {
    formEntries(formId: $formId, unitId: $unitId, start: $start, count: 100) {
      totalSize
      rows { formEntry { record { baseEntry { topId } } data(fields: $fields) { name value valueAsString } } }
    }
  }
`

interface Row {
  formEntry: { record: { baseEntry: { topId: string } }; data: FormEntryDataItem[] } | null
}

/** "12/03/2024" → "2024-12-03"; null when blank or unreadable. */
export function usToIso(text: string | null | undefined): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(text ?? '').trim())
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null
}

const day = (data: FormEntryDataItem[], name: string): string | null => usToIso(getField(data, name)?.valueAsString)

/** Each resident record's plans or assessments. */
async function reviewsByRecord(formId: string, fields: string[], doneName: string): Promise<Map<string, Review[]>> {
  const rows = await fetchAllPages<Row>(QUERY, { formId, unitId: DEMO_UNIT_ID, fields })
  const out = new Map<string, Review[]>()
  for (const r of rows) {
    if (!r.formEntry) continue
    const id = r.formEntry.record.baseEntry.topId
    const list = out.get(id) ?? []
    list.push({ done: day(r.formEntry.data, doneName), next: day(r.formEntry.data, 'Next Review Date') })
    out.set(id, list)
  }
  return out
}

/** One staff member's standing, from the same credential checks as the Staff Certification Report. */
export function staffReadiness(s: StaffCredentials): StaffReadiness {
  return {
    name: s.employee.fullName,
    position: s.employee.position,
    href: `/staff/${encodeURIComponent(s.employee.recordId)}`,
    expired: s.held.filter((c) => c.status === 'expired').map((c) => c.name),
    missing: s.missing,
    expiringSoon: s.held.filter((c) => c.status === 'expiring_7' || c.status === 'expiring_30').map((c) => c.name),
  }
}

export interface SurveyData {
  residents: ResidentReadiness[]
  staff: StaffReadiness[]
}

export async function fetchSurveyData(today: string): Promise<SurveyData> {
  const [lists, plans, assessments, staff] = await Promise.all([
    fetchResidentLists(),
    reviewsByRecord(PLAN_FORM, PLAN_FIELDS, 'Plan Date'),
    reviewsByRecord(ASSESSMENT_FORM, ASSESSMENT_FIELDS, 'Assessment Date'),
    fetchStaffCredentials(),
  ])
  const residents = lists.active.map((r): ResidentReadiness => {
    const link = residentLink(r, false)
    return {
      recordId: r.recordId,
      name: r.name,
      room: r.room,
      href: link.href,
      plan: reviewStatus(newest(plans.get(r.recordId) ?? []), today),
      assessment: reviewStatus(newest(assessments.get(r.recordId) ?? []), today),
    }
  })
  return { residents, staff: staff.filter((s) => s.employee.status !== 'Terminated').map(staffReadiness) }
}
