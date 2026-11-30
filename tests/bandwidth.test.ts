// Tests for the Bandwidth pieces (src/lib/scheduling/bandwidth.ts). Plain Node, no network.
//
// Run from `villas-manager-dashboard`:
//   node_modules/.bin/rolldown tests/bandwidth.test.ts --format cjs --platform node --file "$TEMP/bandwidth.test.cjs" && node "$TEMP/bandwidth.test.cjs"

import assert from 'node:assert/strict'
import { BandwidthProvider, basicAuthMatches, parseBandwidthCallback, phoneDigits, toE164 } from '../src/lib/scheduling/bandwidth.ts'
import { parseReply } from '../src/lib/scheduling/sms.ts'

let passed = 0
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (err) {
    console.error(`FAIL  ${name}\n      ${err instanceof Error ? err.message : String(err)}`)
    process.exitCode = 1
  }
}

const received = (id: string, text: string, from = '+14065550100') => ({
  type: 'message-received',
  time: '2026-11-30T17:14:00.000Z',
  description: 'Incoming message received',
  to: '+14065550199',
  message: { id, owner: '+14065550199', applicationId: 'app', time: '2026-11-30T17:14:00.000Z', direction: 'in', to: ['+14065550199'], from, text },
})

const status = (type: string, id: string, extra: Record<string, unknown> = {}) => ({
  type,
  time: '2026-11-30T17:15:00.000Z',
  description: type,
  to: '+14065550100',
  message: { id, direction: 'out', to: ['+14065550100'], from: '+14065550199', text: '' },
  ...extra,
})

