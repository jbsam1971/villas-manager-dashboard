// Payroll connectors: one interface for "send this approved payroll snapshot to a payroll system and tell me how it went".
//
// Today there is ONE real connector: FileExportConnector, which makes the Generic CSV (or any export profile) and hands
// it over as a download. Direct connectors for a specific provider (Everee, Paycor, Paycom, ADP, ...) are added one at a
// time, only once we have that provider's CURRENT API documentation and sandbox credentials. Nothing is guessed:
// a new connector is a new class that implements PayrollConnector and is registered here; no screen changes.

import { renderFile, reconcile, sha256Hex } from '../payroll.ts'
import type { CodeMapEntry, ExportProfile, PayrollSnapshot } from '../payroll.ts'

export interface PushContext {
  profile: ExportProfile
  codeMap: CodeMapEntry[]
  /** 1 for the first send of a period, 2 for a re-export, ... */
  version: number
}

export interface PushResult {
  ok: boolean
  /** What to ask `status` about later: the provider's batch id, or for a file, its file name and checksum. */
  reference: string
  message: string
  fileName?: string
  checksum?: string
  rows?: number
  totalAmount?: number
  /** The file text for connectors that produce one. */
  contents?: string
}

export type ConnectorState = 'unknown' | 'pending' | 'delivered' | 'acknowledged' | 'failed'

export interface ConnectorStatus {
  state: ConnectorState
  message: string
}

export interface PayrollConnector {
  readonly name: string
  /** Sends the frozen snapshot. Must not change the snapshot or read live data. */
  push(snapshot: PayrollSnapshot, ctx: PushContext): Promise<PushResult>
  /** Asks how an earlier push is doing. */
  status(reference: string): Promise<ConnectorStatus>
}

/** Makes the export file from the profile and keeps it ready to download. Reports "delivered" once the file exists. */
export class FileExportConnector implements PayrollConnector {
  readonly name = 'file'
  private files = new Map<string, { acknowledged: boolean }>()

  async push(snapshot: PayrollSnapshot, ctx: PushContext): Promise<PushResult> {
    const file = renderFile(snapshot, ctx.profile, ctx.codeMap, ctx.version)
    const problems = reconcile(snapshot, file.rows)
    if (problems.length > 0) return { ok: false, reference: '', message: problems.map((p) => p.message).join(' ') }
    const checksum = await sha256Hex(file.contents)
    const reference = `file:${file.fileName}:${checksum.slice(0, 16)}`
    this.files.set(reference, { acknowledged: false })
    return { ok: true, reference, message: `File ${file.fileName} is ready to download.`, fileName: file.fileName, checksum, rows: file.totals.rows, totalAmount: file.totals.amount, contents: file.contents }
  }

  async status(reference: string): Promise<ConnectorStatus> {
    const f = this.files.get(reference)
    if (!f) return { state: 'unknown', message: 'No file was made with that reference.' }
    return f.acknowledged ? { state: 'acknowledged', message: 'Payroll confirmed the import.' } : { state: 'delivered', message: 'The file was made and is ready to download.' }
  }

  /** Called when the payroll system acknowledges the export (the API's acknowledge endpoint). */
  markAcknowledged(reference: string): boolean {
    const f = this.files.get(reference)
    if (!f) return false
    f.acknowledged = true
    return true
  }
}

/** A connector for tests: records pushes, and answers as told. */
export class FakeConnector implements PayrollConnector {
  readonly name: string
  readonly pushed: PayrollSnapshot[] = []
  /** What push should say. */
  nextPush: { ok: boolean; message: string } = { ok: true, message: 'Accepted.' }
  /** What status should say per reference. */
  states = new Map<string, ConnectorStatus>()
  private counter = 0

  constructor(name = 'fake') {
    this.name = name
  }

  async push(snapshot: PayrollSnapshot): Promise<PushResult> {
    this.pushed.push(snapshot)
    const reference = `fake-${++this.counter}`
    if (this.nextPush.ok) this.states.set(reference, { state: 'pending', message: 'Queued at the fake provider.' })
    return { ok: this.nextPush.ok, reference: this.nextPush.ok ? reference : '', message: this.nextPush.message }
  }

  async status(reference: string): Promise<ConnectorStatus> {
    return this.states.get(reference) ?? { state: 'unknown', message: 'Not known to the fake provider.' }
  }
}

// ---------------------------------------------------------------- the registry

const registry = new Map<string, PayrollConnector>()

export function registerConnector(connector: PayrollConnector): void {
  registry.set(connector.name, connector)
}

export function getConnector(name: string): PayrollConnector | null {
  return registry.get(name) ?? null
}

export function listConnectors(): string[] {
  return [...registry.keys()].sort()
}

/** Only for tests: empties the registry. */
export function clearConnectors(): void {
  registry.clear()
}

registerConnector(new FileExportConnector())
