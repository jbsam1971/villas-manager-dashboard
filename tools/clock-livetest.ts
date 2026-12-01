// Pane-injected check of the time clock's platform reads and writes (not part of the app bundle).
import { fetchClockSetup, recordPunch, submitFixRequest } from '../src/lib/timekeeping/clock.ts'
import { decideAdjustment, fetchTimekeepingData, nowMinutes } from '../src/lib/timekeeping/data.ts'
import { deleteRow } from '../src/lib/scheduleWrite.ts'

Object.assign(window, { __ct: { fetchClockSetup, recordPunch, submitFixRequest, decideAdjustment, fetchTimekeepingData, nowMinutes, deleteRow } })