async function main() {
  console.log('Phone numbers')
  await test('every common way of writing a US number reads the same', () => {
    assert.equal(phoneDigits('(406) 555-0100'), '4065550100')
    assert.equal(phoneDigits('+1 406-555-0100'), '4065550100')
    assert.equal(toE164('406.555.0100'), '+14065550100')
    assert.equal(toE164('555-0100'), null)
  })

  console.log('Callbacks')
  await test('an incoming YES is read as a reply, and its text goes through the same reply reader', () => {
    const events = parseBandwidthCallback([received('m1', ' yes ')])
    assert.equal(events.length, 1)
    const e = events[0]
    assert.equal(e.kind, 'inbound')
    if (e.kind !== 'inbound') return
    assert.equal(e.from, '+14065550100')
    assert.equal(e.to, '+14065550199')
    assert.equal(parseReply(e.text), 'yes')
  })
  await test('STOP, START and HELP arrive as ordinary incoming texts and are recognised', () => {
    const kinds = parseBandwidthCallback([received('a', 'STOP'), received('b', 'Start'), received('c', 'help')]).map((e) => (e.kind === 'inbound' ? parseReply(e.text) : 'x'))
    assert.deepEqual(kinds, ['stop', 'start', 'help'])
  })
  await test('Bandwidth sends an array; several events in one post are all read, in order', () => {
    const events = parseBandwidthCallback([received('1', 'YES'), status('message-delivered', '2'), status('message-failed', '3', { description: 'Carrier rejected', errorCode: 4720 })])
    assert.deepEqual(events.map((e) => e.kind), ['inbound', 'status', 'status'])
    const failed = events[2]
    assert.equal(failed.kind === 'status' && failed.status, 'failed')
    assert.equal(failed.kind === 'status' && failed.error, 'Carrier rejected')
  })
  await test('a single event (not in an array) is accepted too', () => {
    assert.equal(parseBandwidthCallback(received('solo', 'NO')).length, 1)
  })
  await test('a retried callback is counted once', () => {
    const events = parseBandwidthCallback([received('dup', 'YES'), received('dup', 'YES'), status('message-delivered', 'd1'), status('message-delivered', 'd1')])
    assert.equal(events.length, 2)
  })
  await test('delivery steps for the same message are kept apart (sending, then delivered)', () => {
    const events = parseBandwidthCallback([status('message-sending', 'x'), status('message-delivered', 'x')])
    assert.deepEqual(events.map((e) => e.kind === 'status' && e.status), ['sending', 'delivered'])
  })
  await test('unknown event types, missing ids and garbage are ignored, never thrown on', () => {
    assert.deepEqual(parseBandwidthCallback([{ type: 'message-something-new', message: { id: 'q' } }, { type: 'message-received' }, { type: 'message-received', message: { text: 'no id' } }, null, 5, 'x']), [])
    assert.deepEqual(parseBandwidthCallback(null), [])
    assert.deepEqual(parseBandwidthCallback('nope'), [])
    assert.deepEqual(parseBandwidthCallback({}), [])
  })
  await test('an incoming text with no sender is dropped', () => {
    assert.equal(parseBandwidthCallback([received('nofrom', 'YES', '')]).length, 0)
  })

  console.log('Callback password')
  const header = (u: string, p: string) => `Basic ${btoa(`${u}:${p}`)}`
  await test('only the right user and password get through', () => {
    assert.equal(basicAuthMatches(header('bw', 's3cret'), 'bw', 's3cret'), true)
    assert.equal(basicAuthMatches(header('bw', 'wrong'), 'bw', 's3cret'), false)
    assert.equal(basicAuthMatches(header('other', 's3cret'), 'bw', 's3cret'), false)
    assert.equal(basicAuthMatches(header('bw', 's3cret!'), 'bw', 's3cret'), false)
  })
  await test('a missing, malformed or non-basic header never passes', () => {
    assert.equal(basicAuthMatches(null, 'bw', 'x'), false)
    assert.equal(basicAuthMatches('', 'bw', 'x'), false)
    assert.equal(basicAuthMatches('Bearer abc', 'bw', 'x'), false)
    assert.equal(basicAuthMatches('Basic !!!notbase64', 'bw', 'x'), false)
    assert.equal(basicAuthMatches(`Basic ${btoa('nocolon')}`, 'bw', 'nocolon'), false)
  })
  await test('a password containing a colon still matches', () => {
    assert.equal(basicAuthMatches(header('bw', 'a:b:c'), 'bw', 'a:b:c'), true)
  })

  console.log('Sending')
  await test('the provider asks the server endpoint to send, in international format, and never needs a secret', async () => {
    let seen: { url: string; body: Record<string, unknown> } | null = null
    const provider = new BandwidthProvider({
      endpoint: '/b/staffSendText',
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen = { url, body: JSON.parse(String(init.body)) }
        return new Response(JSON.stringify({ id: 'bw-1' }), { status: 200 })
      }) as unknown as typeof fetch,
    })
    const r = await provider.send({ to: '(406) 555-0100', text: 'hi', template: 'offer', employeeId: 'e1', shiftId: 's1' })
    assert.equal(r.ok, true)
    assert.equal(r.providerMessageId, 'bw-1')
    assert.equal(seen!.url, '/b/staffSendText')
    assert.equal(seen!.body.to, '+14065550100')
    assert.equal(JSON.stringify(seen).toLowerCase().includes('password'), false)
  })
  await test('a bad number, a server error and a network failure all come back as a failed send', async () => {
    const make = (impl: typeof fetch) => new BandwidthProvider({ endpoint: '/b/x', fetchImpl: impl })
    const msg = { to: '406-555-0100', text: 'hi', template: 'offer' as const, employeeId: 'e', shiftId: null }
    assert.equal((await make((async () => new Response('{}', { status: 200 })) as unknown as typeof fetch).send({ ...msg, to: '12' })).ok, false)
    const serverError = await make((async () => new Response(JSON.stringify({ error: 'Number is opted out' }), { status: 409 })) as unknown as typeof fetch).send(msg)
    assert.equal(serverError.ok, false)
    assert.equal(serverError.error, 'Number is opted out')
    const down = await make((async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch).send(msg)
    assert.equal(down.ok, false)
    assert.equal(down.error, 'offline')
  })

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
}

void main()
