// Pane-injected check of the missed clock-out check against the live forms (not part of the app bundle).
import { recordPunch } from '../src/lib/timekeeping/clock.ts'
import { minuteOfDate } from '../src/lib/timekeeping/engine.ts'
import { runLiveAttendanceJobs } from '../src/lib/timekeeping/jobsLive.ts'
import { readRows } from '../src/lib/timekeeping/data.ts'
import { fetchScheduleData } from '../src/lib/scheduleData.ts'
import { deleteRow } from '../src/lib/scheduleWrite.ts'

const FORMS = {
  shift: '1000001__FID_scheduleShift',
  offer: '1000001__FID_scheduleOffer',
  message: '1000001__FID_scheduleMessageLog',
  change: '1000001__FID_scheduleShiftChange',
  exception: '1000001__FID_timeException',
  punch: '1000001__FID_punch',
}
async function snapshot(): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {}
  for (const [k, f] of Object.entries(FORMS)) out[k] = (await readRows(f, {})).map((r) => r.id)
  return out
}
Object.assign(window, { __mo: { recordPunch, minuteOfDate, runLiveAttendanceJobs, fetchScheduleData, snapshot, deleteRow, readRows, FORMS } })
