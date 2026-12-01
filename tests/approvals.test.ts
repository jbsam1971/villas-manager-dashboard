// Tests for approvals, locking, closing a pay period and the PTO and sick ledger (src/lib/timekeeping/approvals.ts,
// signatures.ts). Plain Node, no platform.
//
// Run from `villas-manager-dashboard`:
//   node_modules/.bin/rolldown tests/approvals.test.ts --format cjs --platform node --file "$TEMP/approvals.test.cjs" && node "$TEMP/approvals.test.cjs"

import assert from 'node:assert/strict'
import { appendLog, canReopen, canSign, hasDrifted, isLocked, ledgerBalance, parseLog, planClose, planReopenLedger, signedHours, workedHours } from '../src/lib/timekeeping/approvals.ts'
import type { ApprovalContext, LedgerRow } from '../src/lib/timekeeping/approvals.ts'
import { ATTESTATION, DirectSignOffService } from '../src/lib/timekeeping/signatures.ts'
import type { Signer } from '../src/lib/timekeeping/signatures.ts'
import type { EmployeeTimecard } from '../src/lib/timekeeping/types.ts'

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

const ctx = (over: Partial<ApprovalContext> = {}): ApprovalContext => ({ status: 'open', blocking: 0, isAgency: false, periodEnded: true, periodState: 'open', ...over })

function card(id: string, totals: Partial<EmployeeTimecard['totals']>, over: Partial<EmployeeTimecard> = {}): EmployeeTimecard {
  return { employeeId: id, isAgency: false, lines: [], exceptions: [], totals: totals as EmployeeTimecard['totals'], weeklyHours: {}, paidHours: 0, grossPay: 0, blocking: 0, agencyLines: [], ...over }
}

