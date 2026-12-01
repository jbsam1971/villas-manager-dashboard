// Tests for the payroll export (src/lib/timekeeping/payroll.ts, pdf.ts, payrollSummary.ts). Plain Node, no platform.
//
// Run from `villas-manager-dashboard`:
//   node_modules/.bin/rolldown tests/payroll.test.ts --format cjs --platform node --file "$TEMP/payroll.test.cjs" && node "$TEMP/payroll.test.cjs"

import assert from 'node:assert/strict'
import { buildRows, buildSnapshot, cardTotals, DEFAULT_COLUMNS, decimalsOf, fileNameFor, formatDate, nextVersion, reconcile, renderFile, rowTotals, sha256Hex, validateExport } from '../src/lib/timekeeping/payroll.ts'
import type { CodeMapEntry, ExportCard, ExportProfile, PayrollAdjustment, ValidateInput } from '../src/lib/timekeeping/payroll.ts'
import { buildTextPdf, CHARS_PER_LINE, LINES_PER_PAGE } from '../src/lib/timekeeping/pdf.ts'
import { buildSummaryPdf, summaryLines } from '../src/lib/timekeeping/payrollSummary.ts'
import { PAY_CODES } from '../src/lib/timekeeping/types.ts'
import type { PayCode } from '../src/lib/timekeeping/types.ts'

