// The human-readable summary that goes with a payroll file: by employee and pay code, totals, and who approved. Pure.

import { CODE_LABEL } from './display.ts'
import { buildTextPdf, CHARS_PER_LINE } from './pdf.ts'
import type { PdfLine } from './pdf.ts'
import { formatDate, rowTotals } from './payroll.ts'
import type { ExportRow, PayrollSnapshot } from './payroll.ts'
import { PAY_CODES } from './types.ts'

export interface SummaryMeta {
  version: number
  reason: string
  fileName: string
  checksum: string
  sentBy: string
  /** Display text for when it was sent. */
  sentAt: string
  delivery: string
  agency: Array<{ name: string; hours: number; amount: number }>
}

const money = (n: number): string => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const hrs = (n: number): string => n.toFixed(2)
const padR = (s: string, w: number): string => (s.length >= w ? s.slice(0, w) : s + ' '.repeat(w - s.length))
const padL = (s: string, w: number): string => (s.length >= w ? s.slice(0, w) : ' '.repeat(w - s.length) + s)
const rule = (): PdfLine => ({ text: '-'.repeat(CHARS_PER_LINE) })

/** Lines of the summary, ready for the PDF writer (and for showing on screen). */
export function summaryLines(snapshot: PayrollSnapshot, rows: ExportRow[], meta: SummaryMeta): PdfLine[] {
  const totals = rowTotals(rows)
  const L: PdfLine[] = []
  L.push({ text: 'PAYROLL SUMMARY', bold: true })
  L.push({ text: snapshot.community })
  L.push({ text: `Pay period ${formatDate(snapshot.periodStart, 'MM/DD/YYYY')} - ${formatDate(snapshot.periodEnd, 'MM/DD/YYYY')}    Version ${meta.version}` })
  L.push({ text: `Sent ${meta.sentAt} by ${meta.sentBy}    Delivery: ${meta.delivery}` })
  if (meta.reason) L.push({ text: `Reason for this version: ${meta.reason}` })
  L.push({ text: `File: ${meta.fileName}` })
  L.push({ text: `Checksum (SHA-256): ${meta.checksum}` })
  L.push({ text: `${rows.length} rows in the file. Built from the approved timecards as they were when signed.` })
  L.push(rule())

  L.push({ text: 'TOTALS', bold: true })
  L.push({ text: `Employees: ${snapshot.employees.length}    Hours paid: ${hrs(totals.hours)}    Gross: ${money(totals.amount)}` })
  L.push({ text: '(Evening, night, weekend, holiday-worked and bonus lines are paid on top of the hours above.)' })
  L.push({ text: '' })
  L.push({ text: padR('Pay code', 34) + padL('Hours', 12) + padL('Amount', 16), bold: true })
  for (const code of PAY_CODES) {
    const mine = rows.filter((r) => r.payCode === code)
    if (mine.length === 0) continue
    const h = mine.reduce((s, r) => s + r.hours, 0)
    const a = mine.reduce((s, r) => s + r.amount, 0)
    const earn = mine[0].earningCode ? ` (${mine[0].earningCode})` : ''
    L.push({ text: padR(`${CODE_LABEL[code]}${earn}`, 34) + padL(hrs(h), 12) + padL(money(a), 16) })
  }
  L.push({ text: padR('Total', 34) + padL('', 12) + padL(money(totals.amount), 16), bold: true })
  L.push(rule())

  L.push({ text: 'BY EMPLOYEE', bold: true })
  for (const e of snapshot.employees) {
    L.push({ text: '' })
    L.push({ text: `${e.name}  (payroll ID ${e.payrollId || 'MISSING'}, ${e.position})`, bold: true })
    for (const code of PAY_CODES) {
      const v = e.totals[code]
      if (!v) continue
      L.push({ text: '  ' + padR(CODE_LABEL[code], 32) + padL(hrs(v.hours), 12) + padL(money(v.amount), 16) })
    }
    L.push({ text: '  ' + padR('Gross pay', 32) + padL('', 12) + padL(money(e.grossPay), 16), bold: true })
    L.push({ text: `  Approved: supervisor ${e.supervisorBy ?? 'n/a'} (${e.supervisorSig ?? 'no signature'}); director ${e.directorBy ?? 'n/a'} (${e.directorSig ?? 'no signature'})` })
  }

  if (snapshot.adjustments.length > 0) {
    L.push(rule())
    L.push({ text: 'ADJUSTMENTS FOR EARLIER PERIODS', bold: true })
    for (const a of snapshot.adjustments) {
      L.push({ text: `${a.employeeName}: ${CODE_LABEL[a.payCode]} ${hrs(a.hours)} h ${money(a.amount)} for the period starting ${formatDate(a.originalPeriod, 'MM/DD/YYYY')}. ${a.reason}` })
    }
  }

  if (meta.agency.length > 0) {
    L.push(rule())
    L.push({ text: 'AGENCY HOURS (invoiced to the agency, NOT in the payroll file)', bold: true })
    for (const a of meta.agency) L.push({ text: '  ' + padR(a.name, 32) + padL(hrs(a.hours), 12) + padL(money(a.amount), 16) })
  }

  L.push(rule())
  L.push({ text: 'The file totals were checked against the approved timecards before it was sent.' })
  return L
}

export function buildSummaryPdf(snapshot: PayrollSnapshot, rows: ExportRow[], meta: SummaryMeta): Uint8Array {
  return buildTextPdf(summaryLines(snapshot, rows, meta), `${snapshot.community} payroll ${snapshot.periodStart} to ${snapshot.periodEnd} v${meta.version}`)
}
