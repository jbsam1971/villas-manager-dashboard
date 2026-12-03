import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { csvFileName, filterRows, formatCell, sortRows, toCsv } from '../lib/reports/format.ts'
import { findReport } from '../lib/reports/registry.ts'
import type { FilterOption, FilterValues, ReportResult } from '../lib/reports/types.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './reports.css'

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Saves text as a file the person downloads (they clicked Export, so the browser offers it). */
function download(name: string, text: string): void {
  const blob = new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** One report: its filters, a Run button, headline figures, the table (sortable, quick filter), Print and Export. */
export function ReportPage({ group, report }: { group?: string; report?: string }) {
  const found = findReport(group ?? '', report ?? '')
  const [values, setValues] = useState<FilterValues>({})
  const [options, setOptions] = useState<Record<string, FilterOption[]>>({})
  const [result, setResult] = useState<ReportResult | null>(null)
  const [ranAt, setRanAt] = useState<Date | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<{ message: string; code?: string } | null>(null)
  const [sort, setSort] = useState<{ col: number; dir: 'asc' | 'desc' } | null>(null)
  const [quick, setQuick] = useState('')
  const runId = useRef(0)

  const run = async (v: FilterValues) => {
    if (!found) return
    const id = ++runId.current
    setBusy(true)
    setError(null)
    try {
      const r = await found.def.run(v)
      if (id !== runId.current) return
      setResult(r)
      setRanAt(new Date())
      setSort(null)
    } catch (e) {
      if (id !== runId.current) return
      setError({ message: e instanceof Error ? e.message : String(e), code: e instanceof GqlError ? e.code : undefined })
    } finally {
      if (id === runId.current) setBusy(false)
    }
  }

  // Open: load the choices for any filter that needs them, set the starting values, and run once.
  useEffect(() => {
    if (!found) return
    let cancelled = false
    setResult(null)
    setQuick('')
    ;(async () => {
      const loaded: Record<string, FilterOption[]> = {}
      for (const f of found.def.filters) {
        if (f.kind !== 'select') continue
        try {
          loaded[f.id] = f.loadOptions ? await f.loadOptions() : f.options ?? []
        } catch {
          loaded[f.id] = f.options ?? []
        }
      }
      if (cancelled) return
      const start: FilterValues = {}
      for (const f of found.def.filters) {
        const wanted = f.defaultValue?.() ?? ''
        start[f.id] = f.kind === 'select' ? (loaded[f.id].some((o) => o.value === wanted) ? wanted : loaded[f.id][0]?.value ?? '') : wanted
      }
      setOptions(loaded)
      setValues(start)
      void run(start)
    })()
    return () => {
      cancelled = true
      runId.current++
    }
  }, [group, report])

  const rows = useMemo(() => {
    if (!result) return []
    const filtered = filterRows(result.rows, result.columns, quick)
    return sort ? sortRows(filtered, sort.col, sort.dir) : filtered
  }, [result, quick, sort])

  if (!found) {
    return (
      <div class="rpt-page">
        <h1>Reports</h1>
        <p class="rpt-lede">
          That report was not found. <Link href="/reports">Back to Reports</Link>
        </p>
      </div>
    )
  }
  const { def, group: g } = found

  const change = (id: string, value: string, runNow: boolean) => {
    const next = { ...values, [id]: value }
    setValues(next)
    if (runNow) void run(next)
  }

  return (
    <div class="rpt-page">
      <div class="rpt-crumbs rpt-noprint">
        <Link href="/reports">Reports</Link>
        <span aria-hidden="true">/</span>
        <Link href={`/reports/${g.id}`}>{g.title}</Link>
        <span aria-hidden="true">/</span>
        <span>{def.title}</span>
      </div>
      <div class="rpt-head">
        <div>
          <h1>{def.title}</h1>
          <p class="rpt-lede">{def.blurb}</p>
        </div>
        <div class="rpt-actions rpt-noprint">
          <button type="button" class="staff-button" disabled={!result} onClick={() => window.print()}>
            Print
          </button>
          <button type="button" class="staff-button" disabled={!result} onClick={() => result && download(csvFileName(def.title, localToday()), toCsv(result, rows))}>
            Export to Excel (CSV)
          </button>
        </div>
      </div>

      {def.filters.length > 0 && (
        <form
          class="rpt-filters rpt-noprint"
          onSubmit={(e) => {
            e.preventDefault()
            void run(values)
          }}
        >
          {def.filters.map((f) => (
            <label key={f.id} class="rpt-filter">
              <span class="staff-lbl">{f.label}</span>
              {f.kind === 'select' ? (
                <select value={values[f.id] ?? ''} onChange={(e) => change(f.id, (e.target as HTMLSelectElement).value, true)}>
                  {(options[f.id] ?? []).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input type={(f.kind === 'date' ? 'date' : 'text') as 'text'} placeholder={f.placeholder} value={values[f.id] ?? ''} onInput={(e) => change(f.id, (e.target as HTMLInputElement).value, f.kind === 'date')} />
              )}
            </label>
          ))}
          <button type="submit" class="staff-button staff-button-primary" disabled={busy}>
            {busy ? 'Running…' : 'Run report'}
          </button>
        </form>
      )}

      {error && (error.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">This report could not be run: {error.message}</p>)}
      {busy && !result && !error && <p class="rpt-lede">Running the report…</p>}

      {result && (
        <>
          {result.summaries && result.summaries.length > 0 && (
            <div class="rpt-summaries">
              {result.summaries.map((s) => (
                <div key={s.label} class={`rpt-summary${s.tone ? ` rpt-tone-${s.tone}` : ''}`}>
                  <span class="staff-sub">{s.label}</span>
                  <span class="rpt-summary-value">{s.value}</span>
                  {s.sub && <span class="staff-sub">{s.sub}</span>}
                </div>
              ))}
            </div>
          )}

          <div class="rpt-tablebar rpt-noprint">
            <input type="search" class="rpt-quick" placeholder="Search within this report" aria-label="Search within this report" value={quick} onInput={(e) => setQuick((e.target as HTMLInputElement).value)} />
            <span class="staff-count">
              {rows.length === result.rows.length ? `${rows.length} row${rows.length === 1 ? '' : 's'}` : `${rows.length} of ${result.rows.length} rows`}
              {ranAt ? ` · run ${ranAt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}
            </span>
          </div>
          <p class="rpt-printonly">
            {def.title} · run {ranAt?.toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
          </p>

          {result.rows.length === 0 ? (
            <p class="rpt-empty">Nothing to show for these choices.</p>
          ) : (
            <div class="rpt-tablewrap">
              <table class="rpt-table">
                <thead>
                  <tr>
                    {result.columns.map((c, i) => (
                      <th key={c.key} class={c.align === 'right' ? 'rpt-right' : ''} aria-sort={sort?.col === i ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                        <button type="button" class="rpt-sort" onClick={() => setSort((s) => (s && s.col === i ? (s.dir === 'asc' ? { col: i, dir: 'desc' } : null) : { col: i, dir: 'asc' }))}>
                          {c.label}
                          <span aria-hidden="true">{sort?.col === i ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}</span>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, ri) => (
                    <tr key={ri} class={r.tone ? `rpt-row-${r.tone}` : ''}>
                      {result.columns.map((c, i) => {
                        const text = formatCell(r.cells[i] ?? null, c)
                        return (
                          <td key={c.key} class={c.align === 'right' ? 'rpt-right' : ''}>
                            {i === 0 && r.href ? <Link href={r.href}>{text}</Link> : text}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
                {result.totals && (
                  <tfoot>
                    <tr>
                      {result.columns.map((c, i) => (
                        <td key={c.key} class={c.align === 'right' ? 'rpt-right' : ''}>
                          {formatCell(result.totals![i] ?? null, c)}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}

          {result.notes && result.notes.length > 0 && (
            <ul class="rpt-notes">
              {result.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
