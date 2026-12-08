import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { fetchResidentProfile } from '../lib/residentProfile.ts'
import type { ResidentProfile as Profile } from '../lib/residentProfile.ts'
import { fetchResidentLists } from '../lib/residentRecords.ts'
import type { ResidentRow } from '../lib/residentRecords.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import { AllergiesCard, CareTeamCard, DemographicsCard, DiagnosesCard, AdmissionCard, VitalsCard } from './ResidentRecord.tsx'
import { ResidentBanner } from '../components/ResidentBanner.tsx'
import { RecordLayout } from '../components/RecordLayout.tsx'
import { AboutMeSection, ChangesSection, CoverageSection, ImmunizationsCard, LatestActivityCard, TimelineSection, useLife, useTimeline } from '../components/ResidentLife.tsx'
import { GlanceCards, useFlags, useSafety } from '../components/ResidentOverview.tsx'
import { CarePlanSection, PeopleLegalSection, SafetySection, useCare } from '../components/ResidentCare.tsx'
import { bannerFacts } from '../lib/residentSummary.ts'
import { toIso } from '../lib/roomRules.ts'
import './ResidentRecord.css'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string; code?: string }
  | { status: 'ready'; row: ResidentRow | null; former: boolean; profile: Profile }


/** A resident's profile by record id. Used for former residents and for active residents who are not in a room yet. */
export function ResidentProfile({ id }: { id?: string }) {
  const recordId = id ? decodeURIComponent(id) : ''
  const [state, setState] = useState<LoadState>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })
    Promise.all([fetchResidentLists(), fetchResidentProfile(recordId)])
      .then(([lists, profile]) => {
        if (cancelled) return
        const active = lists.active.find((r) => r.recordId === recordId) ?? null
        const former = lists.former.find((r) => r.recordId === recordId) ?? null
        setState({ status: 'ready', row: active ?? former, former: !active && !!former, profile })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setState({ status: 'error', message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })
      })
    return () => {
      cancelled = true
    }
  }, [recordId])

  if (state.status === 'loading') {
    return (
      <div class="resident-record-page">
        <h2>Resident</h2>
        <p>Loading resident…</p>
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div class="resident-record-page">
        <h2>Resident</h2>
        {state.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="resident-record-error">Could not load resident data: {state.message}</p>}
      </div>
    )
  }
  const { row, former, profile } = state
  if (!row) {
    return (
      <div class="resident-record-page">
        <h2>Resident not found</h2>
        <p class="resident-record-not-found">We couldn't find a resident matching this link, or the link is out of date.</p>
        <Link class="resident-record-back-link" href="/residents">
          Back to Active Residents
        </Link>
      </div>
    )
  }

  return <ProfileBody recordId={recordId} row={row} former={former} profile={profile} />
}

function ProfileBody({ recordId, row, former, profile }: { recordId: string; row: ResidentRow; former: boolean; profile: Profile }) {
  const safety = useSafety(recordId)
  const care = useCare(recordId)
  const life = useLife(recordId)
  const events = useTimeline(life)
  const flags = useFlags(safety, profile, care, life)
  const today = useMemo(() => toIso(new Date()), [])
  const top = bannerFacts(profile.demographics?.birthDate ?? null, row.admitted ? row.admitted.toLocaleDateString('en-US') : null, today)
  return (
    <div class="resident-record-page rr-wide">
      <Link class="resident-record-back-link" href={former ? '/residents/former' : '/residents'}>
        ‹ {former ? 'Former Residents' : 'Active Residents'}
      </Link>
      <ResidentBanner name={row.name} where={former ? 'Former resident' : row.room ?? 'No room assigned yet'} ageText={top.ageText} stayText={top.stayText} photoUrl={safety.facts?.photoUrl ?? null} flags={flags} problem={safety.problem} />
      <RecordLayout
        panels={{
          overview: (
            <>
              <section id="rr-glance" class="rr-section" aria-label="At a glance">
                <GlanceCards profile={profile} facts={safety.facts} />
              </section>
              <LatestActivityCard life={life} events={events} />
            </>
          ),
          health: (
            <section id="rr-health" class="rr-section" aria-label="Health">
              <h2>Health</h2>
              <div class="rr-grid">
                <AllergiesCard profile={profile} />
                <DiagnosesCard profile={profile} />
                <VitalsCard profile={profile} />
                <DemographicsCard profile={profile} />
                <ImmunizationsCard life={life} today={today} />
              </div>
            </section>
          ),
          care: (
            <>
              <CarePlanSection care={care} today={today} />
              <SafetySection care={care} facts={safety.facts} today={today} />
            </>
          ),
          about: <AboutMeSection life={life} />,
          people: <PeopleLegalSection care={care} facts={safety.facts} profile={profile} extra={<><CareTeamCard profile={profile} /><AdmissionCard profile={profile} /></>} />,
          timeline: <TimelineSection life={life} events={events} />,
          records: (
            <>
              <CoverageSection life={life} care={care} />
              <ChangesSection life={life} />
            </>
          ),
        }}
      />
    </div>
  )
}
