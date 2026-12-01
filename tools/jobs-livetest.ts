// Pane-injected helper: lists row ids of the forms the attendance checks write to, and deletes rows (test cleanup).
import { readRows } from '../src/lib/timekeeping/data.ts'
import { deleteRow } from '../src/lib/scheduleWrite.ts'

const FORMS = {
  shift: '1000001__FID_scheduleShift',
  offer: '1000001__FID_scheduleOffer',
  message: '1000001__FID_scheduleMessageLog',
  change: '1000001__FID_scheduleShiftChange',
  exception: '1000001__FID_timeException',
}
async function snapshot(): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  for (const [k, f] of Object.entries(FORMS)) out[k] = (await readRows(f, {})).map((r) => r.id)
  return out
}
Object.assign(window, { __jl: { snapshot, deleteRow } })

import { fetchScheduleData } from '../src/lib/scheduleData.ts'
import { isEligibleForShift, rankCandidates } from '../src/lib/scheduling/candidates.ts'
import { planOffers } from '../src/lib/scheduling/offers.ts'
Object.assign((window as unknown as { __jl: object }).__jl, { fetchScheduleData, rankCandidates, isEligibleForShift, planOffers })
