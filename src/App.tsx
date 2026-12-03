import { useState } from 'preact/hooks'
import { Router, Route, Link } from 'preact-router'
import type { RouterOnChangeArgs } from 'preact-router'
import { Dashboard } from './pages/Dashboard.tsx'
import { Residents } from './pages/Residents.tsx'
import { AddResident } from './pages/AddResident.tsx'
import { Providers } from './pages/Providers.tsx'
import { ProviderRecord } from './pages/ProviderRecord.tsx'
import { AddProvider } from './pages/AddProvider.tsx'
import { ReportGroupPage, ReportsHub } from './pages/Reports.tsx'
import { ReportPage } from './pages/ReportPage.tsx'
import { ResidentProfile } from './pages/ResidentProfile.tsx'
import { ResidentRecord } from './pages/ResidentRecord.tsx'
import { Occupancy } from './pages/Occupancy.tsx'
import { RentRoll } from './pages/RentRoll.tsx'
import { CareStaffShift } from './pages/CareStaffShift.tsx'
import { CareStaffPhone } from './pages/CareStaffPhone.tsx'
import { MedicationDashboard } from './pages/MedicationDashboard.tsx'
import { EmarMedPass } from './pages/EmarMedPass.tsx'
import { Employees } from './pages/Employees.tsx'
import { AddStaff } from './pages/AddStaff.tsx'
import { EmployeeRecord } from './pages/EmployeeRecord.tsx'
import { TimeClockPhone } from './pages/TimeClockPhone.tsx'
import { StaffSchedule } from './pages/StaffSchedule.tsx'
import { StaffShiftPhone } from './pages/StaffShiftPhone.tsx'
import { StaffTexting } from './pages/StaffTexting.tsx'
import { Timecards } from './pages/Timecards.tsx'
import { Payroll } from './pages/Payroll.tsx'
import './App.css'

// Icons ported verbatim from the deepBLU mockup (project/Main.dc.html),
// one per mockup nav item below.
function IconToday() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <rect x="3" y="3" width="7" height="9" rx="1" />
      <rect x="14" y="3" width="7" height="5" rx="1" />
      <rect x="14" y="12" width="7" height="9" rx="1" />
      <rect x="3" y="16" width="7" height="5" rx="1" />
    </svg>
  )
}
function IconCensus() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <path d="M2 20V8l10-5 10 5v12" />
      <path d="M6 20v-7h12v7" />
      <path d="M2 20h20" />
    </svg>
  )
}
function IconClinical() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <path d="M3 12h4l2-5 4 10 2-5h6" />
    </svg>
  )
}
function IconMedications() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <rect x="3" y="9" width="18" height="6" rx="3" transform="rotate(-45 12 12)" />
      <path d="M9.5 9.5l5 5" />
    </svg>
  )
}
function IconStaffing() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5" />
      <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8" />
      <path d="M18 14.8c1.8.6 3 2.4 3.5 5.2" />
    </svg>
  )
}
function IconResidents() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.9-4 3.8-6 7-6s6.1 2 7 6" />
    </svg>
  )
}
function IconProviders() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M12 8v8" />
      <path d="M8 12h8" />
    </svg>
  )
}
function IconIncidents() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <path d="M12 3l10 18H2z" />
      <path d="M12 10v5" />
      <path d="M12 18v.5" />
    </svg>
  )
}
function IconSurvey() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <rect x="5" y="4" width="14" height="17" rx="1.5" />
      <path d="M9 4V2.5h6V4" />
      <path d="M9 13l2 2 4-4" />
    </svg>
  )
}
function IconReports() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <path d="M4 20V10" />
      <path d="M10 20V4" />
      <path d="M16 20v-7" />
      <path d="M22 20H2" />
    </svg>
  )
}
function IconChartingStaff() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <rect x="5" y="4" width="14" height="17" rx="1.5" />
      <path d="M9 4V2.5h6V4" />
      <path d="M9 11h6" />
      <path d="M9 15h4" />
    </svg>
  )
}

