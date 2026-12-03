// Reports — the shapes every report uses. A report is a title, some filters, and a function that returns a table.
//
// Reports are grouped (Staff, Resident, Medication, Community). The screens (ReportGroup, ReportPage) are generic: they
// draw the filters, run the report, and show the table with sorting, a quick filter, Print and CSV export. A new report only
// needs a definition here and a `run` function.

export type GroupId = 'staff' | 'resident' | 'medication' | 'community'

/** A table cell: text, a number (formatted by its column), or empty. */
export type Cell = string | number | null

export type ColumnFormat = 'text' | 'number' | 'money' | 'percent' | 'hours'

export interface Column {
  key: string
  label: string
  /** Numbers and money read best right-aligned. */
  align?: 'left' | 'right'
  format?: ColumnFormat
}

export type Tone = 'high' | 'warn' | 'ok' | 'info'

export interface ReportRow {
  cells: Cell[]
  /** Makes the row a link (to a record, for example). */
  href?: string
  /** Colours the row: red for something to fix, amber for something to watch. */
  tone?: Tone
}

/** A headline figure shown above the table. */
export interface Summary {
  label: string
  value: string
  sub?: string
  tone?: Tone
}

export interface ReportResult {
  columns: Column[]
  rows: ReportRow[]
  /** A totals row shown under the table (same length as columns; null where a total makes no sense). */
  totals?: Cell[]
  summaries?: Summary[]
  /** Plain notes under the table: what the report counts, and what it cannot know. */
  notes?: string[]
}

export interface FilterOption {
  value: string
  label: string
}

export interface FilterDef {
  id: string
  label: string
  kind: 'select' | 'date' | 'text'
  /** Choices for a select; loaded when the report opens when `loadOptions` is given. */
  options?: FilterOption[]
  loadOptions?: () => Promise<FilterOption[]>
  /** Starting value (evaluated each time the report opens, so "today" is today). */
  defaultValue?: () => string
  placeholder?: string
}

export type FilterValues = Record<string, string>

export interface ReportDef {
  id: string
  group: GroupId
  title: string
  /** One plain sentence: the question this report answers. */
  blurb: string
  filters: FilterDef[]
  run: (values: FilterValues) => Promise<ReportResult>
}

export interface GroupDef {
  id: GroupId
  title: string
  blurb: string
  reports: ReportDef[]
}
