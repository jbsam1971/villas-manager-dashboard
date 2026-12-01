// Time & Attendance — reading and saving payroll setup, exports, history and adjustments (platform reads and writes).
// The rules and file building are in payroll.ts; this file only moves data to and from the platform forms.

import { createRow, updateRow } from '../scheduleWrite.ts'
import { flag, num, text } from '../staff.ts'
import { DEFAULT_COLUMNS, dateFormatOf, decimalsOf } from './payroll.ts'
import type { CodeMapEntry, ColumnKey, ExportCard, ExportColumn, ExportProfile, PayrollAdjustment, PayrollSnapshot } from './payroll.ts'
import { nowMinutes, readRows } from './data.ts'
import type { PeriodRow, Row } from './data.ts'
import { FIELD, FORM, OPTION } from './forms.ts'
import { isoToUs, minuteToPlatform, platformToMinute } from './format.ts'
import { PAY_CODES } from './types.ts'
import type { CodeTotals, PayCode } from './types.ts'
import type { SchedEmployee } from '../scheduleData.ts'
import type { AgencyInvoiceLine } from './types.ts'

const lower = (s: string | null): string => (s ?? '').toLowerCase()
const money = (n: number): string => `$${n.toFixed(2)}`

// ---------------------------------------------------------------- setup

export interface ProviderRow {
  id: string
  version: number
  name: string
  method: string
  contactName: string
  contactEmail: string
  notes: string
  active: boolean
}

export interface CodeMapRow extends CodeMapEntry {
  id: string
  version: number
  provider: string
}

export interface ProfileRow {
  id: string
  version: number
  provider: string
  active: boolean
  profile: ExportProfile
}

export interface PayrollSetup {
  providers: ProviderRow[]
  codeMap: CodeMapRow[]
  profiles: ProfileRow[]
}

const CODE_WORDS: Array<[PayCode, string[]]> = [
  ['HOL_WORKED', ['hol_worked', 'holiday worked']],
  ['HOL', ['hol', 'holiday pay', 'holiday']],
  ['REG', ['reg', 'regular']],
  ['OT', ['ot', 'overtime']],
  ['DT', ['dt', 'double time', 'double']],
  ['EVE', ['eve', 'evening']],
  ['NIGHT', ['night']],
  ['WKND', ['wknd', 'weekend']],
  ['SICK', ['sick']],
  ['PTO', ['pto', 'paid time off']],
  ['BONUS', ['bonus', 'pickup']],
]

/** Reads a pay code from the text of the option the platform returns ("Regular", "REG", "Holiday worked", ...). */
export function payCodeFromText(t: string | null): PayCode | null {
  const s = lower(t).replace(/[^a-z_ ]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!s) return null
  for (const [code, words] of CODE_WORDS) if (words.includes(s)) return code
  for (const [code, words] of CODE_WORDS) if (words.some((w) => w.length > 3 && s.startsWith(w))) return code
  return null
}

function parseColumns(json: string | null): ExportColumn[] {
  if (!json) return DEFAULT_COLUMNS
  try {
    const v = JSON.parse(json) as unknown
    if (!Array.isArray(v)) return DEFAULT_COLUMNS
    return v.filter((c): c is ExportColumn => !!c && typeof c.key === 'string' && typeof c.header === 'string')
  } catch {
    return DEFAULT_COLUMNS
  }
}

function parseProfile(r: Row): ProfileRow {
  const d = r.data
  const gran = lower(text(d, 'Row Granularity'))
  const vt = lower(text(d, 'Value Type'))
  return {
    id: r.id,
    version: r.version,
    provider: text(d, 'Provider Name') ?? '',
    active: flag(d, 'Active') !== false,
    profile: {
      name: text(d, 'Profile Name') ?? 'Profile',
      provider: text(d, 'Provider Name') ?? '',
      granularity: gran.includes('day') ? 'per_day' : 'per_employee',
      valueType: vt.includes('hour') && vt.includes('amount') ? 'both' : vt.includes('hour') ? 'hours' : vt.includes('amount') ? 'amounts' : 'both',
      columns: parseColumns(text(d, 'Columns')),
      dateFormat: dateFormatOf(text(d, 'Date Format') ?? ''),
      decimals: decimalsOf(text(d, 'Number Format') ?? '0.00'),
      fileNamePattern: text(d, 'File Name Pattern') ?? 'payroll_{period_start}_{period_end}_v{version}.csv',
      delimiter: text(d, 'Delimiter') ?? ',',
      headerRow: flag(d, 'Header Row') !== false,
    },
  }
}

