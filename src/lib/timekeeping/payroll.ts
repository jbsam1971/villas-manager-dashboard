// Time & Attendance — the payroll export (pure and tested): checking everything is ready, freezing a snapshot, turning the
// snapshot into a file by an editable profile, and reconciling the file to the approved timecards.
//
// Payroll is built ONLY from the saved, approved timecards (their totals and lines as they were when signed), never from
// a fresh calculation, and then from the frozen snapshot for every re-send. No provider-specific format lives here: a
// provider is an export profile (columns, headers, formats) plus a pay code map.

import { PAY_CODES } from './types.ts'
import type { CodeTotals, PayCode } from './types.ts'

// ---------------------------------------------------------------- inputs

export interface CodeMapEntry {
  ourCode: PayCode
  earningCode: string
  earningName: string
  active: boolean
}

export type ColumnKey =
  | 'employee_id'
  | 'payroll_id'
  | 'employee_name'
  | 'position'
  | 'period_start'
  | 'period_end'
  | 'date'
  | 'pay_code'
  | 'earning_code'
  | 'earning_name'
  | 'hours'
  | 'amount'
  | 'adjustment'
  | 'adjustment_for'
  | 'version'

export const COLUMN_LABEL: Record<ColumnKey, string> = {
  employee_id: 'Employee ID (ours)',
  payroll_id: 'Payroll ID',
  employee_name: 'Employee name',
  position: 'Position',
  period_start: 'Period start',
  period_end: 'Period end',
  date: 'Work date (per-day files)',
  pay_code: 'Our pay code',
  earning_code: 'Provider earning code',
  earning_name: 'Provider earning name',
  hours: 'Hours',
  amount: 'Amount',
  adjustment: 'Adjustment? (Yes/No)',
  adjustment_for: 'Adjustment is for period starting',
  version: 'Export version',
}

export interface ExportColumn {
  key: ColumnKey
  header: string
}

export type DateFormat = 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'M/D/YYYY' | 'DD/MM/YYYY'

export interface ExportProfile {
  name: string
  provider: string
  granularity: 'per_employee' | 'per_day'
  valueType: 'hours' | 'amounts' | 'both'
  columns: ExportColumn[]
  dateFormat: DateFormat
  /** Decimal places for hours and amounts. */
  decimals: number
  /** "payroll_{period_start}_{period_end}_v{version}.csv": {community} is also available. */
  fileNamePattern: string
  delimiter: string
  headerRow: boolean
}

export const DEFAULT_COLUMNS: ExportColumn[] = [
  { key: 'employee_id', header: 'Employee ID' },
  { key: 'payroll_id', header: 'Payroll ID' },
  { key: 'employee_name', header: 'Employee Name' },
  { key: 'period_start', header: 'Period Start' },
  { key: 'period_end', header: 'Period End' },
  { key: 'pay_code', header: 'Pay Code' },
  { key: 'earning_code', header: 'Earning Code' },
  { key: 'hours', header: 'Hours' },
  { key: 'amount', header: 'Amount' },
]

export type ApprovalStatus = 'open' | 'employee_confirmed' | 'supervisor_approved' | 'director_approved' | 'exported'

/** One saved timecard as it was when the director signed it. */
export interface ExportCard {
  employeeId: string
  employeeName: string
  payrollId: string | null
  position: string
  isAgency: boolean
  status: ApprovalStatus
  paidHours: number
  grossPay: number
  totals: CodeTotals
  /** Per-day codes from the saved lines. */
  lines: Array<{ date: string; codes: CodeTotals }>
  supervisorBy: string | null
  supervisorSig: string | null
  directorBy: string | null
  directorSig: string | null
}

/** A correction to an already exported period, paid in a later file. */
export interface PayrollAdjustment {
  id: string
  employeeId: string
  employeeName: string
  originalPeriod: string
  targetPeriodId: string
  payCode: PayCode
  hours: number
  amount: number
  reason: string
  /** Set once an export has included it. */
  exportId: string | null
}

export interface PeriodInfo {
  id: string
  start: string
  end: string
  status: 'open' | 'closed' | 'exported'
}

// ---------------------------------------------------------------- checking everything is ready

export type ProblemKind = 'no_cards' | 'not_approved' | 'period_not_ended' | 'unmapped_code' | 'missing_payroll_id' | 'no_columns' | 'already_exported' | 'mismatch'

export interface Problem {
  kind: ProblemKind
  message: string
  employeeId?: string
  code?: PayCode
}