let passed = 0
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (err) {
    console.error(`FAIL  ${name}\n      ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}

// ---------------------------------------------------------------- fixtures

const PERIOD = { id: 'P1', start: '2026-11-15', end: '2026-11-28', status: 'open' as const }

const CODE_MAP: CodeMapEntry[] = PAY_CODES.map((c) => ({ ourCode: c, earningCode: `E_${c}`, earningName: `Earning ${c}`, active: true }))

const PROFILE: ExportProfile = {
  name: 'Generic CSV',
  provider: 'Generic CSV',
  granularity: 'per_employee',
  valueType: 'both',
  columns: DEFAULT_COLUMNS,
  dateFormat: 'MM/DD/YYYY',
  decimals: 2,
  fileNamePattern: 'payroll_{period_start}_{period_end}_v{version}.csv',
  delimiter: ',',
  headerRow: true,
}

type Codes = Partial<Record<PayCode, [number, number]>>
const totals = (c: Codes) => Object.fromEntries(Object.entries(c).map(([k, [h, a]]) => [k, { hours: h, amount: a }])) as ExportCard['totals']

/** Ana: 80 h regular + 10 h overtime, evening and Thanksgiving premiums; two days of lines that add up to the totals. */
function ana(over: Partial<ExportCard> = {}): ExportCard {
  const day1: Codes = { REG: [40, 800], EVE: [20, 30] }
  const day2: Codes = { REG: [40, 800], OT: [10, 300], EVE: [20, 30], HOL_WORKED: [8, 80] }
  const all: Codes = { REG: [80, 1600], OT: [10, 300], EVE: [40, 60], HOL_WORKED: [8, 80] }
  return {
    employeeId: 'e1',
    employeeName: 'Ana Ruiz',
    payrollId: 'P-100',
    position: 'CMA',
    isAgency: false,
    status: 'director_approved',
    paidHours: 90,
    grossPay: 2040,
    totals: totals(all),
    lines: [
      { date: '2026-11-17', codes: totals(day1) },
      { date: '2026-11-26', codes: totals(day2) },
    ],
    supervisorBy: 'Cara Crane',
    supervisorSig: 'ES-AAA',
    directorBy: 'Community Director',
    directorSig: 'ES-BBB',
    ...over,
  }
}

function ben(over: Partial<ExportCard> = {}): ExportCard {
  const all: Codes = { REG: [45.5, 910], SICK: [8, 160] }
  return {
    employeeId: 'e2',
    employeeName: 'Ben Okoro',
    payrollId: 'P-200',
    position: 'CNA',
    isAgency: false,
    status: 'director_approved',
    paidHours: 45.5,
    grossPay: 1070,
    totals: totals(all),
    lines: [
      { date: '2026-11-18', codes: totals({ REG: [45.5, 910] }) },
      { date: '2026-11-19', codes: totals({ SICK: [8, 160] }) },
    ],
    supervisorBy: 'Cara Crane',
    supervisorSig: 'ES-CCC',
    directorBy: 'Community Director',
    directorSig: 'ES-DDD',
    ...over,
  }
}

function input(over: Partial<ValidateInput> = {}): ValidateInput {
  return {
    period: PERIOD,
    today: '2026-12-01',
    expectedEmployeeIds: [{ id: 'e1', name: 'Ana Ruiz' }, { id: 'e2', name: 'Ben Okoro' }],
    cards: [ana(), ben()],
    codeMap: CODE_MAP,
    profile: PROFILE,
    adjustments: [],
    payrollIds: { e1: 'P-100', e2: 'P-200' },
    ...over,
  }
}

const adjustment = (over: Partial<PayrollAdjustment> = {}): PayrollAdjustment => ({ id: 'adj1', employeeId: 'e1', employeeName: 'Ana Ruiz', originalPeriod: '2026-11-15', targetPeriodId: 'P1', payCode: 'REG', hours: 2, amount: 40, reason: 'Missed hours found after export', exportId: null, ...over })

const snap = (over: Partial<Parameters<typeof buildSnapshot>[0]> = {}) => buildSnapshot({ community: 'Villas', period: PERIOD, takenAt: 1, cards: [ana(), ben()], adjustments: [], payrollIds: {}, ...over })

async function main() {
  console.log('Payroll export')

  // ---- readiness
  await test('a period with everything approved, mapped and with payroll IDs has no problems', () => {
    assert.deepEqual(validateExport(input()), [])
  })
  await test('blocked when a pay code is not mapped, and it names the code', () => {
    const p = validateExport(input({ codeMap: CODE_MAP.filter((m) => m.ourCode !== 'EVE') }))
    assert.deepEqual(p.map((x) => x.kind), ['unmapped_code'])
    assert.equal(p[0].code, 'EVE')
    assert.match(p[0].message, /EVE/)
  })
  await test('an inactive or blank earning code counts as not mapped; unused codes need no mapping', () => {
    const blank = CODE_MAP.map((m) => (m.ourCode === 'OT' ? { ...m, earningCode: '  ' } : m))
    assert.deepEqual(validateExport(input({ codeMap: blank })).map((x) => x.code), ['OT'])
    const inactive = CODE_MAP.map((m) => (m.ourCode === 'SICK' ? { ...m, active: false } : m))
    assert.deepEqual(validateExport(input({ codeMap: inactive })).map((x) => x.code), ['SICK'])
    // DT, WKND, PTO, BONUS are not on anyone's card, so leaving them unmapped is fine.
    assert.deepEqual(validateExport(input({ codeMap: CODE_MAP.filter((m) => ['REG', 'OT', 'EVE', 'HOL_WORKED', 'SICK'].includes(m.ourCode)) })), [])
  })
  await test('blocked when an employee has no payroll ID, listing each person', () => {
    const p = validateExport(input({ cards: [ana({ payrollId: null }), ben({ payrollId: '  ' })] }))
    assert.deepEqual(p.map((x) => [x.kind, x.employeeId]), [['missing_payroll_id', 'e1'], ['missing_payroll_id', 'e2']])
    assert.match(p[0].message, /Ana Ruiz has no payroll ID/)
  })
  await test('blocked when someone is not signed off, or has no timecard at all', () => {
    const p = validateExport(input({ cards: [ana(), ben({ status: 'supervisor_approved' })] }))
    assert.match(p[0].message, /Ben Okoro's timecard is not signed off/)
    const missing = validateExport(input({ cards: [ana()] }))
    assert.match(missing[0].message, /Ben Okoro has no approved timecard/)
  })
  await test('blocked while the period is still running, and when it was already sent unless re-sending', () => {
    assert.equal(validateExport(input({ today: '2026-11-28' }))[0].kind, 'period_not_ended')
    const sent = validateExport(input({ period: { ...PERIOD, status: 'exported' } }))
    assert.equal(sent[0].kind, 'already_exported')
    assert.deepEqual(validateExport(input({ period: { ...PERIOD, status: 'exported' }, resend: true })), [])
  })
  await test('agency workers are ignored: they are never exported to payroll and need no payroll ID', () => {
    const agency = ana({ employeeId: 'ag', employeeName: 'Rita (agency)', payrollId: null, isAgency: true, status: 'open' })
    assert.deepEqual(validateExport(input({ cards: [ana(), ben(), agency] })), [])
    assert.equal(snap({ cards: [ana(), ben(), agency] }).employees.length, 2)
  })
  await test('an adjustment for someone with no payroll ID blocks the export', () => {
    const p = validateExport(input({ adjustments: [adjustment({ employeeId: 'e9', employeeName: 'Zed' })], payrollIds: { e9: null } }))
    assert.match(p[0].message, /Zed has an adjustment but no payroll ID/)
  })
  await test('an adjustment pay code must be mapped too', () => {
    const p = validateExport(input({ adjustments: [adjustment({ payCode: 'BONUS' })], codeMap: CODE_MAP.filter((m) => m.ourCode !== 'BONUS') }))
    assert.equal(p[0].code, 'BONUS')
  })

  // ---- the snapshot
  await test('the snapshot is frozen: changing a timecard afterwards cannot change it', () => {
    const cards = [ana(), ben()]
    const s = buildSnapshot({ community: 'Villas', period: PERIOD, takenAt: 1, cards, adjustments: [], payrollIds: {} })
    const before = JSON.stringify(s)
    cards[0].totals.REG!.amount = 999999
    cards[0].grossPay = 1
    cards[0].lines[0].codes.REG!.hours = 0
    assert.equal(JSON.stringify(s), before)
  })
  await test('the snapshot only takes adjustments for this period that nobody has exported yet', () => {
    const s = snap({ adjustments: [adjustment(), adjustment({ id: 'a2', exportId: 'X1' }), adjustment({ id: 'a3', targetPeriodId: 'P9' })], payrollIds: { e1: 'P-100' } })
    assert.deepEqual(s.adjustments.map((a) => a.id), ['a1'.replace('a1', 'adj1')])
    assert.equal(s.adjustments[0].payrollId, 'P-100')
  })
  await test('employees are sorted by name; per-day lines add up to the card totals', () => {
    const s = snap({ cards: [ben(), ana()] })
    assert.deepEqual(s.employees.map((e) => e.name), ['Ana Ruiz', 'Ben Okoro'])
    const a = s.employees[0]
    const reg = Object.values(a.byDate).reduce((sum, d) => sum + (d.REG?.hours ?? 0), 0)
    assert.equal(reg, a.totals.REG!.hours)
  })

  // ---- rows, totals and reconciliation
  await test('per-employee rows: one row per person and pay code', () => {
    const rows = buildRows(snap(), PROFILE, CODE_MAP)
    assert.equal(rows.filter((r) => r.employeeId === 'e1').length, 4)
    assert.equal(rows.filter((r) => r.employeeId === 'e2').length, 2)
    assert.ok(rows.every((r) => r.date === null))
    assert.equal(rows.find((r) => r.payCode === 'EVE')?.earningCode, 'E_EVE')
  })
  await test('per-day rows split the same totals by work date', () => {
    const rows = buildRows(snap(), { ...PROFILE, granularity: 'per_day' }, CODE_MAP)
    assert.ok(rows.every((r) => r.date !== null))
    const perEmployee = rowTotals(buildRows(snap(), PROFILE, CODE_MAP))
    const perDay = rowTotals(rows)
    assert.deepEqual({ ...perDay, rows: 0 }, { ...perEmployee, rows: 0 })
    assert.ok(perDay.rows > perEmployee.rows)
  })
  await test('file totals: base hours are counted once (premium codes are paid on top), amounts include everything', () => {
    const t = rowTotals(buildRows(snap(), PROFILE, CODE_MAP))
    assert.equal(t.workedHours, 135.5) // 80 + 10 + 45.5
    assert.equal(t.hours, 143.5) // plus 8 sick hours
    assert.equal(t.amount, 3110) // 2040 + 1070
    assert.equal(t.rows, 6)
  })
  await test('the file reconciles to the approved timecards to the cent', () => {
    const s = snap()
    assert.deepEqual(reconcile(s, buildRows(s, PROFILE, CODE_MAP)), [])
    assert.deepEqual(cardTotals(s), { workedHours: 135.5, amount: 3110 })
  })
  await test('reconciliation catches rows that do not add up (a dropped row, a changed amount)', () => {
    const s = snap()
    const rows = buildRows(s, PROFILE, CODE_MAP)
    assert.equal(reconcile(s, rows.slice(1)).length > 0, true)
    const changed = rows.map((r, i) => (i === 0 ? { ...r, amount: r.amount + 0.02 } : r))
    assert.match(reconcile(s, changed)[0].message, /adds up to \$3110\.02 but the approved timecards add up to \$3110\.00/)
  })
  await test('hours are checked person by person: a hundredth of rounding is fine, a missing or wrong row is not', () => {
    const ok = snap({ cards: [ana({ paidHours: 90.01 }), ben({ paidHours: 45.49 })] })
    assert.deepEqual(reconcile(ok, buildRows(ok, PROFILE, CODE_MAP)), [])
    const off = snap({ cards: [ana({ paidHours: 90.05 }), ben()] })
    const problems = reconcile(off, buildRows(off, PROFILE, CODE_MAP))
    assert.equal(problems.length, 1)
    assert.match(problems[0].message, /Ana Ruiz: the file has 90 worked hours but the timecard has 90\.05/)
    assert.equal(problems[0].employeeId, 'e1')
    const rows = buildRows(snap(), PROFILE, CODE_MAP).filter((r) => r.employeeId !== 'e2')
    assert.ok(reconcile(snap(), rows).some((p) => p.employeeId === 'e2'))
  })
  await test('adjustments are rows flagged Yes and count in the totals; reconciliation expects them', () => {
    const s = snap({ adjustments: [adjustment()], payrollIds: { e1: 'P-100' } })
    const rows = buildRows(s, PROFILE, CODE_MAP)
    const adj = rows.filter((r) => r.adjustment)
    assert.equal(adj.length, 1)
    assert.equal(adj[0].adjustmentFor, '2026-11-15')
    assert.equal(rowTotals(rows).amount, 3150)
    assert.deepEqual(reconcile(s, rows), [])
  })
  await test('a negative adjustment takes money back', () => {
    const s = snap({ adjustments: [adjustment({ hours: -1, amount: -20 })], payrollIds: { e1: 'P-100' } })
    assert.equal(rowTotals(buildRows(s, PROFILE, CODE_MAP)).amount, 3090)
    assert.deepEqual(reconcile(s, buildRows(s, PROFILE, CODE_MAP)), [])
  })

  // ---- the file
  await test('the file follows the profile: header, column order, formats', () => {
    const f = renderFile(snap(), PROFILE, CODE_MAP, 1)
    const lines = f.contents.split('\r\n')
    assert.equal(lines[0], 'Employee ID,Payroll ID,Employee Name,Period Start,Period End,Pay Code,Earning Code,Hours,Amount')
    assert.equal(lines[1], 'e1,P-100,Ana Ruiz,11/15/2026,11/28/2026,REG,E_REG,80.00,1600.00')
    assert.equal(lines.length, 8) // header + 6 rows + trailing empty
    assert.equal(f.fileName, 'payroll_20261115_20261128_v1.csv')
  })
  await test('profile changes need no code: other columns, headers, delimiter, date and number formats, no header row', () => {
    const profile: ExportProfile = { ...PROFILE, columns: [{ key: 'payroll_id', header: 'EmpNo' }, { key: 'earning_code', header: 'Earn' }, { key: 'hours', header: 'Hrs' }, { key: 'period_end', header: 'End' }], delimiter: ';', dateFormat: 'YYYY-MM-DD', decimals: 1, headerRow: false }
    const f = renderFile(snap(), profile, CODE_MAP, 2)
    assert.equal(f.contents.split('\r\n')[0], 'P-100;E_REG;80.0;2026-11-28')
    assert.equal(renderFile(snap(), { ...profile, headerRow: true }, CODE_MAP, 2).contents.split('\r\n')[0], 'EmpNo;Earn;Hrs;End')
  })
  await test('value type: hours-only and amounts-only files leave the other column empty', () => {
    const h = renderFile(snap(), { ...PROFILE, valueType: 'hours' }, CODE_MAP, 1).contents.split('\r\n')[1]
    assert.ok(h.endsWith('80.00,'))
    const a = renderFile(snap(), { ...PROFILE, valueType: 'amounts' }, CODE_MAP, 1).contents.split('\r\n')[1]
    assert.ok(a.endsWith(',,1600.00'))
  })
  await test('per-day files carry the work date; adjustment columns say Yes and which period', () => {
    const profile: ExportProfile = { ...PROFILE, granularity: 'per_day', columns: [{ key: 'employee_name', header: 'N' }, { key: 'date', header: 'D' }, { key: 'adjustment', header: 'Adj' }, { key: 'adjustment_for', header: 'For' }, { key: 'version', header: 'V' }] }
    const s = snap({ adjustments: [adjustment()], payrollIds: { e1: 'P-100' } })
    const lines = renderFile(s, profile, CODE_MAP, 3).contents.split('\r\n')
    assert.equal(lines[1], 'Ana Ruiz,11/17/2026,No,,3')
    assert.ok(lines.some((l) => l === 'Ana Ruiz,,Yes,11/15/2026,3'))
  })
  await test('commas, quotes and line breaks in a name are quoted so the file stays valid', () => {
    const s = snap({ cards: [ana({ employeeName: 'Ruiz, "Ana"\nJr' }), ben()] })
    const line = renderFile(s, PROFILE, CODE_MAP, 1).contents
    assert.match(line, /"Ruiz, ""Ana""\nJr"/)
  })
  await test('file name patterns and unsafe characters', () => {
    assert.equal(fileNameFor('{community}-{period_start}-v{version}.csv', { periodStart: '2026-11-15', periodEnd: '2026-11-28', community: 'The Villas' }, 4), 'The_Villas-20261115-v4.csv')
    assert.equal(fileNameFor('a/b:c.csv', { periodStart: '2026-11-15', periodEnd: '2026-11-28', community: 'x' }, 1), 'a_b_c.csv')
  })
  await test('date formats', () => {
    assert.equal(formatDate('2026-03-05', 'MM/DD/YYYY'), '03/05/2026')
    assert.equal(formatDate('2026-03-05', 'M/D/YYYY'), '3/5/2026')
    assert.equal(formatDate('2026-03-05', 'DD/MM/YYYY'), '05/03/2026')
    assert.equal(formatDate('2026-03-05', 'YYYY-MM-DD'), '2026-03-05')
    assert.equal(decimalsOf('0.00'), 2)
    assert.equal(decimalsOf('0'), 0)
  })

  // ---- checksum, versions, re-export
  await test('sha256 matches the known value for "abc"', async () => {
    assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
  await test('snapshot immutability: re-sending from the same snapshot gives a byte-identical file and the same checksum', async () => {
    const s = snap()
    const a = renderFile(s, PROFILE, CODE_MAP, 1)
    const b = renderFile(s, PROFILE, CODE_MAP, 1)
    assert.equal(await sha256Hex(a.contents), await sha256Hex(b.contents))
    assert.equal(a.contents, b.contents)
  })
  await test('re-export versions: the next version is one higher; a new version changes the file name and the version column, not the money', async () => {
    assert.equal(nextVersion([]), 1)
    assert.equal(nextVersion([1, 2]), 3)
    assert.equal(nextVersion([3, 1]), 4)
    const s = snap()
    const v1 = renderFile(s, PROFILE, CODE_MAP, 1)
    const v2 = renderFile(s, PROFILE, CODE_MAP, 2)
    assert.notEqual(v1.fileName, v2.fileName)
    assert.deepEqual(v1.totals, v2.totals)
    // The default profile has no version column, so the data is identical; the checksum of the content matches.
    assert.equal(await sha256Hex(v1.contents), await sha256Hex(v2.contents))
    const withVersion: ExportProfile = { ...PROFILE, columns: [...PROFILE.columns, { key: 'version', header: 'Version' }] }
    assert.notEqual(await sha256Hex(renderFile(s, withVersion, CODE_MAP, 1).contents), await sha256Hex(renderFile(s, withVersion, CODE_MAP, 2).contents))
  })
  await test('an adjustment already exported is not included again in the next snapshot', () => {
    const exported = adjustment({ exportId: 'EXP-1' })
    const s = snap({ adjustments: [exported], payrollIds: { e1: 'P-100' } })
    assert.equal(s.adjustments.length, 0)
    assert.equal(rowTotals(buildRows(s, PROFILE, CODE_MAP)).amount, 3110)
  })

  // ---- the PDF
  const meta = { version: 1, reason: '', fileName: 'payroll_20261115_20261128_v1.csv', checksum: 'a'.repeat(64), sentBy: 'Manager', sentAt: '12/01/2026 10:40AM', delivery: 'Download', agency: [{ name: 'Rita Gomez', hours: 45.4, amount: 1271.2 }] }
  await test('summary lines list totals by pay code, by employee with approvers, the file checksum and the agency note', () => {
    const s = snap({ adjustments: [adjustment()], payrollIds: { e1: 'P-100' } })
    const text = summaryLines(s, buildRows(s, PROFILE, CODE_MAP), meta).map((l) => l.text).join('\n')
    assert.match(text, /PAYROLL SUMMARY/)
    assert.match(text, /Version 1/)
    assert.match(text, /Ana Ruiz {2}\(payroll ID P-100, CMA\)/)
    assert.match(text, /supervisor Cara Crane \(ES-AAA\); director Community Director \(ES-BBB\)/)
    assert.match(text, /Gross: \$3,150\.00/)
    assert.match(text, /ADJUSTMENTS FOR EARLIER PERIODS/)
    assert.match(text, /AGENCY HOURS \(invoiced to the agency, NOT in the payroll file\)/)
    assert.match(text, new RegExp('a'.repeat(64)))
  })
  await test('a reason for a re-export is shown on the summary', () => {
    const s = snap()
    const text = summaryLines(s, buildRows(s, PROFILE, CODE_MAP), { ...meta, version: 2, reason: 'Provider asked for a new file' }).map((l) => l.text).join('\n')
    assert.match(text, /Version 2/)
    assert.match(text, /Reason for this version: Provider asked for a new file/)
  })
  function pdfText(b: Uint8Array): string {
    return [...b].map((c) => String.fromCharCode(c)).join('')
  }
  await test('the PDF is well formed: header, trailer, and every xref offset points at its object', () => {
    const s = snap()
    const text = pdfText(buildSummaryPdf(s, buildRows(s, PROFILE, CODE_MAP), meta))
    assert.ok(text.startsWith('%PDF-1.4'))
    assert.ok(text.trimEnd().endsWith('%%EOF'))
    const startxref = Number(/startxref\n(\d+)\n/.exec(text)![1])
    assert.ok(text.slice(startxref).startsWith('xref'))
    const entries = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]))
    assert.ok(entries.length >= 6)
    entries.forEach((off, i) => assert.ok(text.slice(off).startsWith(`${i + 1} 0 obj`), `object ${i + 1} at ${off}`))
    assert.match(text, /\/Count 1/)
  })
  await test('the PDF holds the visible text and long documents paginate', () => {
    const s = snap()
    const small = pdfText(buildSummaryPdf(s, buildRows(s, PROFILE, CODE_MAP), meta))
    assert.match(small, /Ana Ruiz/)
    assert.match(small, /Page 1 of 1/)
    const many = Array.from({ length: LINES_PER_PAGE * 2 + 5 }, (_, i) => ({ text: `line ${i}` }))
    const big = pdfText(buildTextPdf(many, 'footer'))
    assert.match(big, /\/Count 3/)
    assert.match(big, /Page 3 of 3/)
  })
  await test('a line longer than the page is wrapped, not cut off', () => {
    const words = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ')
    const t = pdfText(buildTextPdf([{ text: words }], 'f'))
    const shown = [...t.matchAll(/\((word[^)]*)\) Tj/g)].map((m) => m[1])
    assert.ok(shown.length >= 2)
    assert.ok(shown.every((l) => l.length <= CHARS_PER_LINE))
    assert.equal(shown.join(' '), words)
  })
  await test('PDF text is escaped: brackets, backslashes and non-Latin letters never break the file', () => {
    const t = pdfText(buildTextPdf([{ text: 'Jo (Jr) \\ Zoë – “quoted”' }], 'f'))
    assert.match(t, /\(Jo \\\(Jr\\\) \\\\ Zo\? - \?quoted\?\) Tj/)
  })

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
}

void main()
