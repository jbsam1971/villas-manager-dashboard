// Reports — turning cells into text, sorting rows and building a CSV file. Pure, tested in tests/reports.test.ts.

import type { Cell, Column, ReportResult, ReportRow } from './types.ts'

const round = (n: number, places: number): string => {
  const f = 10 ** places
  return (Math.round((n + Number.EPSILON) * f) / f).toFixed(places)
}

/** "$1,234.50", "12.5 h", "83.3%", "1,200" — what a cell looks like on screen and in the CSV. */
export function formatCell(cell: Cell, column: Pick<Column, 'format'>): string {
  if (cell === null || cell === undefined || cell === '') return ''
  if (typeof cell === 'string') return cell
  switch (column.format) {
    case 'money':
      return `${cell < 0 ? '-' : ''}$${Math.abs(Number(round(cell, 2))).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    case 'percent':
      return `${round(cell, 1)}%`
    case 'hours':
      return `${round(cell, 2)}`
    case 'number':
    default:
      return Number.isInteger(cell) ? cell.toLocaleString('en-US') : round(cell, 2)
  }
}

/** Sorts rows by one column: numbers as numbers, text with natural ordering ("Room 2" before "Room 10"); empty cells last. */
export function sortRows(rows: ReportRow[], column: number, direction: 'asc' | 'desc'): ReportRow[] {
  const sign = direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = a.cells[column] ?? null
    const y = b.cells[column] ?? null
    if (x === null && y === null) return 0
    if (x === null || x === '') return 1
    if (y === null || y === '') return -1
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign
    return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' }) * sign
  })
}

/** Keeps the rows where any cell contains the text (case does not matter). */
export function filterRows(rows: ReportRow[], columns: Column[], query: string): ReportRow[] {
  const q = query.trim().toLowerCase()
  if (!q) return rows
  return rows.filter((r) => r.cells.some((c, i) => formatCell(c, columns[i] ?? {}).toLowerCase().includes(q)))
}

const csvEscape = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

/** The report as a CSV file's text: a header row, the rows, then the totals row. Opens cleanly in Excel. */
export function toCsv(result: Pick<ReportResult, 'columns' | 'totals'>, rows: ReportRow[]): string {
  const lines: string[] = [result.columns.map((c) => csvEscape(c.label)).join(',')]
  for (const r of rows) lines.push(result.columns.map((c, i) => csvEscape(formatCell(r.cells[i] ?? null, c))).join(','))
  if (result.totals) lines.push(result.columns.map((c, i) => csvEscape(formatCell(result.totals![i] ?? null, c))).join(','))
  return lines.join('\r\n')
}

/** A file name for the download: "timecard-report-2026-12-03.csv". */
export function csvFileName(title: string, today: string): string {
  return `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${today}.csv`
}

/** A date as "Mar 14, 2022". Takes a Date or an 'YYYY-MM-DD' (or longer ISO) string; anything else is returned as given. */
export function dateText(d: Date | string | null | undefined): string {
  if (!d) return ''
  const date = typeof d === 'string' ? (/^\d{4}-\d{2}-\d{2}/.test(d) ? new Date(`${d.slice(0, 10)}T12:00:00`) : null) : d
  if (!date || Number.isNaN(date.getTime())) return typeof d === 'string' ? d : ''
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

/** "Nov 15 – Nov 28, 2026" from two ISO dates. */
export function periodLabel(start: string, end: string): string {
  const s = new Date(`${start}T12:00:00`)
  const e = new Date(`${end}T12:00:00`)
  const part = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return `${part(s)} – ${part(e)}, ${e.getFullYear()}`
}