export async function fetchPayrollSetup(): Promise<PayrollSetup> {
  const [prov, map, prof] = await Promise.all([readRows(FORM.provider, FIELD.provider), readRows(FORM.codeMap, FIELD.codeMap), readRows(FORM.profile, FIELD.profile)])
  return {
    providers: prov.map((r) => ({
      id: r.id,
      version: r.version,
      name: text(r.data, 'Provider Name') ?? '',
      method: text(r.data, 'Export Method') ?? '',
      contactName: text(r.data, 'Contact Name') ?? '',
      contactEmail: text(r.data, 'Contact Email') ?? '',
      notes: text(r.data, 'Notes') ?? '',
      active: flag(r.data, 'Active') !== false,
    })),
    codeMap: map
      .map((r): CodeMapRow | null => {
        const code = payCodeFromText(text(r.data, 'Our Pay Code'))
        if (!code) return null
        return { id: r.id, version: r.version, ourCode: code, earningCode: text(r.data, 'Provider Earning Code') ?? '', earningName: text(r.data, 'Provider Earning Name') ?? '', provider: text(r.data, 'Provider Name') ?? '', active: flag(r.data, 'Active') !== false }
      })
      .filter((m): m is CodeMapRow => m !== null),
    profiles: prof.map(parseProfile),
  }
}

/** Saves the pay code map: existing rows are updated, missing codes are added. Nothing is deleted. */
export async function saveCodeMap(entries: CodeMapEntry[], existing: CodeMapRow[], provider: string): Promise<void> {
  const F = FIELD.codeMap
  for (const e of entries) {
    const row = existing.find((x) => x.ourCode === e.ourCode)
    const values = { [F.earningCode]: e.earningCode.trim(), [F.earningName]: e.earningName.trim(), [F.active]: e.active }
    if (row) await updateRow(row.id, values, row.version)
    else await createRow(FORM.codeMap, { [F.ourCode]: OPTION.payCode[e.ourCode], [F.provider]: provider, ...values })
  }
}

/** Saves the export profile (the editor's output). */
export async function saveProfile(p: ExportProfile, row: ProfileRow | undefined): Promise<void> {
  const F = FIELD.profile
  const values = {
    [F.name]: p.name,
    [F.provider]: p.provider,
    [F.format]: OPTION.fileFormat.csv,
    [F.granularity]: p.granularity === 'per_day' ? OPTION.granularity.per_day : OPTION.granularity.per_employee,
    [F.valueType]: p.valueType === 'hours' ? OPTION.valueType.hours : p.valueType === 'amounts' ? OPTION.valueType.amounts : OPTION.valueType.both,
    [F.columns]: JSON.stringify(p.columns),
    [F.dateFormat]: p.dateFormat,
    [F.numberFormat]: p.decimals > 0 ? `0.${'0'.repeat(p.decimals)}` : '0',
    [F.fileNamePattern]: p.fileNamePattern,
    [F.encoding]: 'UTF-8',
    [F.delimiter]: p.delimiter,
    [F.headerRow]: p.headerRow,
    [F.active]: true,
  }
  if (row) await updateRow(row.id, values, row.version)
  else await createRow(FORM.profile, values)
}

// ---------------------------------------------------------------- the saved cards payroll is built from

/** The approved timecards of a period exactly as they were saved when signed (totals and lines), never recalculated. */
export async function fetchExportCards(periodId: string, employees: SchedEmployee[]): Promise<ExportCard[]> {
  const rows = await readRows(FORM.timecard, FIELD.timecard)
  const cards: ExportCard[] = []
  for (const r of rows) {
    if (text(r.data, 'Pay Period ID') !== periodId) continue
    const employeeId = text(r.data, 'Employee ID')
    if (!employeeId) continue
    const emp = employees.find((e) => e.id === employeeId)
    const st = lower(text(r.data, 'Status'))
    const status: ExportCard['status'] = st.startsWith('export') ? 'exported' : st.startsWith('director') ? 'director_approved' : st.startsWith('supervisor') ? 'supervisor_approved' : st.startsWith('employee') ? 'employee_confirmed' : 'open'
    let totals: CodeTotals = {}
    let lines: ExportCard['lines'] = []
    try {
      totals = JSON.parse(text(r.data, 'Totals') ?? '{}') as CodeTotals
    } catch {
      totals = {}
    }
    try {
      const raw = JSON.parse(text(r.data, 'Lines') ?? '[]') as Array<{ date: string; codes?: CodeTotals }>
      lines = raw.filter((l) => l.date && l.codes).map((l) => ({ date: l.date, codes: l.codes! }))
    } catch {
      lines = []
    }
    cards.push({
      employeeId,
      employeeName: text(r.data, 'Employee Name') ?? emp?.name ?? employeeId,
      payrollId: emp?.payrollId ?? null,
      position: emp?.position ?? '',
      isAgency: flag(r.data, 'Is Agency') === true,
      status,
      paidHours: num(r.data, 'Paid Hours') ?? 0,
      grossPay: num(r.data, 'Gross Pay') ?? 0,
      totals,
      lines,
      supervisorBy: text(r.data, 'Supervisor Approved By'),
      supervisorSig: text(r.data, 'Supervisor Signature ID'),
      directorBy: text(r.data, 'Director Approved By'),
      directorSig: text(r.data, 'Director Signature ID'),
    })
  }
  return cards
}

