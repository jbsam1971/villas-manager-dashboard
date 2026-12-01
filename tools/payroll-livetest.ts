// Pane-injected check of the payroll reads and writes (not part of the app bundle).
import { saveSignature } from '../src/lib/timekeeping/approvalsData.ts'
import { computePeriod, fetchTimekeepingData, nowMinutes } from '../src/lib/timekeeping/data.ts'
import * as PD from '../src/lib/timekeeping/payrollData.ts'
import * as P from '../src/lib/timekeeping/payroll.ts'
import { signatureService } from '../src/lib/timekeeping/signatures.ts'
import { createRow, deleteRow, updateRow } from '../src/lib/scheduleWrite.ts'

Object.assign(window, { __pt: { saveSignature, computePeriod, fetchTimekeepingData, nowMinutes, PD, P, signatureService, createRow, deleteRow, updateRow } })