export interface ValidateInput {
  period: PeriodInfo
  today: string
  /** Every payroll (non-agency) employee that has a card in the period, from the schedule and punches. */
  expectedEmployeeIds: Array<{ id: string; name: string }>
  cards: ExportCard[]
  codeMap: CodeMapEntry[]
  profile: ExportProfile
  adjustments: PayrollAdjustment[]
  /** Payroll ID by employee, for people who only appear through an adjustment. */
  payrollIds: Record<string, string | null>
  /** True when re-sending an already exported period (allowed, from its frozen snapshot). */
  resend?: boolean
}

const BASE_WORKED: PayCode[] = ['REG', 'OT', 'DT']
/** Hours paid on their own line; the other codes are premiums paid on top of these hours. */
const BASE_LEAVE: PayCode[] = ['SICK', 'PTO', 'HOL']

const round2 = (n: number): number => Math.round(n * 100) / 100

const isFinal = (s: ApprovalStatus): boolean => s === 'director_approved' || s === 'exported'

/** Pay codes a card or adjustment uses (with hours or an amount). */
function codesUsed(cards: ExportCard[], adjustments: PayrollAdjustment[]): Set<PayCode> {
  const used = new Set<PayCode>()
  for (const c of cards) for (const code of PAY_CODES) if (c.totals[code] && (c.totals[code]!.hours !== 0 || c.totals[code]!.amount !== 0)) used.add(code)
  for (const a of adjustments) used.add(a.payCode)
  return used
}

/** Everything that stops an export, in plain words. An empty list means it can be sent. */
export function validateExport(v: ValidateInput): Problem[] {
  const problems: Problem[] = []
  const payroll = v.cards.filter((c) => !c.isAgency)
  if (!v.resend && (v.period.status === 'exported' || payroll.some((c) => c.status === 'exported'))) problems.push({ kind: 'already_exported', message: 'This pay period was already sent. Use Re-export to send it again with a reason.' })
  if (v.today <= v.period.end) problems.push({ kind: 'period_not_ended', message: `The pay period hasn't ended yet (it ends ${v.period.end}).` })
  if (v.expectedEmployeeIds.length === 0 && payroll.length === 0) problems.push({ kind: 'no_cards', message: 'There are no payroll timecards in this pay period.' })

  for (const e of v.expectedEmployeeIds) {
    const card = payroll.find((c) => c.employeeId === e.id)
    if (!card) problems.push({ kind: 'not_approved', employeeId: e.id, message: `${e.name} has no approved timecard.` })
    else if (!isFinal(card.status)) problems.push({ kind: 'not_approved', employeeId: e.id, message: `${e.name}'s timecard is not signed off by the director yet.` })
  }
  for (const c of payroll) if (!c.payrollId || !c.payrollId.trim()) problems.push({ kind: 'missing_payroll_id', employeeId: c.employeeId, message: `${c.employeeName} has no payroll ID on the employee record.` })
  for (const a of v.adjustments) {
    const id = payroll.find((c) => c.employeeId === a.employeeId)?.payrollId ?? v.payrollIds[a.employeeId]
    if (!id || !id.trim()) problems.push({ kind: 'missing_payroll_id', employeeId: a.employeeId, message: `${a.employeeName} has an adjustment but no payroll ID on the employee record.` })
  }

  const mapped = new Set(v.codeMap.filter((m) => m.active && m.earningCode.trim()).map((m) => m.ourCode))
  for (const code of PAY_CODES) {
    if (codesUsed(payroll, v.adjustments).has(code) && !mapped.has(code)) problems.push({ kind: 'unmapped_code', code, message: `Pay code ${code} has no earning code in the pay code map.` })
  }
  if (v.profile.columns.length === 0) problems.push({ kind: 'no_columns', message: 'The export profile has no columns.' })
  return problems
}

// ---------------------------------------------------------------- the frozen snapshot

export interface SnapshotEmployee {
  employeeId: string
  payrollId: string
  name: string
  position: string
  paidHours: number
  grossPay: number
  totals: CodeTotals
  byDate: Record<string, CodeTotals>
  supervisorBy: string | null
  supervisorSig: string | null
  directorBy: string | null
  directorSig: string | null
}

export interface SnapshotAdjustment {
  id: string
  employeeId: string
  payrollId: string
  employeeName: string
  originalPeriod: string
  payCode: PayCode
  hours: number
  amount: number
  reason: string
}