// ---------------------------------------------------------------- exports and history

export interface SavedExport {
  id: string
  version: number
  periodId: string
  /** 1, 2, 3 ... for this period. */
  exportVersion: number
  fileName: string
  checksum: string
  rows: number
  totalHours: number
  totalAmount: number
  reason: string
  sentAt: number | null
  sentBy: string
  delivery: string
  acknowledgedAt: number | null
  /** The frozen snapshot (JSON), and the exact file text that was produced. */
  snapshot: string
  contents: string
}

export async function fetchExports(): Promise<SavedExport[]> {
  const rows = await readRows(FORM.export, FIELD.export)
  return rows
    .map((r): SavedExport | null => {
      const periodId = text(r.data, 'Pay Period ID')
      if (!periodId) return null
      return {
        id: r.id,
        version: r.version,
        periodId,
        exportVersion: num(r.data, 'Version') ?? 1,
        fileName: text(r.data, 'File Name') ?? '',
        checksum: text(r.data, 'File Checksum') ?? '',
        rows: num(r.data, 'Row Count') ?? 0,
        totalHours: num(r.data, 'Total Hours') ?? 0,
        totalAmount: num(r.data, 'Total Amount') ?? 0,
        reason: text(r.data, 'Reason') ?? '',
        sentAt: platformToMinute(text(r.data, 'Sent At')),
        sentBy: text(r.data, 'Sent By') ?? '',
        delivery: text(r.data, 'Delivery') ?? '',
        acknowledgedAt: platformToMinute(text(r.data, 'Acknowledged At')),
        snapshot: text(r.data, 'Snapshot') ?? '',
        // The platform trims the end of a memo, which drops the file's last line break: put it back (the checksum proves it).
        contents: text(r.data, 'File Contents') ? `${text(r.data, 'File Contents')}
` : '',
      }
    })
    .filter((x): x is SavedExport => x !== null)
    .sort((a, b) => a.periodId.localeCompare(b.periodId) || a.exportVersion - b.exportVersion)
}

export function parseSnapshot(json: string): PayrollSnapshot | null {
  try {
    const v = JSON.parse(json) as PayrollSnapshot
    return v && v.v === 1 && Array.isArray(v.employees) ? v : null
  } catch {
    return null
  }
}

/**
 * Records an export: the file text and the frozen snapshot are saved with their checksum, never changed afterwards.
 * The first export of a period also marks its timecards and the period as sent, and links the adjustments it included.
 */
export async function saveExport(args: {
  period: PeriodRow
  exportVersion: number
  reason: string
  fileName: string
  checksum: string
  rows: number
  totalHours: number
  totalAmount: number
  by: string
  delivery: 'download'
  snapshot: PayrollSnapshot
  contents: string
  markSent: boolean
  adjustmentIds: string[]
  timecardRows: Array<{ id: string; version: number }>
}): Promise<string> {
  const F = FIELD.export
  const now = minuteToPlatform(nowMinutes())
  const row = await createRow(FORM.export, {
    [F.periodId]: args.period.id,
    [F.version]: String(args.exportVersion),
    [F.fileName]: args.fileName,
    [F.checksum]: args.checksum,
    [F.rows]: String(args.rows),
    [F.totalHours]: String(args.totalHours),
    [F.totalAmount]: money(args.totalAmount),
    [F.reason]: args.reason,
    [F.sentAt]: now,
    [F.sentBy]: args.by,
    [F.delivery]: OPTION.delivery[args.delivery],
    [F.snapshot]: JSON.stringify(args.snapshot),
    [F.contents]: args.contents,
  })
  if (args.markSent) {
    for (const t of args.timecardRows) await updateRow(t.id, { [FIELD.timecard.status]: OPTION.timecardStatus.exported }, t.version)
    await updateRow(args.period.id, { [FIELD.period.status]: OPTION.periodStatus.exported, [FIELD.period.exportedAt]: now }, args.period.version)
  }
  for (const id of args.adjustmentIds) await linkAdjustment(id, row.id)
  return row.id
}

