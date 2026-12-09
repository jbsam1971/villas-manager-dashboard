// The "at a glance" part of a resident's record, and the loader for the safety facts behind the banner.

import { useEffect, useMemo, useState } from 'preact/hooks'
import { jumpTo } from './ResidentBanner.tsx'
import { fetchResidentFacts } from '../lib/residentFacts.ts'
import type { ResidentFacts } from '../lib/residentFacts.ts'
import type { ResidentProfile } from '../lib/residentProfile.ts'
import { fetchResidentsToWatch } from '../lib/residentWarnings.ts'
import { buildFlags } from '../lib/residentSummary.ts'
import type { Flag } from '../lib/residentSummary.ts'
import { toIso } from '../lib/roomRules.ts'
import type { Care } from './ResidentCare.tsx'
import type { Life } from './ResidentLife.tsx'
import { documentAlerts } from '../lib/residentLife.ts'
import { vitalsFreshness } from '../lib/dateText.ts'

export interface Safety {
  facts: ResidentFacts | null
  /** The platform's own warning texts for this resident (high resp rate, low O2…). */
  watch: string[]
  problem: string | null
}

/** Loads the safety facts for one resident. `id` is the id the app routes by; `routeId` (active residents in a room) also finds their warnings. */
export function useSafety(id: string, routeId?: string, rev = 0): Safety {
  const today = useMemo(() => toIso(new Date()), [])
  const [state, setState] = useState<Safety>({ facts: null, watch: [], problem: null })
  useEffect(() => {
    let live = true
    // A reload after an edit keeps what is on screen until the new facts arrive.
    if (rev === 0) setState({ facts: null, watch: [], problem: null })
    Promise.all([fetchResidentFacts(id, today), routeId ? fetchResidentsToWatch().catch(() => []) : Promise.resolve([])])
      .then(([facts, watchers]) => live && setState({ facts, watch: watchers.find((w) => w.residentTopId === routeId)?.signals ?? [], problem: null }))
      .catch((e: unknown) => live && setState({ facts: null, watch: [], problem: e instanceof Error ? e.message : String(e) }))
    return () => {
      live = false
    }
  }, [id, routeId, today, rev])
  return state
}

/** The alerts for the banner, or null while the facts are still loading. */
export function useFlags(safety: Safety, profile: ResidentProfile, care?: Care, life?: Life): Flag[] | null {
  const today = useMemo(() => toIso(new Date()), [])
  return useMemo(() => {
    if (!safety.facts) return null
    const f = safety.facts
    return buildFlags({
      allergies: profile.allergies.map((a) => ({ name: a.allergyName, severity: a.severity })),
      fall: f.fall,
      diet: f.diet,
      hospiceAgency: f.hospiceAgency,
      resistantInfection: f.resistantInfection,
      watch: safety.watch,
      codeStatus: f.codeStatus,
      carePlan: care?.facts ? (care.facts.plan ? { nextReview: care.facts.plan.nextReview } : null) : undefined,
      documents: life?.facts ? documentAlerts(life.facts.documents, today) : undefined,
      today,
    })
  }, [safety, profile, care, life, today])
}

const phoneOf = (c: ResidentProfile['contacts'][number]): string => c.cellPhone || c.homePhone || c.workPhone || ''

function More({ n, target }: { n: number; target: string }) {
  return n > 0 ? (
    <p class="rr-more">
      <button type="button" onClick={() => jumpTo(target)}>
        {n} more…
      </button>
    </p>
  ) : null
}

/** The line under the latest vital signs: when they were taken and how long ago, in amber when they may be out of date. */
export function VitalsCaption({ taken }: { taken: string | null | undefined }) {
  const today = useMemo(() => toIso(new Date()), [])
  const f = vitalsFreshness(taken, today)
  return <p class={f.stale ? 'resident-record-vitals-caption rr-stale' : 'resident-record-vitals-caption'}>{f.stale && taken ? `${f.text} — may be out of date` : f.text}</p>
}

