// Tests for the resident record navigation rules (src/lib/recordNav.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/recordNav.test.ts --format cjs --platform node --file "$TEMP/recordNav.v1.test.cjs" && node "$TEMP/recordNav.v1.test.cjs"

import assert from 'node:assert/strict'
import { GROUPS, groupFromHash, groupOf, sectionIdOf } from '../src/lib/recordNav.ts'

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

test('there are seven groups, Overview first', () => {
  assert.equal(GROUPS.length, 7)
  assert.equal(GROUPS[0].id, 'overview')
})

test('every banner alert target opens the group that explains it', () => {
  // Targets used by the banner alerts (residentSummary.ts).
  assert.equal(groupOf('people'), 'people') // code status, hospice
  assert.equal(groupOf('health'), 'health') // allergies, diet, infection, vitals watch
  assert.equal(groupOf('safety'), 'care') // fall risk
  assert.equal(groupOf('care'), 'care') // care plan
})

test('a section name opens its group; an unknown one opens the Overview', () => {
  assert.equal(groupOf('rr-billing'), 'records')
  assert.equal(groupOf('rr-immun'), 'health')
  assert.equal(groupOf('rr-timeline'), 'timeline')
  assert.equal(groupOf('timeline'), 'timeline')
  assert.equal(groupOf('about'), 'about')
  assert.equal(groupOf('nonsense'), 'overview')
})

test('a link with #care opens Care; no or odd hash opens the Overview', () => {
  assert.equal(groupFromHash('#care'), 'care')
  assert.equal(groupFromHash('timeline'), 'timeline')
  assert.equal(groupFromHash(''), 'overview')
  assert.equal(groupFromHash('#whatever'), 'overview')
})

test('the part to scroll to is known for sections and absent for a bare group', () => {
  assert.equal(sectionIdOf('safety'), 'rr-safety')
  assert.equal(sectionIdOf('rr-people'), 'rr-people')
  assert.equal(sectionIdOf('overview'), null)
})

console.log(`\n${passed} passed`)