export interface PayrollSnapshot {
  v: 1
  community: string
  periodId: string
  periodStart: string
  periodEnd: string
  /** Minutes (the engine's scale) when the snapshot was taken. */
  takenAt: number
  employees: SnapshotEmployee[]
  adjustments: SnapshotAdjustment[]
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

/**
 * Freezes the approved timecards (and any adjustments waiting for this period) into a snapshot. The result shares nothing
 * with its inputs, so changing a timecard afterwards can never change what was exported.
 */
export function buildSnapshot(args: { community: string; period: PeriodInfo; takenAt: number; cards: ExportCard[]; adjustments: PayrollAdjustment[]; payrollIds: Record<string, string | null> }): PayrollSnapshot {
  const employees: SnapshotEmployee[] = args.cards
    .filter((c) => !c.isAgency)
    .map((c) => {
      const byDate: Record<string, CodeTotals> = {}
      for (const l of c.lines) {
        for (const code of Object.keys(l.codes) as PayCode[]) {
          const cur = (byDate[l.date] ??= {})
          const add = l.codes[code]!
          const prev = cur[code] ?? { hours: 0, amount: 0 }
          cur[code] = { hours: round2(prev.hours + add.hours), amount: round2(prev.amount + add.amount) }
        }
      }
      return {
        employeeId: c.employeeId,
        payrollId: (c.payrollId ?? '').trim(),
        name: c.employeeName,
        position: c.position,
        paidHours: c.paidHours,
        grossPay: c.grossPay,
        totals: c.totals,
        byDate,
        supervisorBy: c.supervisorBy,
        supervisorSig: c.supervisorSig,
        directorBy: c.directorBy,
        directorSig: c.directorSig,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
  const adjustments: SnapshotAdjustment[] = args.adjustments
    .filter((a) => a.exportId === null && a.targetPeriodId === args.period.id)
    .map((a) => ({
      id: a.id,
      employeeId: a.employeeId,
      payrollId: (args.cards.find((c) => c.employeeId === a.employeeId)?.payrollId ?? args.payrollIds[a.employeeId] ?? '').trim(),
      employeeName: a.employeeName,
      originalPeriod: a.originalPeriod,
      payCode: a.payCode,
      hours: a.hours,
      amount: a.amount,
      reason: a.reason,
    }))
  return clone({ v: 1 as const, community: args.community, periodId: args.period.id, periodStart: args.period.start, periodEnd: args.period.end, takenAt: args.takenAt, employees, adjustments })
}

// ---------------------------------------------------------------- rows and file

export interface ExportRow {
  employeeId: string
  payrollId: string
  employeeName: string
  position: string
  date: string | null
  payCode: PayCode
  earningCode: string
  earningName: string
  hours: number
  amount: number
  adjustment: boolean
  adjustmentFor: string
}

/** Every row the file will hold, before any column choice. Reconciliation is done on these numbers. */
export function buildRows(snapshot: PayrollSnapshot, profile: Pick<ExportProfile, 'granularity'>, codeMap: CodeMapEntry[]): ExportRow[] {
  const map = new Map(codeMap.filter((m) => m.active).map((m) => [m.ourCode, m]))
  const rows: ExportRow[] = []
  const push = (e: { employeeId: string; payrollId: string; name: string; position: string }, date: string | null, code: PayCode, hours: number, amount: number, adjustment: boolean, adjustmentFor: string) => {
    const m = map.get(code)
    rows.push({ employeeId: e.employeeId, payrollId: e.payrollId, employeeName: e.name, position: e.position, date, payCode: code, earningCode: m?.earningCode ?? '', earningName: m?.earningName ?? '', hours, amount, adjustment, adjustmentFor })
  }
  for (const e of snapshot.employees) {
    if (profile.granularity === 'per_day') {
      for (const date of Object.keys(e.byDate).sort()) for (const code of PAY_CODES) {
        const v = e.byDate[date][code]
        if (v) push(e, date, code, v.hours, v.amount, false, '')
      }
    } else {
      for (const code of PAY_CODES) {
        const v = e.totals[code]
        if (v) push(e, null, code, v.hours, v.amount, false, '')
      }
    }
  }
  for (const a of snapshot.adjustments) push({ employeeId: a.employeeId, payrollId: a.payrollId, name: a.employeeName, position: '' }, null, a.payCode, a.hours, a.amount, true, a.originalPeriod)
  return rows
}

export interface FileTotals {
  /** Hours paid on their own lines (regular, overtime, double time, holiday, sick, PTO); premium codes are not added again. */
  hours: number
  workedHours: number
  amount: number
  rows: number
}

export function rowTotals(rows: ExportRow[]): FileTotals {
  let hours = 0
  let worked = 0
  let amount = 0
  for (const r of rows) {
    if (BASE_WORKED.includes(r.payCode)) worked += r.hours
    if (BASE_WORKED.includes(r.payCode) || BASE_LEAVE.includes(r.payCode)) hours += r.hours
    amount += r.amount
  }
  return { hours: round2(hours), workedHours: round2(worked), amount: round2(amount), rows: rows.length }
}

/** What the file must add up to, from the approved timecards themselves (not from the rows). */
export function cardTotals(snapshot: PayrollSnapshot): { workedHours: number; amount: number } {
  return {
    workedHours: round2(snapshot.employees.reduce((s, e) => s + e.paidHours, 0)),
    amount: round2(snapshot.employees.reduce((s, e) => s + e.grossPay, 0) + snapshot.adjustments.reduce((s, a) => s + a.amount, 0)),
  }
}

/** Problems found when the rows do not add up to the approved timecards. Empty when they reconcile to the cent. */
export function reconcile(snapshot: PayrollSnapshot, rows: ExportRow[]): Problem[] {
  const want = cardTotals(snapshot)
  const got = rowTotals(rows)
  const problems: Problem[] = []
  if (Math.abs(want.amount - got.amount) > 0.005) problems.push({ kind: 'mismatch', message: `The file adds up to $${got.amount.toFixed(2)} but the approved timecards add up to $${want.amount.toFixed(2)}.` })
  // Hours are checked person by person. A timecard's paid hours and its pay-code hours are each rounded to a hundredth of an
  // hour, so they can differ by a hundredth; anything more means a row is missing or wrong.
  for (const e of snapshot.employees) {
    const worked = round2(rows.filter((r) => !r.adjustment && r.employeeId === e.employeeId && BASE_WORKED.includes(r.payCode)).reduce((sum, r) => sum + r.hours, 0))
    if (Math.abs(worked - e.paidHours) > 0.0105) problems.push({ kind: 'mismatch', employeeId: e.employeeId, message: `${e.name}: the file has ${worked} worked hours but the timecard has ${e.paidHours}.` })
  }
  return problems
}

const pad = (n: number): string => String(n).padStart(2, '0')

export function formatDate(iso: string, fmt: DateFormat): string {
  const [y, m, d] = iso.split('-').map(Number)
  switch (fmt) {
    case 'YYYY-MM-DD':
      return `${y}-${pad(m)}-${pad(d)}`
    case 'M/D/YYYY':
      return `${m}/${d}/${y}`
    case 'DD/MM/YYYY':
      return `${pad(d)}/${pad(m)}/${y}`
    default:
      return `${pad(m)}/${pad(d)}/${y}`
  }
}

function csvCell(value: string, delimiter: string): string {
  return value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** Plain text of a file name pattern: {period_start}, {period_end}, {version}, {community}. Unsafe characters become "_". */
export function fileNameFor(pattern: string, snapshot: Pick<PayrollSnapshot, 'periodStart' | 'periodEnd' | 'community'>, version: number): string {
  return pattern
    .replace(/\{period_start\}/g, snapshot.periodStart.replace(/-/g, ''))
    .replace(/\{period_end\}/g, snapshot.periodEnd.replace(/-/g, ''))
    .replace(/\{version\}/g, String(version))
    .replace(/\{community\}/g, snapshot.community)
    .replace(/[^A-Za-z0-9._-]+/g, '_')
}

function cellValue(key: ColumnKey, r: ExportRow, snapshot: PayrollSnapshot, profile: ExportProfile, version: number): string {
  const fixed = (n: number) => n.toFixed(profile.decimals)
  switch (key) {
    case 'employee_id':
      return r.employeeId
    case 'payroll_id':
      return r.payrollId
    case 'employee_name':
      return r.employeeName
    case 'position':
      return r.position
    case 'period_start':
      return formatDate(snapshot.periodStart, profile.dateFormat)
    case 'period_end':
      return formatDate(snapshot.periodEnd, profile.dateFormat)
    case 'date':
      return r.date ? formatDate(r.date, profile.dateFormat) : ''
    case 'pay_code':
      return r.payCode
    case 'earning_code':
      return r.earningCode
    case 'earning_name':
      return r.earningName
    case 'hours':
      return profile.valueType === 'amounts' ? '' : fixed(r.hours)
    case 'amount':
      return profile.valueType === 'hours' ? '' : fixed(r.amount)
    case 'adjustment':
      return r.adjustment ? 'Yes' : 'No'
    case 'adjustment_for':
      return r.adjustmentFor ? formatDate(r.adjustmentFor, profile.dateFormat) : ''
    case 'version':
      return String(version)
  }
}

export interface RenderedFile {
  fileName: string
  contents: string
  rows: ExportRow[]
  totals: FileTotals
}

/** Turns a snapshot into the file text by the profile. The same snapshot, profile and version always give the same text. */
export function renderFile(snapshot: PayrollSnapshot, profile: ExportProfile, codeMap: CodeMapEntry[], version: number): RenderedFile {
  const rows = buildRows(snapshot, profile, codeMap)
  const lines: string[] = []
  const d = profile.delimiter || ','
  if (profile.headerRow) lines.push(profile.columns.map((c) => csvCell(c.header, d)).join(d))
  for (const r of rows) lines.push(profile.columns.map((c) => csvCell(cellValue(c.key, r, snapshot, profile, version), d)).join(d))
  return { fileName: fileNameFor(profile.fileNamePattern, snapshot, version), contents: lines.join('\r\n') + '\r\n', rows, totals: rowTotals(rows) }
}

/** SHA-256 of a text, as lowercase hex. */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** The next version number for a period: one more than the highest already sent. */
export function nextVersion(existingVersions: number[]): number {
  return existingVersions.length === 0 ? 1 : Math.max(...existingVersions) + 1
}

/** "0.00" -> 2, "0.0" -> 1, "0" -> 0. */
export function decimalsOf(numberFormat: string): number {
  const m = /\.(0+)/.exec(numberFormat)
  return m ? m[1].length : 0
}

export function dateFormatOf(text: string): DateFormat {
  return text === 'YYYY-MM-DD' || text === 'M/D/YYYY' || text === 'DD/MM/YYYY' ? text : 'MM/DD/YYYY'
}

// ---------------------------------------------------------------- helpers for re-sending and previewing

/** The saved cards a snapshot was made from, so a re-send can be checked (pay codes mapped, columns present) the same way. */
export function cardsFromSnapshot(s: PayrollSnapshot): ExportCard[] {
  return s.employees.map((e) => ({
    employeeId: e.employeeId,
    employeeName: e.name,
    payrollId: e.payrollId,
    position: e.position,
    isAgency: false,
    status: 'director_approved' as const,
    paidHours: e.paidHours,
    grossPay: e.grossPay,
    totals: e.totals,
    lines: Object.entries(e.byDate).map(([date, codes]) => ({ date, codes })),
    supervisorBy: e.supervisorBy,
    supervisorSig: e.supervisorSig,
    directorBy: e.directorBy,
    directorSig: e.directorSig,
  }))
}

/** Made-up data for the profile editor's preview when no approved timecards exist yet. Clearly labelled sample data on screen. */
export function sampleSnapshot(community: string): PayrollSnapshot {
  const t = (c: Partial<Record<PayCode, [number, number]>>): CodeTotals => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { hours: v![0], amount: v![1] }])) as CodeTotals
  const mk = (id: string, name: string, payrollId: string, position: string, totals: CodeTotals, hours: number, gross: number, date: string): SnapshotEmployee => ({
    employeeId: id,
    payrollId,
    name,
    position,
    paidHours: hours,
    grossPay: gross,
    totals,
    byDate: { [date]: totals },
    supervisorBy: 'Sample Supervisor',
    supervisorSig: 'ES-SAMPLE1',
    directorBy: 'Sample Director',
    directorSig: 'ES-SAMPLE2',
  })
  return {
    v: 1,
    community,
    periodId: 'sample',
    periodStart: '2026-11-15',
    periodEnd: '2026-11-28',
    takenAt: 0,
    employees: [
      mk('s1', 'Sample Person', 'E-0001', 'CNA', t({ REG: [72, 1440], EVE: [36, 54] }), 72, 1494, '2026-11-18'),
      mk('s2', 'Example Worker', 'E-0002', 'LPN', t({ REG: [40, 1320], OT: [6, 297], SICK: [8, 264] }), 46, 1881, '2026-11-20'),
    ],
    adjustments: [],
  }
}
