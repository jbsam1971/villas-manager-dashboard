import { Link } from 'preact-router'
import { findGroup, REPORT_GROUPS } from '../lib/reports/registry.ts'
import './reports.css'

/** All four report groups. */
export function ReportsHub() {
  return (
    <div class="rpt-page">
      <div class="rpt-head">
        <h1>Reports</h1>
      </div>
      <p class="rpt-lede">
        Choose a group, then pick the report you need. To look back at the entries themselves, use <Link href="/history">Past Entries</Link>.
      </p>
      <div class="rpt-cards">
        {REPORT_GROUPS.map((g) => (
          <Link key={g.id} class="rpt-card" href={`/reports/${g.id}`}>
            <span class="rpt-card-title">{g.title}</span>
            <span class="rpt-card-blurb">{g.blurb}</span>
            <span class="rpt-card-count">
              {g.reports.length} report{g.reports.length === 1 ? '' : 's'}
            </span>
          </Link>
        ))}
      </div>
    </div>
  )
}

/** The list of reports in one group, to select from. */
export function ReportGroupPage({ group }: { group?: string }) {
  const g = findGroup(group ?? '')
  if (!g) {
    return (
      <div class="rpt-page">
        <h1>Reports</h1>
        <p class="rpt-lede">
          That group of reports was not found. <Link href="/reports">Back to Reports</Link>
        </p>
      </div>
    )
  }
  return (
    <div class="rpt-page">
      <div class="rpt-crumbs">
        <Link href="/reports">Reports</Link>
        <span aria-hidden="true">/</span>
        <span>{g.title}</span>
      </div>
      <div class="rpt-head">
        <h1>{g.title}</h1>
      </div>
      <p class="rpt-lede">{g.blurb}</p>
      <div class="rpt-list">
        {g.reports.map((r) => (
          <Link key={r.id} class="rpt-list-row" href={`/reports/${g.id}/${r.id}`}>
            <span class="rpt-list-main">
              <span class="rpt-list-title">{r.title}</span>
              <span class="rpt-list-blurb">{r.blurb}</span>
            </span>
            <span class="rpt-list-chevron" aria-hidden="true">
              ›
            </span>
          </Link>
        ))}
      </div>
    </div>
  )
}
