// Pane-injected check of moving a shift against the live forms (not part of the app bundle).
import { fetchScheduleData } from '../src/lib/scheduleData.ts'
import { moveShift, undoMove } from '../src/lib/scheduleShiftOps.ts'
import { planMove } from '../src/lib/scheduling/move.ts'
import { readShift } from '../src/lib/scheduleWrite.ts'

Object.assign(window, { __mv: { fetchScheduleData, moveShift, undoMove, planMove, readShift } })
