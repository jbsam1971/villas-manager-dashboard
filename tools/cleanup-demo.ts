// Pane-injected helper to remove the Time & Attendance demo data (not part of the app bundle).
import { readRows } from '../src/lib/timekeeping/data.ts'
import { FIELD, FORM } from '../src/lib/timekeeping/forms.ts'
import { deleteRow, updateRow } from '../src/lib/scheduleWrite.ts'

Object.assign(window, { __cd: { readRows, deleteRow, updateRow, FIELD, FORM } })
