// Time & Attendance — saving approvals, reopening, and closing or reopening a pay period (platform writes).
// The rules that decide whether any of this is allowed are in approvals.ts; this file only saves.

import { createRow, updateRow } from '../scheduleWrite.ts'
import { appendLog, STATUS_AFTER, STEP_LABEL } from './approvals.ts'
import type { ApprovalStep, NewLedgerEntry } from './approvals.ts'
import { nowMinutes } from './data.ts'
import type { PeriodRow, SavedTimecard } from './data.ts'
import { FIELD, FORM, OPTION } from './forms.ts'
import { isoToUs, minuteToPlatform } from './format.ts'
import type { SignatureRecord } from './signatures.ts'
import type { EmployeeTimecard } from './types.ts'

const F = FIELD.timecard

export interface TimecardKey {
  employeeId: string
  employeeName: string
  periodId: string
  periodStart: string
}

/**
 * Saves one signature on a timecard. The first signature creates the saved row; later ones update it. What the card adds up
 * to is saved with it (hours, pay, totals, lines), so a later change to the punches can be noticed.
 */
export async function saveSignature(args: { key: TimecardKey; saved: SavedTimecard | undefined; card: EmployeeTimecard; step: ApprovalStep; signature: SignatureRecord }): Promise<void> {
  const { key, saved, card, step, signature } = args
  const at = minuteToPlatform(signature.signedAt)
  const values: Record<string, unknown> = {
    [F.status]: OPTION.timecardStatus[STATUS_AFTER[step]],
    [F.paidHours]: String(card.paidHours),
    // Gross Pay is a money field: it only accepts "$910.74", not "910.74".
    [F.grossPay]: `$${card.grossPay.toFixed(2)}`,
    [F.openExceptions]: String(card.blocking),
    [F.totals]: JSON.stringify(card.totals),
    [F.lines]: JSON.stringify(card.lines),
    [F.changeLog]: appendLog(saved?.changeLog, { at: signature.signedAt, by: signature.signerName, text: `${STEP_LABEL[step]} (signature ${signature.signatureId}, ${card.paidHours} h, $${card.grossPay.toFixed(2)})` }),
  }
  if (step === 'confirm') {
    values[F.confirmedAt] = at
    values[F.confirmedSig] = signature.signatureId
  } else if (step === 'supervisor') {
    values[F.supBy] = signature.signerName
    values[F.supAt] = at
    values[F.supSig] = signature.signatureId
  } else {
    values[F.dirBy] = signature.signerName
    values[F.dirAt] = at
    values[F.dirSig] = signature.signatureId
  }
  if (saved) {
    await updateRow(saved.id, values, saved.version)
    return
  }
  await createRow(FORM.timecard, {
    [F.employeeName]: key.employeeName,
    [F.employeeId]: key.employeeId,
    [F.periodId]: key.periodId,
    [F.periodStart]: isoToUs(key.periodStart),
    [F.isAgency]: false,
    [F.reopened]: '0',
    ...values,
  })
}

/**
 * Reopens a signed timecard so it can be changed. The signatures on it are cleared (the change log keeps the record of
 * who signed what and why it was reopened), and the reopen count goes up.
 */
export async function reopenTimecard(args: { saved: SavedTimecard; reason: string; by: string }): Promise<void> {
  const { saved, reason, by } = args
  const now = nowMinutes()
  await updateRow(
    saved.id,
    {
      [F.status]: OPTION.timecardStatus.open,
      [F.reopened]: String(saved.reopened + 1),
      [F.confirmedAt]: '',
      [F.confirmedSig]: '',
      [F.supBy]: '',
      [F.supAt]: '',
      [F.supSig]: '',
      [F.dirBy]: '',
      [F.dirAt]: '',
      [F.dirSig]: '',
      [F.changeLog]: appendLog(saved.changeLog, { at: now, by, text: `Reopened. Signatures cleared. Reason: ${reason}` }),
    },
    saved.version,
  )
}

/** A change to a card the employee had confirmed: the confirmation no longer applies, so it goes back to open. */
export async function clearConfirmation(args: { saved: SavedTimecard; why: string; by: string }): Promise<void> {
  await updateRow(
    args.saved.id,
    {
      [F.status]: OPTION.timecardStatus.open,
      [F.confirmedAt]: '',
      [F.confirmedSig]: '',
      [F.changeLog]: appendLog(args.saved.changeLog, { at: nowMinutes(), by: args.by, text: `Employee confirmation cleared: ${args.why}` }),
    },
    args.saved.version,
  )
}

// ---------------------------------------------------------------- pay periods

function ledgerValues(e: NewLedgerEntry): Record<string, unknown> {
  const B = FIELD.balance
  return {
    [B.employeeName]: e.employeeName,
    [B.employeeId]: e.employeeId,
    [B.balanceType]: OPTION.balanceType[e.type],
    [B.entryType]: OPTION.balanceEntry[e.entry],
    [B.date]: isoToUs(e.date),
    [B.hours]: String(e.hours),
    [B.periodId]: e.periodId,
    [B.note]: e.note,
  }
}

/** Posts the earned and used hours, then marks the pay period closed. */
export async function closePeriod(args: { period: PeriodRow; entries: NewLedgerEntry[]; by: string }): Promise<void> {
  for (const e of args.entries) await createRow(FORM.balance, ledgerValues(e))
  await updateRow(args.period.id, { [FIELD.period.status]: OPTION.periodStatus.closed, [FIELD.period.closedAt]: minuteToPlatform(nowMinutes()), [FIELD.period.closedBy]: args.by }, args.period.version)
}

/** Posts the reversing entries and marks the pay period open again. */
export async function reopenPeriod(args: { period: PeriodRow; reversal: NewLedgerEntry[]; by: string }): Promise<void> {
  for (const e of args.reversal) await createRow(FORM.balance, ledgerValues(e))
  await updateRow(args.period.id, { [FIELD.period.status]: OPTION.periodStatus.open, [FIELD.period.closedBy]: `Reopened by ${args.by}` }, args.period.version)
}
