// Builds a MemoryApiStore from the REAL sandbox data, so the in-app explorer runs the real handlers on real rows. This is
// a read-only copy taken at load time: an acknowledgement made in the explorer changes the copy, never the platform.

import { fetchApiClients, fetchWebhooks, SANDBOX_COMMUNITY } from '../apiData.ts'
import { fetchTimekeepingData } from '../data.ts'
import { fetchAdjustments, fetchExportCards, fetchExports, parseSnapshot } from '../payrollData.ts'
import type { Employee } from '../../scheduling/types.ts'
import { MemoryApiStore } from './store.ts'
import type { ApiAdjustment, ApiEmployee, ApiExportRecord, ApiPeriod, ApiTimecard } from './types.ts'

const MIN = 60_000

/** Current hourly rate: the latest pay rate already in effect, else the base rate. */
export function currentRate(e: Pick<Employee, 'payHistory' | 'baseRate'>, today: string): number | null {
  const past = [...e.payHistory].filter((p) => p.effective <= today).sort((a, b) => b.effective.localeCompare(a.effective))
  return past[0]?.rate ?? e.baseRate
}

export interface SandboxStore {
  store: MemoryApiStore
  communityId: string
  counts: { periods: number; exports: number; timecards: number; employees: number; adjustments: number }
}

export async function loadSandboxStore(today: string = new Date().toISOString().slice(0, 10)): Promise<SandboxStore> {
  const communityId = SANDBOX_COMMUNITY
  const tk = await fetchTimekeepingData()
  const [saved, adjustments, clients, webhooks] = await Promise.all([fetchExports(), fetchAdjustments(tk.periods), fetchApiClients(), fetchWebhooks()])

  const periods: ApiPeriod[] = tk.periods.map((p) => ({ id: p.id, communityId, start: p.start, end: p.end, status: p.status, deadline: p.deadline }))

  const exports: ApiExportRecord[] = []
  for (const e of saved) {
    const snapshot = parseSnapshot(e.snapshot)
    if (!snapshot) continue
    exports.push({
      id: e.id,
      communityId,
      periodId: e.periodId,
      version: e.exportVersion,
      fileName: e.fileName,
      checksum: e.checksum,
      rows: e.rows,
      totalHours: e.totalHours,
      totalAmount: e.totalAmount,
      sentAt: e.sentAt === null ? null : e.sentAt * MIN,
      acknowledgedAt: e.acknowledgedAt === null ? null : e.acknowledgedAt * MIN,
      acknowledgementReference: null,
      snapshot,
    })
  }

  const timecards: ApiTimecard[] = []
  for (const p of tk.periods) {
    for (const c of await fetchExportCards(p.id, tk.schedule.employees)) {
      if (c.isAgency) continue
      timecards.push({
        communityId,
        periodId: p.id,
        employeeId: c.employeeId,
        employeeName: c.employeeName,
        payrollId: c.payrollId ?? '',
        position: c.position,
        status: c.status,
        paidHours: c.paidHours,
        grossPay: c.grossPay,
        totals: c.totals,
        lines: c.lines,
      })
    }
  }

  const employees: ApiEmployee[] = tk.schedule.employees
    .filter((e) => e.employmentType !== 'agency')
    .map((e) => ({ id: e.id, communityId, payrollId: e.payrollId, name: e.name, position: e.position, rate: currentRate(e, today), status: e.status, updatedAt: null }))

  const adj: ApiAdjustment[] = adjustments.map((a) => ({
    id: a.id,
    communityId,
    employeeId: a.employeeId,
    employeeName: a.employeeName,
    payrollId: tk.schedule.employees.find((e) => e.id === a.employeeId)?.payrollId ?? null,
    originalPeriodId: tk.periods.find((p) => p.start === a.originalPeriod)?.id ?? '',
    targetPeriodId: a.targetPeriodId,
    payCode: a.payCode,
    hours: a.hours,
    amount: a.amount,
    reason: a.reason,
    exportId: a.exportId,
    createdAt: null,
  }))

  const store = new MemoryApiStore({
    clients: clients.map((c) => ({ ...c, communityId })),
    periods,
    exports,
    timecards,
    employees,
    adjustments: adj,
    subscriptions: webhooks.map((w) => ({ ...w, secret: '' })),
  })
  return { store, communityId, counts: { periods: periods.length, exports: exports.length, timecards: timecards.length, employees: employees.length, adjustments: adj.length } }
}
