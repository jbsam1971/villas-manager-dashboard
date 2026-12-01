import { useMemo, useState } from 'preact/hooks'
import { CODE_LABEL } from '../lib/timekeeping/display.ts'
import { buildSnapshot, COLUMN_LABEL, renderFile, sampleSnapshot } from '../lib/timekeeping/payroll.ts'
import type { CodeMapEntry, ColumnKey, DateFormat, ExportCard, ExportProfile } from '../lib/timekeeping/payroll.ts'
import type { TimekeepingData } from '../lib/timekeeping/data.ts'
import { ALL_COLUMN_KEYS, saveCodeMap, saveProfile } from '../lib/timekeeping/payrollData.ts'
import type { PayrollSetup as SetupData } from '../lib/timekeeping/payrollData.ts'
import { PAY_CODES } from '../lib/timekeeping/types.ts'

interface Props {
  setup: SetupData
  tk: TimekeepingData
  /** The saved cards of the period being looked at, used to preview with real numbers when some are approved. */
  cards: ExportCard[] | null
  onSaved: () => void
  onNotice: (n: { tone: 'ok' | 'error'; text: string }) => void
}

const DATE_FORMATS: DateFormat[] = ['MM/DD/YYYY', 'M/D/YYYY', 'YYYY-MM-DD', 'DD/MM/YYYY']

