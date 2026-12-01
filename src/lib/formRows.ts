// Reading every row of a form.
//
// The platform returns at most 100 rows from one `formEntries` read, whatever `count` says, and reports the real
// total in `totalSize`. A read that ignores that silently loses everything past row 100 (the schedule once "lost"
// shifts this way). Use this for any read where the form can grow past 100 rows: pass a query that takes a `$start: Int`
// variable, passes `start: $start, count: 100` to `formEntries`, and selects `totalSize` beside `rows`.

import { gql } from './gql.ts'

export const PAGE_SIZE = 100

interface Page<R> {
  formEntries: { totalSize?: number | null; rows: R[] }
}

/** Reads every page of a `formEntries` query and returns all the rows. Pages after the first are fetched together. */
export async function fetchAllPages<R>(query: string, variables: Record<string, unknown>): Promise<R[]> {
  const first = await gql<Page<R>>(query, { ...variables, start: 0 })
  const rows = [...first.formEntries.rows]
  const total = first.formEntries.totalSize ?? rows.length
  if (rows.length < PAGE_SIZE || rows.length >= total) return rows
  const starts: number[] = []
  for (let s = PAGE_SIZE; s < total && s < 50_000; s += PAGE_SIZE) starts.push(s)
  const pages = await Promise.all(starts.map((s) => gql<Page<R>>(query, { ...variables, start: s })))
  for (const p of pages) rows.push(...p.formEntries.rows)
  return rows
}

/** Same as fetchAllPages, shaped like a single `formEntries` response so existing parsing code keeps working. */
export async function fetchAllAsResponse<R>(query: string, variables: Record<string, unknown>): Promise<{ formEntries: { rows: R[] } }> {
  return { formEntries: { rows: await fetchAllPages<R>(query, variables) } }
}
