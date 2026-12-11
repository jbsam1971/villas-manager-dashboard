import { useState } from 'preact/hooks'
import { NavGroup } from './components/NavGroup.tsx'
import { groupOfPath } from './lib/navGroup.ts'
import { Router, Route, Link } from 'preact-router'
import type { RouterOnChangeArgs } from 'preact-router'
import { Dashboard } from './pages/Dashboard.tsx'
import { Residents } from './pages/Residents.tsx'
import { AddResident } from './pages/AddResident.tsx'
import { Rooms } from './pages/Rooms.tsx'
import { AddRoom } from './pages/AddRoom.tsx'
import { RoomRecord } from './pages/RoomRecord.tsx'
import { Settings } from './pages/Settings.tsx'
import { Huddle } from './pages/Huddle.tsx'
import { HuddleDay } from './pages/HuddleDay.tsx'
import { HuddleActions } from './pages/HuddleActions.tsx'
import { Incidents } from './pages/Incidents.tsx'
import { Transfers } from './pages/Transfers.tsx'
import { Survey } from './pages/Survey.tsx'
import { HuddlePast } from './pages/HuddlePast.tsx'
import { PastEntries, PastEntriesHome } from './pages/PastEntries.tsx'
import { useBranding } from './lib/brandingStore.ts'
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
function IconHuddle() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <circle cx="8" cy="8" r="2.6" />
      <circle cx="16" cy="8" r="2.6" />
      <path d="M3 19c0-3 2.2-5 5-5s5 2 5 5" />
      <path d="M13 14.3c.9-.5 1.9-.8 3-.8 2.8 0 5 2 5 5" />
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
function IconSettings() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" />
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
  // The community name, line and logo at the top of the menu (set on the Settings page).
  const branding = useBranding()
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
  // Which menu group the page you are on belongs to: that group starts open, the others tucked away.
  const menuGroup = groupOfPath(path)
  const reportGroup = path.startsWith('/reports/') ? path.split('/')[2] ?? '' : ''
  const onFormerProviders = path === '/providers/former' || (path.startsWith('/providers/') && path.includes('from=former'))
  const onActiveProviders = !onFormerProviders && (path === '/providers' || (path.startsWith('/providers/') && path !== '/providers/new'))
  const onFormerResidents = path === '/residents/former' || (path.startsWith('/residents/') && path.includes('from=former'))
  const onActiveResidents = !onFormerResidents && (path === '/residents' || (path.startsWith('/residents/') && path !== '/residents/new'))
  // Rooms covers the list, each room's page and Add New Room (a button on the list, not a menu link).
  const onRooms = path === '/rooms' || path.startsWith('/rooms/')
  const onActiveStaff = path === '/staff' || (path.startsWith('/staff/') && path !== '/staff/discharged' && path !== '/staff/new')

  return (
    <div id="app-shell" class={isFullBleedRoute ? 'app-shell-full' : undefined}>
      {!isFullBleedRoute && (
        <nav class="db-nav" aria-label="Dashboard sections">
          <div class="db-nav-brand">
            <div class={`db-nav-logo${branding.logo ? ' db-nav-logo-image' : ''}`} aria-label="Community logo">
              {branding.logo ? <img src={branding.logo} alt="" /> : 'LOGO'}
            </div>
            <div class="db-nav-brand-text">
              <span class="db-nav-brand-name">{branding.name}</span>
              {branding.subtitle && <span class="db-nav-brand-sub">{branding.subtitle}</span>}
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
              <NavGroup icon={<IconHuddle />} label="Morning Huddle" active={menuGroup === 'huddle'}>
                <Link href="/huddle" class={`db-nav-sublink${path === '/huddle' ? ' active' : ''}`}>
                  <span class="db-nav-sublink-dot" aria-hidden="true" />
                  Start today’s huddle
                </Link>
                <Link href="/huddle/actions" class={`db-nav-sublink${path.split('?')[0] === '/huddle/actions' ? ' active' : ''}`}>
                  <span class="db-nav-sublink-dot" aria-hidden="true" />
                  Action items
                </Link>
                <Link href="/huddle/past" class={`db-nav-sublink${path === '/huddle/past' || path.startsWith('/huddle/day/') ? ' active' : ''}`}>
                  <span class="db-nav-sublink-dot" aria-hidden="true" />
                  Past huddles
                </Link>
              </NavGroup>
              <NavGroup icon={<IconStaffing />} label="HR & Staffing" active={menuGroup === 'staff'}>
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
              </NavGroup>
              <NavGroup icon={<IconResidents />} label="Residents" active={menuGroup === 'residents'}>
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
                <Link href="/rooms" class={`db-nav-sublink${onRooms ? ' active' : ''}`}>
                  <span class="db-nav-sublink-dot" aria-hidden="true" />
                  Rooms
                </Link>
                <Link href="/incidents" class={`db-nav-sublink${path.split('?')[0] === '/incidents' ? ' active' : ''}`}>
                  <span class="db-nav-sublink-dot" aria-hidden="true" />
                  Incidents
                </Link>
                <Link href="/transfers" class={`db-nav-sublink${path.split('?')[0] === '/transfers' ? ' active' : ''}`}>
                  <span class="db-nav-sublink-dot" aria-hidden="true" />
                  Hospital Transfers
                </Link>
                <Link href="/survey" class={`db-nav-sublink${path.split('?')[0] === '/survey' ? ' active' : ''}`}>
                  <span class="db-nav-sublink-dot" aria-hidden="true" />
                  Survey Readiness
                </Link>
              </NavGroup>
              <NavGroup icon={<IconProviders />} label="Providers" active={menuGroup === 'providers'}>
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
              </NavGroup>
              <NavGroup icon={<IconMedications />} label="Medications" active={menuGroup === 'medications'}>
                <Link href="/mar" class={`db-nav-sublink${path === '/mar' ? ' active' : ''}`}>
                  <span class="db-nav-sublink-dot" aria-hidden="true" />
                  MAR
                </Link>
              </NavGroup>
              <NavGroup icon={<IconReports />} label="Reports" active={menuGroup === 'reports'}>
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
              </NavGroup>
            </div>
          )}

          {isExecutiveRoute && (
            <div class="db-nav-links">
              <Link href="/settings" class={path === '/settings' ? 'active' : undefined}>
                <IconSettings />
                Settings
              </Link>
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
          <Route path="/incidents" component={Incidents} />
          <Route path="/transfers" component={Transfers} />
          <Route path="/survey" component={Survey} />
          <Route path="/residents/new" component={AddResident} />
          <Route path="/residents/profile/:id" component={ResidentProfile} />
          <Route path="/residents/:id" component={ResidentRecord} />
          <Route path="/settings" component={Settings} />
          <Route path="/huddle" component={Huddle} />
          <Route path="/huddle/actions" component={HuddleActions} />
          <Route path="/huddle/past" component={HuddlePast} />
          <Route path="/huddle/day/:date" component={HuddleDay} />
          <Route path="/history" component={PastEntriesHome} />
          <Route path="/history/:source" component={PastEntries} />
          <Route path="/rooms" component={Rooms} />
          <Route path="/rooms/new" component={AddRoom} />
          <Route path="/rooms/:id" component={RoomRecord} />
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