/** Payroll setup: the provider, the pay code map and the export profile editor with a live preview of the file. */
export function PayrollSetup({ setup, tk, cards, onSaved, onNotice }: Props) {
  const row = setup.profiles.find((p) => p.active) ?? setup.profiles[0]
  const provider = setup.providers.find((p) => p.active) ?? setup.providers[0]
  const [profile, setProfile] = useState<ExportProfile>(() => row?.profile ?? { name: 'Generic CSV', provider: 'Generic CSV', granularity: 'per_employee', valueType: 'both', columns: [], dateFormat: 'MM/DD/YYYY', decimals: 2, fileNamePattern: 'payroll_{period_start}_{period_end}_v{version}.csv', delimiter: ',', headerRow: true })
  const [map, setMap] = useState<CodeMapEntry[]>(() =>
    PAY_CODES.map((c) => setup.codeMap.find((m) => m.ourCode === c) ?? { ourCode: c, earningCode: '', earningName: '', active: true }),
  )
  const [busy, setBusy] = useState<'map' | 'profile' | null>(null)

  const approved = (cards ?? []).filter((c) => !c.isAgency && (c.status === 'director_approved' || c.status === 'exported'))
  const usingSample = approved.length === 0
  const preview = useMemo(() => {
    try {
      const snapshot = usingSample
        ? sampleSnapshot(tk.schedule.communityName)
        : buildSnapshot({ community: tk.schedule.communityName, period: { id: 'preview', start: tk.periods[0]?.start ?? '2026-11-15', end: tk.periods[0]?.end ?? '2026-11-28', status: 'open' }, takenAt: 0, cards: approved, adjustments: [], payrollIds: {} })
      return renderFile(snapshot, profile, map, 1)
    } catch {
      return null
    }
  }, [profile, map, cards])

  const patch = (p: Partial<ExportProfile>) => setProfile((cur) => ({ ...cur, ...p }))
  const move = (i: number, d: number) =>
    setProfile((cur) => {
      const cols = [...cur.columns]
      const j = i + d
      if (j < 0 || j >= cols.length) return cur
      ;[cols[i], cols[j]] = [cols[j], cols[i]]
      return { ...cur, columns: cols }
    })
  const unused = ALL_COLUMN_KEYS.filter((k) => !profile.columns.some((c) => c.key === k))

  const saveMap = async () => {
    setBusy('map')
    try {
      await saveCodeMap(map, setup.codeMap, provider?.name ?? profile.provider)
      onNotice({ tone: 'ok', text: 'Pay code map saved.' })
      onSaved()
    } catch (e) {
      onNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(null)
    }
  }
  const saveProf = async () => {
    setBusy('profile')
    try {
      await saveProfile(profile, row)
      onNotice({ tone: 'ok', text: 'Export profile saved. The next file uses this layout.' })
      onSaved()
    } catch (e) {
      onNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <section class="staff-panel">
        <h2>Payroll provider and delivery</h2>
        <p class="staff-muted">
          Provider: <b>{provider?.name ?? profile.provider}</b> ({provider?.method ?? 'File'}). Delivery today: download the file. Sending to the provider's SFTP or by an expiring email link is switched on by BlueStep.
        </p>
        <p class="staff-note">
          No provider-specific format is built in. When you have a provider's current import template, add its columns, headers and formats below (or save another profile) and its earning codes in the map. No code change is needed.
        </p>
      </section>

      <section class="staff-panel">
        <div class="staff-panel-head">
          <h2>Pay code map</h2>
          <button type="button" class="staff-button staff-button-primary" disabled={busy !== null} onClick={() => void saveMap()}>
            {busy === 'map' ? 'Saving…' : 'Save pay code map'}
          </button>
        </div>
        <p class="staff-muted">Every pay code that appears on a timecard needs the earning code your payroll system uses. A blank code blocks the export.</p>
        <div class="tc-wrap">
          <table class="pay-table">
            <thead>
              <tr>
                <th>Our pay code</th>
                <th>Payroll earning code</th>
                <th>Payroll earning name</th>
                <th>In use</th>
              </tr>
            </thead>
            <tbody>
              {map.map((m, i) => (
                <tr key={m.ourCode} class={m.active && !m.earningCode.trim() ? 'pay-missing' : ''}>
                  <td>
                    <b>{m.ourCode}</b> <span class="staff-sub">{CODE_LABEL[m.ourCode]}</span>
                  </td>
                  <td>
                    <input type="text" aria-label={`Earning code for ${m.ourCode}`} value={m.earningCode} onInput={(e) => setMap(map.map((x, j) => (j === i ? { ...x, earningCode: (e.target as HTMLInputElement).value } : x)))} />
                  </td>
                  <td>
                    <input type="text" aria-label={`Earning name for ${m.ourCode}`} value={m.earningName} onInput={(e) => setMap(map.map((x, j) => (j === i ? { ...x, earningName: (e.target as HTMLInputElement).value } : x)))} />
                  </td>
                  <td>
                    <input type="checkbox" aria-label={`${m.ourCode} in use`} checked={m.active} onChange={(e) => setMap(map.map((x, j) => (j === i ? { ...x, active: (e.target as HTMLInputElement).checked } : x)))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section class="staff-panel">
        <div class="staff-panel-head">
          <h2>Export profile: the file layout</h2>
          <button type="button" class="staff-button staff-button-primary" disabled={busy !== null || profile.columns.length === 0} onClick={() => void saveProf()}>
            {busy === 'profile' ? 'Saving…' : 'Save export profile'}
          </button>
        </div>
        <div class="pay-profile-grid">
          <label>
            Profile name
            <input type="text" value={profile.name} onInput={(e) => patch({ name: (e.target as HTMLInputElement).value })} />
          </label>
          <label>
            One row per
            <select value={profile.granularity} onChange={(e) => patch({ granularity: (e.target as HTMLSelectElement).value as ExportProfile['granularity'] })}>
              <option value="per_employee">Employee and pay code</option>
              <option value="per_day">Day, employee and pay code</option>
            </select>
          </label>
          <label>
            Show
            <select value={profile.valueType} onChange={(e) => patch({ valueType: (e.target as HTMLSelectElement).value as ExportProfile['valueType'] })}>
              <option value="both">Hours and amounts</option>
              <option value="hours">Hours only</option>
              <option value="amounts">Amounts only</option>
            </select>
          </label>
          <label>
            Date format
            <select value={profile.dateFormat} onChange={(e) => patch({ dateFormat: (e.target as HTMLSelectElement).value as DateFormat })}>
              {DATE_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          <label>
            Decimal places
            <input type="number" min={0} max={4} value={profile.decimals} onInput={(e) => patch({ decimals: Math.max(0, Math.min(4, Number((e.target as HTMLInputElement).value) || 0)) })} />
          </label>
          <label>
            Separator
            <select value={profile.delimiter} onChange={(e) => patch({ delimiter: (e.target as HTMLSelectElement).value })}>
              <option value=",">Comma</option>
              <option value=";">Semicolon</option>
              <option value={'\t'}>Tab</option>
              <option value="|">Pipe</option>
            </select>
          </label>
          <label class="pay-wide">
            File name (use {'{period_start}'}, {'{period_end}'}, {'{version}'}, {'{community}'})
            <input type="text" value={profile.fileNamePattern} onInput={(e) => patch({ fileNamePattern: (e.target as HTMLInputElement).value })} />
          </label>
          <label class="pay-check">
            <input type="checkbox" checked={profile.headerRow} onChange={(e) => patch({ headerRow: (e.target as HTMLInputElement).checked })} />
            Include a header row
          </label>
        </div>

        <h3>Columns, in order</h3>
        <ol class="pay-columns">
          {profile.columns.map((c, i) => (
            <li key={c.key}>
              <span class="pay-col-name">{COLUMN_LABEL[c.key]}</span>
              <input type="text" aria-label={`Header for ${COLUMN_LABEL[c.key]}`} value={c.header} onInput={(e) => patch({ columns: profile.columns.map((x, j) => (j === i ? { ...x, header: (e.target as HTMLInputElement).value } : x)) })} />
              <button type="button" class="staff-button" aria-label={`Move ${COLUMN_LABEL[c.key]} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                ↑
              </button>
              <button type="button" class="staff-button" aria-label={`Move ${COLUMN_LABEL[c.key]} down`} disabled={i === profile.columns.length - 1} onClick={() => move(i, 1)}>
                ↓
              </button>
              <button type="button" class="staff-button" aria-label={`Remove ${COLUMN_LABEL[c.key]}`} onClick={() => patch({ columns: profile.columns.filter((_, j) => j !== i) })}>
                Remove
              </button>
            </li>
          ))}
        </ol>
        {unused.length > 0 && (
          <label class="pay-add-col">
            Add a column
            <select
              value=""
              onChange={(e) => {
                const key = (e.target as HTMLSelectElement).value as ColumnKey
                if (key) patch({ columns: [...profile.columns, { key, header: COLUMN_LABEL[key] }] })
              }}
            >
              <option value="">Choose…</option>
              {unused.map((k) => (
                <option key={k} value={k}>
                  {COLUMN_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
        )}

        <h3>Preview of the file</h3>
        <p class="staff-muted">{usingSample ? 'Sample data (no timecards are approved in this period yet).' : 'Built from the approved timecards of the selected pay period.'}</p>
        <pre class="pay-file">{preview ? preview.contents : 'The preview could not be built.'}</pre>
      </section>
    </>
  )
}
