// Tests for the Morning Huddle rules (src/lib/huddle.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/huddle.test.ts --format cjs --platform node --file "$TEMP/huddle.test.cjs" && node "$TEMP/huddle.test.cjs"

import assert from 'node:assert/strict'
import {
  ACTION_FIELD,
  BLANK_ITEM,
  buildActionItemReport,
  buildHuddleLogReport,
  carriedOver,
  countItems,
  dayBefore,
  daysBetween,
  doneValues,
  groupProblems,
  itemStatus,
  logForDay,
  LOG_FIELD,
  medPassSummary,
  newItemValues,
  notesValues,
  parseItem,
  parseLog,
  raisedToday,
  recentLogs,
  sortItems,
  validateItem,
  validateNotes,
} from '../src/lib/huddle.ts'
import type { ActionItem, DoseFact, HuddleLog } from '../src/lib/huddle.ts'

let passed = 0
function test(name: string, fn: () => void) {
  try {
    fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (err) {
    console.error(`FAIL  ${name}\n      ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}

const TODAY = '2026-12-04'
const item = (over: Partial<ActionItem>): ActionItem => ({ id: 'x', version: 1, item: 'Call the pharmacy', owner: 'Dana', due: '2026-12-06', done: false, raised: '2026-12-03', doneOn: '', about: '', details: '', ...over })
const di = (name: string, value: unknown) => ({ name, value, valueAsString: typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value) })

test('an item is overdue after its due date, due today on it, and done wins over everything', () => {
  assert.equal(itemStatus(item({ due: '2026-12-03' }), TODAY), 'overdue')
  assert.equal(itemStatus(item({ due: TODAY }), TODAY), 'today')
  assert.equal(itemStatus(item({ due: '2026-12-05' }), TODAY), 'open')
  assert.equal(itemStatus(item({ due: '' }), TODAY), 'open')
  assert.equal(itemStatus(item({ due: '2026-12-01', done: true }), TODAY), 'done')
})

test('items are listed overdue first (oldest first), then due today, then later, then undated, then done', () => {
  const list = [
    item({ id: 'done', done: true, due: '2026-12-01' }),
    item({ id: 'undated', due: '' }),
    item({ id: 'later', due: '2026-12-09' }),
    item({ id: 'today', due: TODAY }),
    item({ id: 'late-new', due: '2026-12-03' }),
    item({ id: 'late-old', due: '2026-11-28' }),
  ]
  assert.deepEqual(sortItems(list, TODAY).map((a) => a.id), ['late-old', 'late-new', 'today', 'later', 'undated', 'done'])
})

test('the carry-over list is open items raised before today; today’s own items are listed apart', () => {
  const list = [item({ id: 'a', raised: '2026-12-02' }), item({ id: 'b', raised: TODAY }), item({ id: 'c', raised: '2026-12-01', done: true, doneOn: '2026-12-02' })]
  assert.deepEqual(carriedOver(list, TODAY).map((a) => a.id), ['a'])
  assert.deepEqual(raisedToday(list, TODAY).map((a) => a.id), ['b'])
})

test('the counts: open, overdue, due today, and closed in the last 7 days', () => {
  const list = [
    item({ due: '2026-12-01' }),
    item({ due: TODAY }),
    item({ due: '2026-12-10' }),
    item({ done: true, doneOn: '2026-12-02' }),
    item({ done: true, doneOn: '2026-11-20' }),
    item({ done: true, doneOn: '' }),
  ]
  assert.deepEqual(countItems(list, TODAY), { open: 3, overdue: 1, dueToday: 1, closedThisWeek: 1 })
})

test('a new item needs what, who and a real due date that is not in the past', () => {
  const ok = { ...BLANK_ITEM, item: 'Fix the door alarm', owner: 'Maintenance', due: '2026-12-05' }
  assert.deepEqual(validateItem(ok, TODAY), {})
  assert.deepEqual(validateItem({ ...ok, due: TODAY }, TODAY), {}, 'due today is fine')
  assert.ok(validateItem({ ...ok, item: '  ' }, TODAY).item)
  assert.ok(validateItem({ ...ok, owner: '' }, TODAY).owner)
  assert.ok(validateItem({ ...ok, due: '' }, TODAY).due)
  assert.ok(validateItem({ ...ok, due: '2026-02-31' }, TODAY).due, 'not a real day')
  assert.ok(validateItem({ ...ok, due: '2026-12-03' }, TODAY).due, 'already past')
  assert.ok(validateItem({ ...ok, item: 'x'.repeat(201) }, TODAY).item)
  assert.ok(validateItem({ ...ok, owner: 'x'.repeat(61) }, TODAY).owner)
})

test('a new item is saved with trimmed text, platform dates, not done, and raised today', () => {
  const v = newItemValues({ item: ' Fix the door alarm ', owner: ' Maintenance ', due: '2026-12-05', about: 'Other', details: '' }, TODAY)
  assert.equal(v[ACTION_FIELD.item], 'Fix the door alarm')
  assert.equal(v[ACTION_FIELD.owner], 'Maintenance')
  assert.equal(v[ACTION_FIELD.due], '12/05/2026')
  assert.equal(v[ACTION_FIELD.raised], '12/04/2026')
  assert.equal(v[ACTION_FIELD.done], false)
  assert.equal(ACTION_FIELD.details in v, false, 'blank details are not sent')
})

test('marking done records today; opening again clears it', () => {
  assert.deepEqual(doneValues(true, TODAY), { [ACTION_FIELD.done]: true, [ACTION_FIELD.doneOn]: '12/04/2026' })
  assert.deepEqual(doneValues(false, TODAY), { [ACTION_FIELD.done]: false, [ACTION_FIELD.doneOn]: '' })
})

test('an item is read back from the platform’s fields', () => {
  const a = parseItem({
    id: 'r1',
    rowVersion: 3,
    data: [di('Item', 'Order gloves'), di('Owner', 'Pat'), di('Due Date', '12/09/2026'), di('Done', true), di('Date Raised', '12/03/2026'), di('Date Done', '12/04/2026'), di('Raised About', 'Today (staffing, rooms)'), di('Details', '')],
  })
  assert.deepEqual(a, { id: 'r1', version: 3, item: 'Order gloves', owner: 'Pat', due: '2026-12-09', done: true, raised: '2026-12-03', doneOn: '2026-12-04', about: 'Today (staffing, rooms)', details: '' })
  assert.equal(parseItem({ id: 'r2', rowVersion: 1, data: [di('Item', 'x'), di('Done', null)] }).done, false, 'an empty checkbox is not done')
})

test('the day’s notes: names and boxes are length-checked and saved trimmed; Finish adds the time', () => {
  assert.deepEqual(validateNotes({ ledBy: 'Dana', attendees: 'Nurse, Dietary', staffInput: '', notes: '' }), {})
  assert.ok(validateNotes({ ledBy: 'x'.repeat(61), attendees: '', staffInput: '', notes: '' }).ledBy)
  assert.ok(validateNotes({ ledBy: '', attendees: '', staffInput: '', notes: 'n'.repeat(4001) }).notes)
  const v = notesValues(TODAY, { ledBy: ' Dana ', attendees: '', staffInput: ' Need ice ', notes: '' })
  assert.equal(v[LOG_FIELD.date], '12/04/2026')
  assert.equal(v[LOG_FIELD.ledBy], 'Dana')
  assert.equal(v[LOG_FIELD.attendees], '', 'a blank box clears the field')
  assert.equal(LOG_FIELD.finishedAt in v, false, 'not finished yet')
  const f = notesValues(TODAY, { ledBy: 'Dana', attendees: '', staffInput: '', notes: '' }, new Date(2026, 11, 4, 9, 12))
  assert.equal(f[LOG_FIELD.finishedAt], '12/04/2026 9:12AM')
})

test('a log is read back, and the right one is found for a day', () => {
  const l = parseLog({ id: 'l1', rowVersion: 2, data: [di('Huddle Date', '12/03/2026'), di('Led By', 'Dana'), di('Attendees', 'A, B'), di('Staff Input', ''), di('Notes', 'Fine'), di('Finished At', '12/03/2026 9:10AM')] })
  assert.deepEqual(l, { id: 'l1', version: 2, date: '2026-12-03', ledBy: 'Dana', attendees: 'A, B', staffInput: '', notes: 'Fine', finishedAt: '12/03/2026 9:10AM', snapshot: '' })
  const a = { ...l, id: 'a', date: TODAY, notes: '' }
  const b = { ...l, id: 'b', date: TODAY, notes: 'A longer set of notes' }
  assert.equal(logForDay([a, b], TODAY)?.id, 'b', 'two entries for one day: the fuller one')
  assert.equal(logForDay([a, b], '2026-01-01'), undefined)
})

test('recent huddles are the earlier days, newest first, limited', () => {
  const mk = (d: string): HuddleLog => ({ id: d, version: 1, date: d, ledBy: '', attendees: '', staffInput: '', notes: '', finishedAt: '', snapshot: '' })
  const logs = [mk('2026-12-01'), mk(TODAY), mk('2026-12-03'), mk('2026-11-30')]
  assert.deepEqual(recentLogs(logs, TODAY, 2).map((l) => l.date), ['2026-12-03', '2026-12-01'])
})

test('dates: days between, and the day before across a month and year', () => {
  assert.equal(daysBetween('2026-12-01', '2026-12-04'), 3)
  assert.equal(daysBetween('2026-12-04', '2026-12-01'), -3)
  assert.equal(dayBefore('2026-12-01'), '2026-11-30')
  assert.equal(dayBefore('2026-01-01'), '2025-12-31')
})

test('yesterday’s med pass: only scheduled doses count; problems are worst first; a when-needed dose never needed is not a problem', () => {
  const d = (over: Partial<DoseFact>): DoseFact => ({ resident: 'Ann', room: '101', medication: 'Metformin', sched: '8:00 AM', prn: false, status: 'given', ...over })
  const s = medPassSummary([
    d({}),
    d({ resident: 'Bob', status: 'refused' }),
    d({ resident: 'Cy', status: 'not_charted' }),
    d({ resident: 'Di', status: 'held' }),
    d({ resident: 'Ed', prn: true, status: 'not_charted' }),
    d({ resident: 'Flo', status: 'exception' }),
  ])
  assert.equal(s.doses, 5)
  assert.equal(s.given, 1)
  assert.deepEqual(s.problems.map((p) => `${p.resident}:${p.what}`), ['Cy:Not charted', 'Bob:Refused', 'Flo:Exception', 'Di:On hold'])
  assert.deepEqual(medPassSummary([]), { doses: 0, given: 0, problems: [] })
})

test('problems are grouped by resident and kind, each medication once, order kept', () => {
  const p = (resident: string, medication: string, what: 'Refused' | 'Not charted') => ({ resident, room: '1', medication, sched: null, what })
  const g = groupProblems([p('Cy', 'A', 'Not charted'), p('Cy', 'A', 'Not charted'), p('Cy', 'B', 'Not charted'), p('Cy', 'C', 'Refused'), p('Di', 'A', 'Not charted')])
  assert.deepEqual(g.map((x) => `${x.resident}:${x.what}:${x.count}:${x.medications.join('+')}`), ['Cy:Not charted:3:A+B', 'Cy:Refused:1:C', 'Di:Not charted:1:A'])
  assert.deepEqual(groupProblems([]), [])
})

test('the action item report: filters by status and owner, counts, and days to close', () => {
  const list = [
    item({ id: '1', item: 'A', owner: 'Dana', due: '2026-12-01', raised: '2026-11-28' }),
    item({ id: '2', item: 'B', owner: 'Pat', due: '2026-12-09', raised: '2026-12-03' }),
    item({ id: '3', item: 'C', owner: 'Dana', due: '2026-12-02', raised: '2026-11-30', done: true, doneOn: '2026-12-02' }),
  ]
  const all = buildActionItemReport(list, TODAY, { status: 'all', owner: 'all' })
  assert.equal(all.rows.length, 3)
  assert.equal(buildActionItemReport(list, TODAY, { status: 'open', owner: 'all' }).rows.length, 2)
  assert.equal(buildActionItemReport(list, TODAY, { status: 'overdue', owner: 'all' }).rows.length, 1)
  assert.equal(buildActionItemReport(list, TODAY, { status: 'done', owner: 'all' }).rows.length, 1)
  assert.equal(buildActionItemReport(list, TODAY, { status: 'all', owner: 'Dana' }).rows.length, 2)
  const sum = (label: string) => all.summaries.find((s) => s.label === label)?.value
  assert.equal(sum('Open'), '2')
  assert.equal(sum('Overdue'), '1')
  assert.equal(sum('Average days to close'), '2', 'raised Nov 30, done Dec 2')
  assert.equal(all.rows[0].tone, 'high', 'the overdue one is first and red')
  assert.equal(all.columns.length, all.rows[0].cells.length)
})

test('the huddle log report: newest first, date range, and items raised that day', () => {
  const mk = (d: string, finished: boolean): HuddleLog => ({ id: d, version: 1, date: d, ledBy: 'Dana', attendees: 'A', staffInput: '', notes: 'n', finishedAt: finished ? `${d} 9:00AM` : '', snapshot: '' })
  const logs = [mk('2026-12-02', true), mk('2026-12-03', false), mk('2026-11-20', true)]
  const items = [item({ raised: '2026-12-03' }), item({ raised: '2026-12-03' }), item({ raised: '2026-12-02' })]
  const r = buildHuddleLogReport(logs, items, { from: '2026-12-01', to: '' })
  assert.equal(r.rows.length, 2)
  assert.equal(r.rows[0].cells[3], 2, 'two items raised on Dec 3')
  assert.equal(r.rows[0].cells[4], 'Not finished')
  assert.equal(r.summaries.find((s) => s.label === 'Finished')?.value, '1')
  assert.equal(r.columns.length, r.rows[0].cells.length)
  assert.equal(r.rows[0].href, '/huddle/day/2026-12-03', 'the date opens that whole huddle')
})

console.log(`\n${passed} passed`)
