// One-off: remove duplicate Schedule Shift rows (same person, date and start) created by a restore that ran when
// reads were capped at 100 rows. Keeps the earliest row of each pair. Run from the signed-in browser pane.
import { readShiftRows, mapShiftRow } from '../src/lib/scheduleData.ts'
import { deleteRow } from '../src/lib/scheduleWrite.ts'

async function run(dryRun: boolean): Promise<string[]> {
  const rows = await readShiftRows()
  const seen = new Map<string, { id: string; n: number }>()
  const doomed: string[] = []
  const order = (id: string) => Number(id.split('_')[1] ?? id.split('___')[1] ?? 0)
  for (const r of [...rows].sort((a, b) => order(a.id) - order(b.id))) {
    const m = mapShiftRow(r)
    if (!m || !m.shift.employeeId) continue
    const key = `${m.shift.employeeId}|${m.shift.date}|${m.shift.startMin}|${m.shift.status}`
    if (seen.has(key)) doomed.push(r.id)
    else seen.set(key, { id: r.id, n: order(r.id) })
  }
  if (!dryRun) for (const id of doomed) await deleteRow(id)
  return [`rows ${rows.length}`, `duplicates ${doomed.length}${dryRun ? ' (not deleted)' : ' deleted'}`]
}
;(window as unknown as { __dedupe: unknown }).__dedupe = (dry: boolean) => run(dry).catch((e) => ['ERROR ' + (e?.message ?? e)])
