// Tests that a lapsed sign-in (bare 403 from /gql) is reported as a signed-out error (src/lib/gql.ts). Plain Node, no platform.
//
// Run from the project folder:
//   node_modules/.bin/rolldown tests/gqlSignedOut.test.ts --format cjs --platform node --file "$TEMP/gqlSignedOut.v1.test.cjs" && node "$TEMP/gqlSignedOut.v1.test.cjs"

import assert from 'node:assert/strict'
import { gql, GqlError } from '../src/lib/gql.ts'

type Reply = { status: number; headers?: Record<string, string>; body?: unknown }

function fakeFetch(handler: (url: string, method: string) => Reply) {
  ;(globalThis as { fetch: unknown }).fetch = async (url: string, init?: { method?: string }) => {
    const r = handler(String(url), init?.method ?? 'GET')
    return {
      status: r.status,
      statusText: '',
      headers: { get: (k: string) => r.headers?.[k] ?? null },
      json: async () => r.body,
    }
  }
}

async function main() {
  let passed = 0
  const test = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn()
      passed++
      console.log(`  ok  ${name}`)
    } catch (err) {
      console.error(`FAIL  ${name}\n      ${err instanceof Error ? err.message : String(err)}`)
      process.exitCode = 1
    }
  }

  await test('a 403 that stays a 403 after a fresh token is reported as signed out', async () => {
    fakeFetch((url) => (url === '/csrf-token' ? { status: 200, headers: { 'B6P-CSRF-TOKEN': 't' } } : { status: 403, body: { error: 'Invalid or missing CSRF token' } }))
    await assert.rejects(
      () => gql('{ x }'),
      (e: unknown) => e instanceof GqlError && e.code === 'UNAUTHENTICATED',
    )
  })

  await test('a 403 fixed by a fresh token still works', async () => {
    let posts = 0
    fakeFetch((url) => {
      if (url === '/csrf-token') return { status: 200, headers: { 'B6P-CSRF-TOKEN': 't' } }
      posts++
      return posts === 1 ? { status: 403, body: { error: 'Invalid or missing CSRF token' } } : { status: 200, body: { data: { ok: 1 } } }
    })
    assert.deepEqual(await gql('{ x }'), { ok: 1 })
  })

  await test('an ordinary empty reply is still a plain error, not signed out', async () => {
    fakeFetch((url) => (url === '/csrf-token' ? { status: 200, headers: { 'B6P-CSRF-TOKEN': 't' } } : { status: 500, body: {} }))
    await assert.rejects(
      () => gql('{ x }'),
      (e: unknown) => e instanceof Error && !(e instanceof GqlError),
    )
  })

  console.log(`\n${passed} passed`)
}
main()
