// Public API (v1) — every piece of data the handlers need, behind one interface.
//
// Every method that touches a community's data takes the communityId FIRST and must return only that community's rows.
// That is how one community's client can never see another's: the handlers always pass the community from the verified
// token, never one from the request. MemoryApiStore (used by the tests and the in-app explorer) shows the expected
// behaviour; BlueStep implements the same interface over the platform.

import type {
  ApiAdjustment, ApiClient, ApiEmployee, ApiExportRecord, ApiPeriod, ApiTimecard, AuditEntry, IdempotencyRecord, WebhookDelivery, WebhookSubscription,
} from './types.ts'

export interface ApiStore {
  // ---- clients (global: a client id identifies its community)
  clientByClientId(clientId: string): Promise<ApiClient | null>
  touchClient(communityId: string, clientId: string, at: number): Promise<void>

  // ---- the data a partner can read (all scoped by community)
  listPeriods(communityId: string): Promise<ApiPeriod[]>
  getPeriod(communityId: string, periodId: string): Promise<ApiPeriod | null>
  listExports(communityId: string, periodId: string): Promise<ApiExportRecord[]>
  listTimecards(communityId: string, periodId: string): Promise<ApiTimecard[]>
  listEmployees(communityId: string): Promise<ApiEmployee[]>
  listAdjustments(communityId: string): Promise<ApiAdjustment[]>

  // ---- the one thing a partner can write
  saveAcknowledgement(communityId: string, exportId: string, reference: string | null, at: number): Promise<ApiExportRecord | null>

  // ---- idempotency, rate limits and the audit log
  getIdempotency(scopeKey: string): Promise<IdempotencyRecord | null>
  putIdempotency(record: IdempotencyRecord): Promise<void>
  /** Adds one to the request count for a client in a one-minute window and returns the new count. */
  incrementRate(counterKey: string, windowStart: number): Promise<number>
  appendAudit(entry: AuditEntry): Promise<void>

  // ---- webhooks
  listSubscriptions(communityId: string): Promise<WebhookSubscription[]>
  saveSubscription(subscription: WebhookSubscription): Promise<void>
  appendDelivery(delivery: WebhookDelivery): Promise<void>
  /** Deliveries still waiting for a retry that is due at or before `now`, across communities. */
  dueDeliveries(now: number): Promise<WebhookDelivery[]>
  /** Marks an earlier delivery as handled so it is not retried again. */
  closeDelivery(id: string): Promise<void>
  listDeliveries(communityId: string): Promise<WebhookDelivery[]>
}

export interface MemorySeed {
  clients?: ApiClient[]
  periods?: ApiPeriod[]
  exports?: ApiExportRecord[]
  timecards?: ApiTimecard[]
  employees?: ApiEmployee[]
  adjustments?: ApiAdjustment[]
  subscriptions?: WebhookSubscription[]
}

/** An in-memory ApiStore: the tests, and the in-app explorer (loaded from the sandbox data). */
export class MemoryApiStore implements ApiStore {
  clients: ApiClient[]
  periods: ApiPeriod[]
  exports: ApiExportRecord[]
  timecards: ApiTimecard[]
  employees: ApiEmployee[]
  adjustments: ApiAdjustment[]
  subscriptions: WebhookSubscription[]
  audit: AuditEntry[] = []
  deliveries: WebhookDelivery[] = []
  private idem = new Map<string, IdempotencyRecord>()
  private rates = new Map<string, number>()
  private closed = new Set<string>()

  constructor(seed: MemorySeed = {}) {
    this.clients = seed.clients ?? []
    this.periods = seed.periods ?? []
    this.exports = seed.exports ?? []
    this.timecards = seed.timecards ?? []
    this.employees = seed.employees ?? []
    this.adjustments = seed.adjustments ?? []
    this.subscriptions = seed.subscriptions ?? []
  }

  async clientByClientId(clientId: string): Promise<ApiClient | null> {
    return this.clients.find((c) => c.clientId === clientId) ?? null
  }

  async touchClient(communityId: string, clientId: string, at: number): Promise<void> {
    const c = this.clients.find((x) => x.communityId === communityId && x.clientId === clientId)
    if (c) c.lastUsedAt = at
  }

  async listPeriods(communityId: string): Promise<ApiPeriod[]> {
    return this.periods.filter((p) => p.communityId === communityId)
  }

  async getPeriod(communityId: string, periodId: string): Promise<ApiPeriod | null> {
    return this.periods.find((p) => p.communityId === communityId && p.id === periodId) ?? null
  }

  async listExports(communityId: string, periodId: string): Promise<ApiExportRecord[]> {
    return this.exports.filter((e) => e.communityId === communityId && e.periodId === periodId)
  }

  async listTimecards(communityId: string, periodId: string): Promise<ApiTimecard[]> {
    return this.timecards.filter((t) => t.communityId === communityId && t.periodId === periodId)
  }

  async listEmployees(communityId: string): Promise<ApiEmployee[]> {
    return this.employees.filter((e) => e.communityId === communityId)
  }

  async listAdjustments(communityId: string): Promise<ApiAdjustment[]> {
    return this.adjustments.filter((a) => a.communityId === communityId)
  }

  async saveAcknowledgement(communityId: string, exportId: string, reference: string | null, at: number): Promise<ApiExportRecord | null> {
    const e = this.exports.find((x) => x.communityId === communityId && x.id === exportId)
    if (!e) return null
    e.acknowledgedAt = at
    e.acknowledgementReference = reference
    return e
  }

  async getIdempotency(scopeKey: string): Promise<IdempotencyRecord | null> {
    return this.idem.get(scopeKey) ?? null
  }

  async putIdempotency(record: IdempotencyRecord): Promise<void> {
    this.idem.set(record.scopeKey, record)
  }

  async incrementRate(counterKey: string, windowStart: number): Promise<number> {
    const k = `${counterKey}|${windowStart}`
    const n = (this.rates.get(k) ?? 0) + 1
    this.rates.set(k, n)
    return n
  }

  async appendAudit(entry: AuditEntry): Promise<void> {
    this.audit.push(entry)
  }

  async listSubscriptions(communityId: string): Promise<WebhookSubscription[]> {
    return this.subscriptions.filter((s) => s.communityId === communityId)
  }

  async saveSubscription(subscription: WebhookSubscription): Promise<void> {
    const i = this.subscriptions.findIndex((s) => s.id === subscription.id && s.communityId === subscription.communityId)
    if (i >= 0) this.subscriptions[i] = subscription
    else this.subscriptions.push(subscription)
  }

  async appendDelivery(delivery: WebhookDelivery): Promise<void> {
    this.deliveries.push(delivery)
  }

  async dueDeliveries(now: number): Promise<WebhookDelivery[]> {
    return this.deliveries.filter((d) => d.status === 'failed' && d.nextAttemptAt !== null && d.nextAttemptAt <= now && !this.closed.has(d.id))
  }

  async closeDelivery(id: string): Promise<void> {
    this.closed.add(id)
  }

  async listDeliveries(communityId: string): Promise<WebhookDelivery[]> {
    return this.deliveries.filter((d) => d.communityId === communityId)
  }
}