export function App() {
  const [path, setPath] = useState(window.location.pathname)
  // The Care Staff shift view is a standalone, full-bleed tablet/phone page
  // (its own header, no manager sidebar) — matching the Design artifact's
  // CareStaff.dc.html, which has no left nav at all. The manager sidebar
  // below is skipped for this route rather than squeezed around it.
  const isCareStaffRoute = path.startsWith('/care-staff')
  const isMedicationsRoute = path.startsWith('/medications')
  // The eMAR med-pass workflow is also full-bleed/no-sidebar, same reasoning
  // as Care Staff — it's a clinical charting tool, not a dashboard panel.
  const isMarRoute = path.startsWith('/mar')
  // The staff phone time clock is a standalone phone-width page, like the Care Staff phone view.
  const isTimeClockRoute = path.startsWith('/time-clock')
  const isStaffPhoneRoute = path.startsWith('/staff-phone')
  const isFullBleedRoute = isCareStaffRoute || isMarRoute || isTimeClockRoute || isStaffPhoneRoute
  // Everything else in the manager sidebar family is the Executive Dashboard
  // (Today, Residents, Occupancy, Rent Roll all live under this one nav group).
  const isExecutiveRoute = !isFullBleedRoute && !isMedicationsRoute
  // Active Staff covers the list and each person's record; Discharged Staff is its own list.
  // Active Residents covers the list and each person's record; Former Residents and Add New Resident are their own pages.
  // Active Providers covers the list and each provider's page; Former Providers and Add New Provider are their own pages.
  // Reports: each group link stays highlighted on its list page and on every report inside it.
  const reportGroup = path.startsWith('/reports/') ? path.split('/')[2] ?? '' : ''
  const onFormerProviders = path === '/providers/former' || (path.startsWith('/providers/') && path.includes('from=former'))
  const onActiveProviders = !onFormerProviders && (path === '/providers' || (path.startsWith('/providers/') && path !== '/providers/new'))
  const onFormerResidents = path === '/residents/former' || (path.startsWith('/residents/') && path.includes('from=former'))
  const onActiveResidents = !onFormerResidents && (path === '/residents' || (path.startsWith('/residents/') && path !== '/residents/new'))
  const onActiveStaff = path === '/staff' || (path.startsWith('/staff/') && path !== '/staff/discharged' && path !== '/staff/new')

  return (
    <div id="app-shell" class={isFullBleedRoute ? 'app-shell-full' : undefined}>
      {!isFullBleedRoute && (
        <nav class="db-nav" aria-label="Dashboard sections">
          <div class="db-nav-brand">
            <div class="db-nav-logo" aria-label="Community logo">
              LOGO
            </div>
            <div class="db-nav-brand-text">
              <span class="db-nav-brand-name">[Community name]</span>
              <span class="db-nav-brand-sub">Assisted Living · Memory Care</span>
            </div>
          </div>

          <div class="db-nav-links">
            <span class="db-nav-section-label">Dashboards</span>
            <Link activeClassName="active" class={isExecutiveRoute ? 'active' : undefined} href="/">
              <IconReports />
              Executive Dashboard
            </Link>
            <Link activeClassName="active" class={isMedicationsRoute ? 'active' : undefined} href="/medications">
              <IconMedications />
              MAR/Medication Dashboard
            </Link>
            <Link activeClassName="active" href="/care-staff">
              <IconChartingStaff />
              Charting Staff Dashboard
            </Link>
          </div>

          {isExecutiveRoute && (
            <div class="db-nav-links">
              <span class="db-nav-section-label">Executive view</span>
              <Link activeClassName="active" href="/">
                <IconToday />
                Today
              </Link>
              <div class="db-nav-group">
                <IconStaffing />
                HR &amp; Staffing
              </div>
              <Link href="/staff" class={`db-nav-sublink${onActiveStaff ? ' active' : ''}`}>
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                Active Staff
              </Link>
              <Link href="/staff/new" class={`db-nav-sublink${path === '/staff/new' ? ' active' : ''}`}>
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                Add New Staff
              </Link>
              <Link href="/staff/discharged" class={`db-nav-sublink${path === '/staff/discharged' ? ' active' : ''}`}>
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                Discharged Staff
              </Link>
              <Link href="/schedule" class={`db-nav-sublink${path === '/schedule' ? ' active' : ''}`}>
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                Staff schedule
              </Link>
              <Link href="/timecards" class={`db-nav-sublink${path === '/timecards' ? ' active' : ''}`}>
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                Timecards
              </Link>
              <Link href="/payroll" class={`db-nav-sublink${path === '/payroll' ? ' active' : ''}`}>
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                Payroll
              </Link>
              <div class="db-nav-group">
                <IconResidents />
                Residents
              </div>
              <Link href="/residents" class={`db-nav-sublink${onActiveResidents ? ' active' : ''}`}>
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                Active Residents
              </Link>
              <Link href="/residents/new" class={`db-nav-sublink${path === '/residents/new' ? ' active' : ''}`}>
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                Add New Resident
              </Link>
              <Link href="/residents/former" class={`db-nav-sublink${onFormerResidents ? ' active' : ''}`}>
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                Former Residents
              </Link>
              <div class="db-nav-group">
                <IconProviders />
                Providers
              </div>
              <Link href="/providers" class={`db-nav-sublink${onActiveProviders ? ' active' : ''}`}>
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                Active Providers
              </Link>
              <Link href="/providers/new" class={`db-nav-sublink${path === '/providers/new' ? ' active' : ''}`}>
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                Add New Provider
              </Link>
              <Link href="/providers/former" class={`db-nav-sublink${onFormerProviders ? ' active' : ''}`}>
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                Former Providers
              </Link>
              <div class="db-nav-group">
                <IconReports />
                Reports
              </div>
              {[
                ['staff', 'Staff Reports'],
                ['resident', 'Resident Reports'],
                ['medication', 'Medication Reports'],
                ['community', 'Community Reports'],
              ].map(([slug, label]) => (
                <Link key={slug} href={`/reports/${slug}`} class={`db-nav-sublink${reportGroup === slug ? ' active' : ''}`}>
                  <span class="db-nav-sublink-dot" aria-hidden="true" />
                  {label}
                </Link>
              ))}
              <a href="#">
                <IconCensus />
                Census &amp; occupancy
              </a>
              <a href="#">
                <IconClinical />
                Clinical
              </a>
              <a href="#">
                <IconMedications />
                Medications
              </a>
              <Link href="/mar" class="db-nav-sublink">
                <span class="db-nav-sublink-dot" aria-hidden="true" />
                MAR
              </Link>
              <a href="#">
                <IconIncidents />
                Incidents
              </a>
              <a href="#">
                <IconSurvey />
                Survey readiness
              </a>
            </div>
          )}

          {isMedicationsRoute && (
            <div class="db-nav-links">
              <span class="db-nav-section-label">Jump to</span>
              <a href="#pass">Med pass now</a>
              <a href="#flow">Order to administration</a>
              <a href="#exceptions">Exceptions</a>
              <a href="#prn">PRN follow-ups</a>
              <a href="#controlled">Controlled substances</a>
              <a href="#highrisk">High-risk meds</a>
              <a href="#refills">Refills &amp; supply</a>
              <a href="#reports">Medication reports</a>
            </div>
          )}

          <div class="db-nav-links db-nav-links-existing">
            <span class="db-nav-section-label">Existing reports</span>
            <Link activeClassName="active" href="/residents">
              Active Residents
            </Link>
            <Link activeClassName="active" href="/residents/former">
              Former Residents
            </Link>
            <Link activeClassName="active" href="/occupancy">
              Occupancy
            </Link>
            <Link activeClassName="active" href="/rent-roll">
              Rent Roll
            </Link>
            <Link activeClassName="active" href="/care-staff">
              Care staff view (preview)
            </Link>
            <Link activeClassName="active" href="/care-staff/phone">
              Care staff phone view (preview)
            </Link>
            <Link activeClassName="active" href="/staff">
              Active Staff
            </Link>
            <Link activeClassName="active" href="/staff/discharged">
              Discharged Staff
            </Link>
            <Link activeClassName="active" href="/schedule">
              Staff schedule
            </Link>
            <Link activeClassName="active" href="/timecards">
              Timecards
            </Link>
            <Link activeClassName="active" href="/payroll">
              Payroll export
            </Link>
            <Link activeClassName="active" href="/schedule/texting">
              Staff texting setup
            </Link>
            <Link activeClassName="active" href="/staff-phone">
              Staff phone: open shift text
            </Link>
            <Link activeClassName="active" href="/time-clock">
              Staff time clock (phone)
            </Link>
          </div>

          <div class="db-nav-sync">
            <span class="db-nav-sync-dot" aria-hidden="true" />
            Synced from eMAR, care plans and Rent Roll · 6:00 AM
          </div>
        </nav>
      )}
      <main class={isFullBleedRoute ? 'page page-full' : 'page'}>
        <Router onChange={(e: RouterOnChangeArgs) => setPath(e.url)}>
          <Route path="/" component={Dashboard} />
          <Route path="/residents" component={Residents} view="active" />
          <Route path="/residents/former" component={Residents} view="former" />
          <Route path="/residents/new" component={AddResident} />
          <Route path="/residents/profile/:id" component={ResidentProfile} />
          <Route path="/residents/:id" component={ResidentRecord} />
          <Route path="/occupancy" component={Occupancy} />
          <Route path="/rent-roll" component={RentRoll} />
          <Route path="/medications" component={MedicationDashboard} />
          <Route path="/mar" component={EmarMedPass} />
          <Route path="/care-staff" component={CareStaffShift} />
          <Route path="/care-staff/phone" component={CareStaffPhone} />
          <Route path="/reports" component={ReportsHub} />
          <Route path="/reports/:group" component={ReportGroupPage} />
          <Route path="/reports/:group/:report" component={ReportPage} />
          <Route path="/providers" component={Providers} view="active" />
          <Route path="/providers/former" component={Providers} view="former" />
          <Route path="/providers/new" component={AddProvider} />
          <Route path="/providers/:id" component={ProviderRecord} />
          <Route path="/staff" component={Employees} view="active" />
          <Route path="/staff/discharged" component={Employees} view="discharged" />
          <Route path="/staff/new" component={AddStaff} />
          <Route path="/staff/:id" component={EmployeeRecord} />
          <Route path="/schedule" component={StaffSchedule} />
          <Route path="/staff-phone" component={StaffShiftPhone} />
          <Route path="/schedule/texting" component={StaffTexting} />
          <Route path="/timecards" component={Timecards} />
          <Route path="/payroll" component={Payroll} />
          <Route path="/time-clock" component={TimeClockPhone} />
        </Router>
      </main>
    </div>
  )
}
