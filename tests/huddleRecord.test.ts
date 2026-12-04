// Tests for the huddle record (src/lib/huddleRecord.ts and the lock in src/lib/huddle.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/huddleRecord.test.ts --format cjs --platform node --file "$TEMP/huddleRecord.v1.test.cjs" && node "$TEMP/huddleRecord.v1.test.cjs"

import assert from 'node:assert/strict'
import { buildSnapshot, dayItems, isFinished, logMatches, parseSnapshot, snapshotText, timeOfDay } from '../src/lib/huddleRecord.ts'
import { LOG_FIELD, notesValues, parseLog, saveHuddleNotes } from '../src/lib/huddle.ts'
import type { ActionItem, HuddleLog } from '../src/lib/huddle.ts'

let passed = 0
const pending: Array<Promise<void>> = []
function test(name: string, fn: () => void | Promise<void>) {
  const run = async () => {
    try {
      await fn()
      passed++
      console.log(`  ok  ${name}`)
    } catch (err) {
      console.error(`FAIL  ${name}\n      ${err instanceof Error ? err.message : String(err)}`)
      process.exitCode = 1
    }
  }
  pending.push(run())
}

const item = (id: string, raised: string, o: Partial<ActionItem> = {}): ActionItem => ({ id, version: 1, item: `Item ${id}`, owner: 'Jen', due: '', done: false, raised, doneOn: '', about: '', details: '', ...o })
const log = (o: Partial<HuddleLog> = {}): HuddleLog => ({ id: 'l1', version: 1, date: '2026-12-04', ledBy: 'Jen', attendees: 'Nursing, dietary', staffInput: 'Birthday on 3 West', notes: 'Fall in room 12', finishedAt: '', snapshot: '', ...o })

const FULL = buildSnapshot({
  carried: [{ item: 'Fix the call light', owner: 'Maintenance', due: '2026-12-05', raised: '2026-12-03' }],
  meds: { day: '2026-12-03', doses: 40, given: 38, followUp: 2, groups: [{ resident: 'Sample, Mary', room: '103', what: 'Refused', count: 2, medications: ['Aspirin'] }] },
  watch: [{ name: 'Doe, John', room: '105', signals: ['Weight change'] }],
  staffing: { shifts: [{ shift: 'Days', time: '7a-3p', scheduled: 6, required: 6, status: 'Covered' }], callOffs: 1, certsExpiring: 2 },
  census: { occupied: 7, counted: 8, openBeds: 2, offline: [{ room: '202', reason: 'Model or show room', expectedBack: '' }] },
})

test('a snapshot saved at Finish reads back the same', () => {
  assert.deepEqual(parseSnapshot(snapshotText(FULL)), FULL)
})

test('anything that is not a snapshot reads as "no snapshot", never an error', () => {
  assert.equal(parseSnapshot(''), null)
  assert.equal(parseSnapshot('not json'), null)
  assert.equal(parseSnapshot('{"v":2}'), null)
  assert.equal(parseSnapshot('[1,2]'), null)
})

test('a part that had not loaded stays null (shown as not saved) instead of being made up', () => {
  const partial = buildSnapshot({ carried: [], meds: null, watch: null, staffing: null, census: null })
  const back = parseSnapshot(snapshotText(partial))!
  assert.deepEqual(back.carried, [])
  assert.equal(back.meds, null)
  assert.equal(back.census, null)
  assert.equal(parseSnapshot('{"v":1,"census":{"occupied":1}}')!.census, null, 'a damaged part is dropped')
})

test('long lists are trimmed so the saved text stays small', () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ name: `R${i}`, room: String(i), signals: [] as string[] }))
  assert.equal(buildSnapshot({ carried: null, meds: null, watch: many, staffing: null, census: null }).watch!.length, 30)
})

test('the day record lists items raised that day once, and items closed that day that were raised earlier', () => {
  const items = [
    item('a', '2026-12-04'),
    item('b', '2026-12-04', { done: true, doneOn: '2026-12-04' }),
    item('c', '2026-12-01', { done: true, doneOn: '2026-12-04' }),
    item('d', '2026-12-01'),
    item('e', '2026-12-01', { done: true, doneOn: '2026-12-02' }),
  ]
  const d = dayItems(items, '2026-12-04')
  assert.deepEqual(d.raised.map((x) => x.id), ['a', 'b'])
  assert.deepEqual(d.closedEarlier.map((x) => x.id), ['c'])
})

test('a finished huddle is locked: it cannot be saved again', async () => {
  assert.equal(isFinished(log()), false)
  assert.equal(isFinished(log({ finishedAt: '12/04/2026 9:12AM' })), true)
  await assert.rejects(() => saveHuddleNotes(log({ finishedAt: '12/04/2026 9:12AM' }), '2026-12-04', { ledBy: 'x', attendees: '', staffInput: '', notes: '' }), /finished and locked/)
})

test('the snapshot is sent only when the huddle is finished, and reads back from the platform’s field name', () => {
  const n = { ledBy: 'Jen', attendees: '', staffInput: '', notes: '' }
  assert.ok(!(LOG_FIELD.snapshot in notesValues('2026-12-04', n, undefined, 'x')), 'a draft save never writes it')
  assert.equal(notesValues('2026-12-04', n, new Date(2026, 11, 4, 9, 12), '{"v":1}')[LOG_FIELD.snapshot], '{"v":1}')
  const row = { id: 'r', rowVersion: 3, data: [{ name: 'Huddle Date', value: '', valueAsString: '12/04/2026' }, { name: 'Huddle snapshot', value: '{"v":1}', valueAsString: '{"v":1}' }] }
  assert.equal(parseLog(row).snapshot, '{"v":1}')
})

test('search finds a huddle by any word in who led, who came, staff input or notes', () => {
  assert.ok(logMatches(log(), 'fall room'))
  assert.ok(logMatches(log(), 'BIRTHDAY dietary'))
  assert.ok(!logMatches(log(), 'fall pizza'))
  assert.ok(logMatches(log(), '  '))
})

test('times read plainly', () => {
  assert.equal(timeOfDay('12/04/2026 9:12AM'), '9:12AM')
})

void Promise.all(pending).then(() => console.log(`\n${passed} passed`))