/** The payroll system said it received the file. */
export async function acknowledgeExport(e: { id: string; version: number }): Promise<void> {
  await updateRow(e.id, { [FIELD.export.acknowledgedAt]: minuteToPlatform(nowMinutes()) }, e.version)
}

// ---------------------------------------------------------------- adjustments

export async function fetchAdjustments(periods: PeriodRow[]): Promise<PayrollAdjustment[]> {
  const rows = await readRows(FORM.payrollAdjustment, FIELD.payrollAdjustment)
  return rows
    .map((r): PayrollAdjustment | null => {
      const employeeId = text(r.data, 'Employee ID')
      const code = payCodeFromText(text(r.data, 'Pay Code'))
      if (!employeeId || !code) return null
      const originalId = text(r.data, 'Original Period ID') ?? ''
      const export_ = text(r.data, 'Export ID')
      return {
        id: r.id,
        employeeId,
        employeeName: text(r.data, 'Employee Name') ?? '',
        originalPeriod: periods.find((p) => p.id === originalId)?.start ?? '',
        targetPeriodId: text(r.data, 'Target Period ID') ?? '',
        payCode: code,
        hours: num(r.data, 'Hours') ?? 0,
        amount: num(r.data, 'Amount') ?? 0,
        reason: text(r.data, 'Reason') ?? '',
        exportId: export_ && export_.trim() ? export_.trim() : null,
      }
    })
    .filter((a): a is PayrollAdjustment => a !== null)
}

/** A correction to an already exported period, to be paid in a later period's file. */
export async function createAdjustment(a: { employeeId: string; employeeName: string; originalPeriodId: string; targetPeriodId: string; payCode: PayCode; hours: number; amount: number; reason: string; by: string }): Promise<void> {
  const F = FIELD.payrollAdjustment
  await createRow(FORM.payrollAdjustment, {
    [F.employeeName]: a.employeeName,
    [F.employeeId]: a.employeeId,
    [F.originalPeriod]: a.originalPeriodId,
    [F.targetPeriod]: a.targetPeriodId,
    [F.payCode]: OPTION.payCode[a.payCode],
    [F.hours]: String(a.hours),
    [F.amount]: money(a.amount),
    [F.reason]: a.reason,
    [F.createdBy]: a.by,
    [F.createdAt]: minuteToPlatform(nowMinutes()),
  })
}

async function linkAdjustment(adjustmentId: string, exportId: string): Promise<void> {
  const rows = await readRows(FORM.payrollAdjustment, FIELD.payrollAdjustment)
  const row = rows.find((r) => r.id === adjustmentId)
  if (row) await updateRow(row.id, { [FIELD.payrollAdjustment.exportId]: exportId }, row.version)
}

// ---------------------------------------------------------------- agency invoice lines

/** Saves the agency hours of a period as invoice lines (they never go to payroll). Safe to call once per period. */
export async function saveAgencyLines(periodId: string, lines: Array<AgencyInvoiceLine & { employeeName: string; agency: string }>, by: string): Promise<number> {
  const existing = (await readRows(FORM.agencyLine, FIELD.agencyLine)).filter((r) => text(r.data, 'Pay Period ID') === periodId)
  if (existing.length > 0) return 0
  const F = FIELD.agencyLine
  for (const l of lines) {
    await createRow(FORM.agencyLine, {
      [F.agency]: l.agency,
      [F.employeeName]: l.employeeName,
      [F.employeeId]: l.employeeId,
      [F.date]: isoToUs(l.date),
      [F.hours]: String(l.hours),
      [F.rate]: money(l.rate),
      [F.amount]: money(l.amount),
      [F.confirmedBy]: by,
      [F.periodId]: periodId,
    })
  }
  return lines.length
}

/** Pay codes in the order the pay code map shows them. */
export const MAP_ORDER: PayCode[] = PAY_CODES

/** Column choices the profile editor offers. */
export const ALL_COLUMN_KEYS: ColumnKey[] = ['employee_id', 'payroll_id', 'employee_name', 'position', 'period_start', 'period_end', 'date', 'pay_code', 'earning_code', 'earning_name', 'hours', 'amount', 'adjustment', 'adjustment_for', 'version']
