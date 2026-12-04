// Tests for the community name and logo settings (src/lib/branding.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/branding.test.ts --format cjs --platform node --file "$TEMP/branding.test.cjs" && node "$TEMP/branding.test.cjs"

import assert from 'node:assert/strict'
import { brandingValues, DEFAULT_NAME, fitSize, isImageDataUrl, MAX_LOGO_CHARS, parseBranding, SETTINGS_FIELD, validateBranding } from '../src/lib/branding.ts'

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

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const item = (name: string, value: unknown) => ({ name, value, valueAsString: typeof value === 'string' ? value : '' })

test('a picture is shrunk so its longest side fits, keeping its shape; a small one is left alone', () => {
  assert.deepEqual(fitSize(800, 400, 160), { width: 160, height: 80 })
  assert.deepEqual(fitSize(300, 600, 160), { width: 80, height: 160 })
  assert.deepEqual(fitSize(100, 50, 160), { width: 100, height: 50 })
  assert.deepEqual(fitSize(10000, 1, 160), { width: 160, height: 1 })
  assert.deepEqual(fitSize(0, 50), { width: 0, height: 0 })
})

test('only a real picture counts as a logo', () => {
  assert.equal(isImageDataUrl(PNG), true)
  assert.equal(isImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false, 'SVGs are redrawn as PNG before saving, never stored as they are')
  assert.equal(isImageDataUrl('data:text/html;base64,PHNjcmlwdD4='), false)
  assert.equal(isImageDataUrl('javascript:alert(1)'), false)
  assert.equal(isImageDataUrl('https://example.com/logo.png'), false)
  assert.equal(isImageDataUrl(null), false)
})

test('the name is required and kept short; the line and the logo are optional', () => {
  assert.deepEqual(validateBranding({ name: 'The Villas', subtitle: '', logo: null }), {})
  assert.deepEqual(validateBranding({ name: 'The Villas', subtitle: 'Assisted Living', logo: PNG }), {})
  assert.ok(validateBranding({ name: '  ', subtitle: '', logo: null }).name)
  assert.ok(validateBranding({ name: 'x'.repeat(61), subtitle: '', logo: null }).name)
  assert.ok(validateBranding({ name: 'A', subtitle: 'y'.repeat(81), logo: null }).subtitle)
  assert.ok(validateBranding({ name: 'A', subtitle: '', logo: 'data:text/html;base64,AAAA' }).logo)
  assert.ok(validateBranding({ name: 'A', subtitle: '', logo: 'data:image/png;base64,' + 'A'.repeat(MAX_LOGO_CHARS) }).logo, 'too large')
})

test('saved values are trimmed, and no logo clears the field', () => {
  assert.deepEqual(brandingValues({ name: '  The Villas ', subtitle: ' Memory Care ', logo: PNG }), { [SETTINGS_FIELD.name]: 'The Villas', [SETTINGS_FIELD.subtitle]: 'Memory Care', [SETTINGS_FIELD.logo]: PNG })
  assert.equal(brandingValues({ name: 'A', subtitle: '', logo: null })[SETTINGS_FIELD.logo], '')
})

test('reading the entry back: name, line and logo; a missing name falls back; a logo that is not a picture is ignored', () => {
  assert.deepEqual(parseBranding([item('Community Name', 'The Villas'), item('Subtitle', 'Memory Care'), item('Logo', PNG)]), { name: 'The Villas', subtitle: 'Memory Care', logo: PNG })
  assert.deepEqual(parseBranding([item('Community Name', ''), item('Subtitle', ''), item('Logo', '')]), { name: DEFAULT_NAME, subtitle: '', logo: null })
  assert.equal(parseBranding([item('Community Name', 'A'), item('Logo', 'data:text/html;base64,AAAA')]).logo, null)
  assert.equal(parseBranding([]).name, DEFAULT_NAME)
})

console.log(`\n${passed} passed`)
