// Tests for when a left-menu group shows its links (src/lib/navGroup.ts). Plain Node, no platform.
import assert from 'node:assert/strict'
import { afterClick, groupOfPath, groupOpen, HOVER_CLOSE_DELAY_MS, HOVER_OPEN_DELAY_MS } from '../src/lib/navGroup.ts'
import type { NavGroupState } from '../src/lib/navGroup.ts'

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

const state = (over: Partial<NavGroupState> = {}): NavGroupState => ({ pinned: null, active: false, hover: false, hoverBlocked: false, ...over })

test('a group you are not in starts tucked away; the one you are in starts open', () => {
  assert.equal(groupOpen(state()), false)
  assert.equal(groupOpen(state({ active: true })), true)
})

test('hovering opens a tucked-away group, and moving away closes it again', () => {
  assert.equal(groupOpen(state({ hover: true })), true)
  assert.equal(groupOpen(state({ hover: false })), false)
})

test('clicking a tucked-away group opens it and it stays open when the mouse leaves, even if hovering had already opened it', () => {
  for (const hover of [false, true]) {
    const next = afterClick(state({ hover }))
    assert.deepEqual(next, { pinned: true, hoverBlocked: false })
    assert.equal(groupOpen(state({ ...next, hover: false })), true, 'still open once the mouse has gone')
  }
})

test('clicking an open group closes it, even while the mouse is still over it', () => {
  const next = afterClick(state({ pinned: true, hover: true }))
  assert.deepEqual(next, { pinned: false, hoverBlocked: true })
  assert.equal(groupOpen(state({ ...next, hover: true })), false, 'still hovering, but blocked until the mouse leaves')
  assert.equal(groupOpen(state({ ...next, hover: false, hoverBlocked: false })), false)
})

test('the group you are in can be closed by clicking, and reopens by hovering after the mouse has left and returned', () => {
  const next = afterClick(state({ active: true }))
  assert.deepEqual(next, { pinned: false, hoverBlocked: true })
  assert.equal(groupOpen(state({ active: true, pinned: false })), false)
  assert.equal(groupOpen(state({ active: true, pinned: false, hover: true })), true)
})

test('the menu waits before it opens and is slow to close, so it does not jump as the mouse passes over it', () => {
  assert.ok(HOVER_OPEN_DELAY_MS >= 250, 'resting on a heading opens it, passing over does not')
  assert.ok(HOVER_CLOSE_DELAY_MS >= 600, 'drifting off for a moment does not close it')
  assert.ok(HOVER_CLOSE_DELAY_MS > HOVER_OPEN_DELAY_MS)
})

test('addresses map to their menu group; query text and look-alike addresses do not confuse it', () => {
  assert.equal(groupOfPath('/staff'), 'staff')
  assert.equal(groupOfPath('/staff/abc'), 'staff')
  assert.equal(groupOfPath('/schedule/texting'), 'staff')
  assert.equal(groupOfPath('/timecards'), 'staff')
  assert.equal(groupOfPath('/payroll'), 'staff')
  assert.equal(groupOfPath('/residents/former'), 'residents')
  assert.equal(groupOfPath('/residents/profile/x?from=former'), 'residents')
  assert.equal(groupOfPath('/rooms'), 'residents')
  assert.equal(groupOfPath('/rooms/new'), 'residents')
  assert.equal(groupOfPath('/rooms/1000001___9?x=1'), 'residents')
  assert.equal(groupOfPath('/incidents?view=falls'), 'residents')
  assert.equal(groupOfPath('/transfers?view=out'), 'residents')
  assert.equal(groupOfPath('/survey?part=plans'), 'residents')
  assert.equal(groupOfPath('/roomsmith'), null)
  assert.equal(groupOfPath('/providers/new'), 'providers')
  assert.equal(groupOfPath('/mar'), 'medications')
  assert.equal(groupOfPath('/reports/staff/timecard'), 'reports')
  assert.equal(groupOfPath('/huddle'), 'huddle')
  assert.equal(groupOfPath('/huddle/actions?raised=2026-12-04'), 'huddle')
  assert.equal(groupOfPath('/huddle/day/2026-12-04'), 'huddle')
  assert.equal(groupOfPath('/huddles'), null)
  assert.equal(groupOfPath('/'), null)
  assert.equal(groupOfPath('/medications'), null)
  assert.equal(groupOfPath('/staffing'), null)
})

console.log(`\n${passed} passed`)