async function main() {
  console.log('Approvals')

  // ---- who can sign when
  await test('employee confirm then supervisor then director, in order', () => {
    assert.deepEqual(canSign('confirm', ctx()), { ok: true })
    assert.deepEqual(canSign('supervisor', ctx()), { ok: true })
    assert.deepEqual(canSign('supervisor', ctx({ status: 'employee_confirmed' })), { ok: true })
    assert.equal(canSign('director', ctx({ status: 'employee_confirmed' })).ok, false)
    assert.deepEqual(canSign('director', ctx({ status: 'supervisor_approved' })), { ok: true })
  })
  await test('the director cannot sign before a supervisor; a step cannot be signed twice', () => {
    const v = canSign('director', ctx())
    assert.equal(v.ok, false)
    assert.match(!v.ok ? v.reason : '', /supervisor has to approve/)
    assert.equal(canSign('confirm', ctx({ status: 'employee_confirmed' })).ok, false)
    assert.equal(canSign('supervisor', ctx({ status: 'supervisor_approved' })).ok, false)
    assert.equal(canSign('director', ctx({ status: 'director_approved' })).ok, false)
  })
  await test('open exceptions or waiting punch fixes block every step, with the count', () => {
    for (const step of ['confirm', 'supervisor', 'director'] as const) {
      const v = canSign(step, ctx({ status: 'supervisor_approved', blocking: 2 }))
      assert.equal(v.ok, false)
      assert.match(!v.ok ? v.reason : '', /2 items to fix/)
    }
    assert.match((canSign('confirm', ctx({ blocking: 1 })) as { reason: string }).reason, /1 item to fix/)
  })
  await test('nothing can be signed while the period is still running, closed or exported', () => {
    assert.match((canSign('supervisor', ctx({ periodEnded: false })) as { reason: string }).reason, /hasn't ended/)
    assert.match((canSign('supervisor', ctx({ periodState: 'closed' })) as { reason: string }).reason, /closed/)
    assert.match((canSign('supervisor', ctx({ periodState: 'exported' })) as { reason: string }).reason, /already sent to payroll/)
    assert.match((canSign('director', ctx({ status: 'exported' })) as { reason: string }).reason, /already sent to payroll/)
  })
  await test('agency workers are never approved for payroll', () => {
    assert.match((canSign('supervisor', ctx({ isAgency: true })) as { reason: string }).reason, /invoiced/)
  })
  await test('a card whose hours changed since it was signed must be reopened and signed again', () => {
    assert.match((canSign('director', ctx({ status: 'supervisor_approved', drifted: true })) as { reason: string }).reason, /changed since/)
    assert.equal(hasDrifted({ paidHours: 40, grossPay: 800 }, { paidHours: 40, grossPay: 800 }), false)
    assert.equal(hasDrifted({ paidHours: 40, grossPay: 800 }, { paidHours: 40.5, grossPay: 810 }), true)
    assert.equal(hasDrifted({ paidHours: 40, grossPay: 800 }, { paidHours: 40, grossPay: 800.004 }), false)
    assert.equal(hasDrifted(undefined, { paidHours: 40, grossPay: 800 }), false)
    assert.equal(hasDrifted({ paidHours: null, grossPay: null }, { paidHours: 40, grossPay: 800 }), false)
  })

  // ---- locking and reopening
  await test('supervisor-approved, director-approved and exported cards are locked; open and confirmed are not', () => {
    assert.equal(isLocked('open'), false)
    assert.equal(isLocked('employee_confirmed'), false)
    assert.equal(isLocked('supervisor_approved'), true)
    assert.equal(isLocked('director_approved'), true)
    assert.equal(isLocked('exported'), true)
  })
  await test('reopen: allowed for signed cards in an open period; not for exported, closed or unsigned', () => {
    assert.deepEqual(canReopen({ status: 'director_approved', periodState: 'open' }), { ok: true })
    assert.deepEqual(canReopen({ status: 'employee_confirmed', periodState: 'open' }), { ok: true })
    assert.match((canReopen({ status: 'exported', periodState: 'exported' }) as { reason: string }).reason, /payroll adjustment/)
    assert.match((canReopen({ status: 'director_approved', periodState: 'closed' }) as { reason: string }).reason, /Reopen the period/)
    assert.equal(canReopen({ status: 'open', periodState: 'open' }).ok, false)
  })

  // ---- change log
  await test('change log keeps entries in order and survives bad data', () => {
    let log = appendLog(null, { at: 1, by: 'A', text: 'one' })
    log = appendLog(log, { at: 2, by: 'B', text: 'two' })
    assert.deepEqual(parseLog(log).map((e) => e.text), ['one', 'two'])
    assert.deepEqual(parseLog('not json'), [])
    assert.deepEqual(parseLog('{"a":1}'), [])
    assert.deepEqual(parseLog(null), [])
    assert.deepEqual(parseLog(appendLog('garbage', { at: 3, by: 'C', text: 'x' })).map((e) => e.text), ['x'])
  })

  // ---- ledger
  const rows: LedgerRow[] = [
    { employeeId: 'a', type: 'pto', entry: 'Carry Over', hours: 40 },
    { employeeId: 'a', type: 'pto', entry: 'Accrual', hours: 2.5 },
    { employeeId: 'a', type: 'pto', entry: 'Used', hours: 8 },
    { employeeId: 'a', type: 'pto', entry: 'Adjustment', hours: -1 },
    { employeeId: 'a', type: 'pto', entry: 'Payout', hours: 4 },
    { employeeId: 'a', type: 'sick', entry: 'Carry Over', hours: 24 },
    { employeeId: 'b', type: 'pto', entry: 'Carry Over', hours: 10 },
  ]
  await test('ledger: accruals add, use and payout take away, adjustments keep their sign', () => {
    assert.equal(signedHours({ entry: 'Used', hours: 8 }), -8)
    assert.equal(signedHours({ entry: 'Used', hours: -8 }), -8)
    assert.equal(signedHours({ entry: 'Adjustment', hours: -1 }), -1)
    assert.equal(ledgerBalance(rows, 'a', 'pto'), 29.5)
    assert.equal(ledgerBalance(rows, 'a', 'sick'), 24)
    assert.equal(ledgerBalance(rows, 'b', 'sick'), 0)
  })

  // ---- closing a period
  const period = { periodId: 'P1', periodEnd: '2026-11-28', employees: [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Ben' }, { id: 'ag', name: 'Agency Rita' }], sickEvery: 30, ptoEvery: 30 }
  const cards = [
    card('a', { REG: { hours: 70, amount: 0 }, OT: { hours: 10, amount: 0 }, EVE: { hours: 20, amount: 0 }, SICK: { hours: 8, amount: 0 } }),
    card('b', { REG: { hours: 45, amount: 0 } }),
    card('ag', { REG: { hours: 60, amount: 0 } }, { isAgency: true }),
  ]
  await test('worked hours are regular plus overtime plus double time (not premiums or leave)', () => {
    assert.equal(workedHours(cards[0]), 80)
    assert.equal(workedHours(cards[1]), 45)
    assert.equal(workedHours(card('x', {})), 0)
  })
  await test('closing posts earned sick and PTO for payroll staff, sick used, nothing for agency', () => {
    const plan = planClose({ ...period, cards, existing: [] })
    assert.equal(plan.alreadyPosted, false)
    const get = (id: string, type: string, entry: string) => plan.entries.find((e) => e.employeeId === id && e.type === type && e.entry === entry)?.hours
    assert.equal(get('a', 'sick', 'accrual'), 2.67)
    assert.equal(get('a', 'pto', 'accrual'), 2.67)
    assert.equal(get('a', 'sick', 'used'), 8)
    assert.equal(get('b', 'pto', 'accrual'), 1.5)
    assert.equal(get('b', 'sick', 'used'), undefined)
    assert.equal(plan.entries.some((e) => e.employeeId === 'ag'), false)
    assert.ok(plan.entries.every((e) => e.periodId === 'P1' && e.date === '2026-11-28'))
  })
  await test('closing twice posts nothing the second time', () => {
    const first = planClose({ ...period, cards, existing: [] })
    const posted: LedgerRow[] = first.entries.map((e) => ({ employeeId: e.employeeId, type: e.type, entry: e.entry, hours: e.hours, periodId: e.periodId }))
    const again = planClose({ ...period, cards, existing: posted })
    assert.equal(again.alreadyPosted, true)
    assert.deepEqual(again.entries, [])
  })
  await test('closing uses the Setup rates; a rate of 0 earns nothing', () => {
    const plan = planClose({ ...period, cards: [cards[1]], sickEvery: 0, ptoEvery: 15, existing: [] })
    assert.equal(plan.entries.some((e) => e.type === 'sick'), false)
    assert.equal(plan.entries.find((e) => e.type === 'pto')?.hours, 3)
  })
  await test('reopening a period undoes exactly what closing posted, so balances return to what they were', () => {
    const base: LedgerRow[] = [
      { employeeId: 'a', type: 'pto', entry: 'Carry Over', hours: 40 },
      { employeeId: 'a', type: 'sick', entry: 'Carry Over', hours: 24 },
      { employeeId: 'b', type: 'pto', entry: 'Carry Over', hours: 10 },
    ]
    const close = planClose({ ...period, cards, existing: base })
    const posted: LedgerRow[] = close.entries.map((e) => ({ employeeId: e.employeeId, type: e.type, entry: e.entry, hours: e.hours, periodId: e.periodId }))
    const afterClose = [...base, ...posted]
    assert.equal(ledgerBalance(afterClose, 'a', 'sick'), 24 + 2.67 - 8)
    const undo = planReopenLedger({ periodId: 'P1', periodEnd: '2026-11-28', employees: period.employees, existing: afterClose })
    const afterReopen: LedgerRow[] = [...afterClose, ...undo.map((e) => ({ employeeId: e.employeeId, type: e.type, entry: e.entry, hours: e.hours, periodId: e.periodId }))]
    for (const id of ['a', 'b']) for (const t of ['pto', 'sick'] as const) assert.equal(ledgerBalance(afterReopen, id, t), ledgerBalance(base, id, t), `${id} ${t}`)
    // And closing again after a reopen is allowed (nothing is "already posted").
    assert.equal(planClose({ ...period, cards, existing: afterReopen }).alreadyPosted, false)
  })

  // ---- sign-off (no PIN)
  const supervisor: Signer = { id: 's1', name: 'Cara Crane', role: 'Supervisor' }
  await test('sign-off: one call records who signed, in what role and when, with no PIN asked for', async () => {
    const svc = new DirectSignOffService()
    const r = await svc.signOff(supervisor, 1000)
    assert.match(r.signatureId, /^ES-/)
    assert.equal(r.signerName, 'Cara Crane')
    assert.equal(r.role, 'Supervisor')
    assert.equal(r.signedAt, 1000)
    assert.ok(r.attestationVersion)
    assert.equal('method' in r, false)
  })
  await test('sign-off: every signature gets its own id', async () => {
    const svc = new DirectSignOffService()
    const ids = new Set<string>()
    for (let i = 0; i < 50; i++) ids.add((await svc.signOff(supervisor, i)).signatureId)
    assert.equal(ids.size, 50)
  })
  await test('sign-off: the wording each role agrees to names the button and never mentions a PIN', () => {
    assert.match(ATTESTATION.Employee, /Confirm/)
    assert.match(ATTESTATION.Supervisor, /Approve/)
    assert.match(ATTESTATION.Director, /Sign off/)
    for (const role of ['Employee', 'Supervisor', 'Director'] as const) assert.doesNotMatch(ATTESTATION[role], /PIN/i)
  })

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
}

void main()