/** The facts people look up most, in one glance: latest vitals, diagnoses, who to call, care team, coverage. */
export function GlanceCards({ profile, facts, billingTotal }: { profile: ResidentProfile; facts: ResidentFacts | null; billingTotal?: string }) {
  const v = profile.vitalSigns[0]
  const stats = v
    ? [
        ['Blood pressure', v.bloodPressure],
        ['Heart rate', v.heartRate],
        ['Temperature', v.temperature],
        ['O2 sats', v.o2Sats],
        ['Weight', v.weight],
      ].filter((x): x is [string, string] => !!x[1])
    : []
  const diagnoses = [...profile.diagnoses].filter((d) => d.diagnosis && !d.end).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
  const contacts = profile.contacts.slice(0, 3)

  return (
    <div class="rr-grid">
      <div class="resident-record-card resident-record-section-card">
        <h3>Latest vital signs</h3>
        {stats.length === 0 ? (
          <p class="resident-record-empty">No vital signs recorded.</p>
        ) : (
          <>
            <div class="resident-record-vitals-latest">
              {stats.map(([label, value]) => (
                <div class="resident-record-vital-stat" key={label}>
                  <span class="resident-record-vital-stat-label">{label}</span>
                  <span class="resident-record-vital-stat-value">{value}</span>
                </div>
              ))}
            </div>
            <VitalsCaption taken={v?.dateTimeTaken} />
          </>
        )}
      </div>

      <div class="resident-record-card resident-record-section-card">
        <h3>Current diagnoses</h3>
        {diagnoses.length === 0 ? (
          <p class="resident-record-empty">No current diagnoses recorded.</p>
        ) : (
          <ul class="rr-lines">
            {diagnoses.slice(0, 5).map((d, i) => (
              <li key={i}>
                <span>
                  {d.diagnosis}
                  {d.isPrimary ? ' (Primary)' : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
        <More n={Math.max(0, diagnoses.length - 5)} target="health" />
      </div>

      <div class="resident-record-card resident-record-section-card">
        <h3>Who to call</h3>
        {facts?.powerOfAttorney && (
          <p class="rr-lines">
            <strong>Power of attorney:</strong> {facts.powerOfAttorney.name}
            {facts.powerOfAttorney.phone ? ` · ${facts.powerOfAttorney.phone}` : ''}
          </p>
        )}
        {contacts.length === 0 ? (
          <p class="resident-record-empty">No contacts recorded.</p>
        ) : (
          <ul class="rr-lines">
            {contacts.map((c, i) => (
              <li key={i}>
                <span>
                  <strong>{c.fullName}</strong>
                  {c.relationship ? ` · ${c.relationship}` : ''}
                </span>
                {phoneOf(c) && <span class="rr-sub">{phoneOf(c)}</span>}
              </li>
            ))}
          </ul>
        )}
        <More n={Math.max(0, profile.contacts.length - 3)} target="people" />
      </div>

      <div class="resident-record-card resident-record-section-card">
        <h3>Care team and coverage</h3>
        <ul class="rr-lines">
          {profile.providers.slice(0, 3).map((p, i) => (
            <li key={i}>
              <span>{p.provider}</span>
              {p.role && <span class="rr-sub">{p.role}</span>}
            </li>
          ))}
          {profile.providers.length === 0 && <li class="resident-record-empty">No care team members recorded.</li>}
          {facts?.hospital && (
            <li>
              <span>{facts.hospital}</span>
              <span class="rr-sub">Preferred hospital</span>
            </li>
          )}
          {facts?.insuranceCompany && (
            <li>
              <span>{facts.insuranceCompany}</span>
              <span class="rr-sub">Insurance</span>
            </li>
          )}
          {billingTotal && (
            <li>
              <span>{billingTotal}</span>
              <span class="rr-sub">Monthly total</span>
            </li>
          )}
        </ul>
        <More n={Math.max(0, profile.providers.length - 3)} target="people" />
      </div>
    </div>
  )
}
