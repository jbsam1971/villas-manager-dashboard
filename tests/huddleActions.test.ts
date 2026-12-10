// Tests for the Morning Huddle's action items report and past huddles list (src/lib/huddleActions.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/huddleActions.test.ts --format cjs --platform node --file "$TEMP/huddleActions.test.cjs" && node "$TEMP/huddleActions.test.cjs"

import assert from 'node:assert/strict'
import {
  actionsLink,
  BLANK_FILTER,
  huddleHasStatus,
  huddleStatusCounts,
  inScope,
  listItems,
  ownersOf,
  parseActionsQuery,
  raisedByDay,
  statusCounts,
  TODAY_BUTTON,
  todayHuddle,
} from '../src/lib/huddleActions.ts'
import type { ActionItem, HuddleLog } from '../src/lib/huddle.ts'

let passed = 0
function test(name: string, fn: () => void) {
  try {
    fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (err) {
    console.error(`FAIL  ${name}`)
    throw err
  }
}

const TODAY = '2026-12-10'

const item = (o: Partial<ActionItem>): ActionItem => ({ id: 'i', version: 1, item: 'Fix the call light', owner: 'Pat', due: '2026-12-12', done: false, raised: '2026-12-08', doneOn: '', about: 'Other', details: '', ...o })
const log = (o: Partial<HuddleLog>): HuddleLog => ({ id: 'l', version: 1, date: '2026-12-09', ledBy: 'Jane', attendees: '', staffInput: '', notes: '', finishedAt: '', snapshot: '', ...o })

const ITEMS: ActionItem[] = [
  item({ id: 'a', item: 'Order gloves', owner: 'Pat', due: '2026-12-08', raised: '2026-12-05' }), // overdue
  item({ id: 'b', item: 'Call the pharmacy', owner: 'Sam', due: '2026-12-10', raised: '2026-12-08' }), // due today
  item({ id: 'c', item: 'Fix the call light', owner: 'Pat', due: '2026-12-15', raised: '2026-12-09' }), // open
  item({ id: 'd', item: 'Update the menu', owner: 'Sam', due: '2026-12-06', raised: '2026-12-04', done: true, doneOn: '2026-12-07' }), // done
  item({ id: 'e', item: 'Deep clean room 4', owner: 'Lee', due: '2026-12-09', raised: '2026-12-08', done: true, doneOn: '2026-12-09' }), // done, later
]

const ids = (xs: ActionItem[]) => xs.map((a) => a.id).join('')

test('outstanding lists everything not done, most urgent first', () => {
  assert.equal(ids(listItems(ITEMS, TODAY, BLANK_FILTER)), 'abc')
})

test('overdue shows only the items past their due date', () => {
  assert.equal(ids(listItems(ITEMS, TODAY, { ...BLANK_FILTER, status: 'overdue' })), 'a')
})

test('done shows the latest finished first', () => {
  assert.equal(ids(listItems(ITEMS, TODAY, { ...BLANK_FILTER, status: 'done' })), 'ed')
})

test('all puts what still needs doing before what is done', () => {
  assert.equal(ids(listItems(ITEMS, TODAY, { ...BLANK_FILTER, status: 'all' })), 'abcde')
})

test('the date range is the day the item was raised, ends included', () => {
  const f = { ...BLANK_FILTER, status: 'all' as const, from: '2026-12-08', to: '2026-12-09' }
  assert.equal(ids(inScope(ITEMS, f).sort((x, y) => x.id.localeCompare(y.id))), 'bce')
  assert.equal(ids(inScope(ITEMS, { ...f, from: '2026-12-09' })), 'c')
  assert.equal(ids(inScope(ITEMS, { ...f, from: '', to: '2026-12-05' }).sort((x, y) => x.id.localeCompare(y.id))), 'ad')
})

test('an item with no raised day is left out as soon as a date range is chosen', () => {
  const odd = item({ id: 'z', raised: '' })
  assert.equal(inScope([odd], { ...BLANK_FILTER }).length, 1)
  assert.equal(inScope([odd], { ...BLANK_FILTER, from: '2026-12-01' }).length, 0)
})

test('owner and search narrow the list; every word must match', () => {
  assert.equal(ids(listItems(ITEMS, TODAY, { ...BLANK_FILTER, owner: 'Sam' })), 'b')
  assert.equal(ids(listItems(ITEMS, TODAY, { ...BLANK_FILTER, q: 'call' })), 'bc')
  assert.equal(ids(listItems(ITEMS, TODAY, { ...BLANK_FILTER, q: 'call pharmacy' })), 'b')
  assert.equal(ids(listItems(ITEMS, TODAY, { ...BLANK_FILTER, q: 'zebra' })), '')
})

test('the status buttons count what they would show, inside the range', () => {
  assert.deepEqual(statusCounts(inScope(ITEMS, BLANK_FILTER), TODAY), { outstanding: 3, overdue: 1, done: 2, all: 5 })
  assert.deepEqual(statusCounts(inScope(ITEMS, { ...BLANK_FILTER, owner: 'Pat' }), TODAY), { outstanding: 2, overdue: 1, done: 0, all: 2 })
})

test('owners are listed once each, in order', () => {
  assert.deepEqual(ownersOf(ITEMS), ['Lee', 'Pat', 'Sam'])
  assert.deepEqual(ownersOf([item({ owner: '' })]), [])
})

test('a link to one huddle’s items, and reading it back', () => {
  assert.equal(actionsLink('2026-12-04'), '/huddle/actions?raised=2026-12-04&status=outstanding')
  assert.deepEqual(parseActionsQuery('?raised=2026-12-04&status=outstanding'), { from: '2026-12-04', to: '2026-12-04', status: 'outstanding' })
  assert.deepEqual(parseActionsQuery('?status=all'), { status: 'all' })
})

test('a link that is not understood is ignored', () => {
  assert.deepEqual(parseActionsQuery(''), {})
  assert.deepEqual(parseActionsQuery('?raised=2026-02-31&status=bogus'), {})
})

test('past huddles: finished or not, counted and filtered', () => {
  const logs = [log({ id: '1', finishedAt: '12/09/2026 9:10AM' }), log({ id: '2', date: '2026-12-08' }), log({ id: '3', date: '2026-12-07', finishedAt: '12/07/2026 9:00AM' })]
  assert.deepEqual(huddleStatusCounts(logs), { all: 3, finished: 2, unfinished: 1 })
  assert.equal(logs.filter((l) => huddleHasStatus(l, 'unfinished')).map((l) => l.id).join(''), '2')
  assert.equal(logs.filter((l) => huddleHasStatus(l, 'finished')).map((l) => l.id).join(''), '13')
  assert.equal(logs.filter((l) => huddleHasStatus(l, 'all')).length, 3)
})

test('items raised and still open, for each huddle day', () => {
  const by = raisedByDay(ITEMS)
  assert.deepEqual(by.get('2026-12-08'), { raised: 2, open: 1 })
  assert.deepEqual(by.get('2026-12-04'), { raised: 1, open: 0 })
  assert.equal(by.get('2026-12-01'), undefined)
  assert.equal(raisedByDay([item({ raised: '' })]).size, 0)
})

test('today’s huddle: not started, in progress, finished', () => {
  assert.equal(todayHuddle([], TODAY), 'not-started')
  assert.equal(todayHuddle([log({ date: '2026-12-09', finishedAt: 'x' })], TODAY), 'not-started', 'yesterday does not count')
  assert.equal(todayHuddle([log({ date: TODAY })], TODAY), 'in-progress')
  assert.equal(todayHuddle([log({ date: TODAY }), log({ id: 'm', date: TODAY, finishedAt: '12/10/2026 9:00AM' })], TODAY), 'finished')
  assert.equal(TODAY_BUTTON['not-started'], 'Start morning huddle')
  assert.equal(TODAY_BUTTON['in-progress'], 'Continue today’s huddle')
  assert.equal(TODAY_BUTTON.finished, 'View today’s huddle')
})

console.log(`\n${passed} passed`)
