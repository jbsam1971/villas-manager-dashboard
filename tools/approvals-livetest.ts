// Pane-injected check of the approval writes (not part of the app bundle).
import { closePeriod, clearConfirmation, reopenPeriod, reopenTimecard, saveSignature } from '../src/lib/timekeeping/approvalsData.ts'
import { planClose, planReopenLedger } from '../src/lib/timekeeping/approvals.ts'
import { computePeriod, fetchTimekeepingData, nowMinutes, resolveException } from '../src/lib/timekeeping/data.ts'
import { signOffService } from '../src/lib/timekeeping/signatures.ts'
import { createRow, deleteRow, updateRow } from '../src/lib/scheduleWrite.ts'

Object.assign(window, { __at: { closePeriod, clearConfirmation, reopenPeriod, reopenTimecard, saveSignature, planClose, planReopenLedger, computePeriod, fetchTimekeepingData, nowMinutes, signOffService, deleteRow, createRow, updateRow, resolveException } })
