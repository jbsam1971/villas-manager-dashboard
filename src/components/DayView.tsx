import { coverageForDay, dayOfWeek, shiftHours } from '../lib/scheduling/calc.ts'
import { shiftTypeOf } from '../lib/scheduling/candidates.ts'
import { clockLabel } from '../lib/scheduling/sms.ts'
import { WORKING_STATUSES } from '../lib/scheduling/types.ts'
import type { ScheduleData } from '../lib/scheduleData.ts'

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const GROUPS = ['Day', 'Evening', 'Night'] as const
const TIMES = { Day: '6 AM – 2 PM', Evening: '2 PM – 10 PM', Night: '10 PM – 6 AM' }

interface Props {
  data: ScheduleData
  date: string
  today: string
  selectedId: string | null
  onSelect: (shiftId: string) => void
}

/** One day, split into Day, Evening and Night: who works, who is off, what is open, and whether each shift is covered. */
export function DayView({ data, date, today, selectedId, onSelect }: Props) {
  const shifts = data.shifts.filter((s) => s.date === date && s.status !== 'cancelled')
  const coverage = coverageForDay(data.shifts, data.rules, date, data.census)
  const worked = shifts.filter((s) => s.employeeId && WORKING_STATUSES.includes(s.status)).reduce((sum, s) => sum + shiftHours(s), 0)

  return (
    <section class="staff-panel" aria-label="Day schedule">
      <div class="staff-panel-head">
        <h2>
          {DAY_NAMES[dayOfWeek(date)]}
          {date === today ? ' · today' : ''}
        </h2>
        <span class="staff-count">{Math.round(worked * 10) / 10} h scheduled</span>
      </div>
      <div class="sch-daygrid">
        {GROUPS.map((group) => {
          const mine = shifts.filter((s) => shiftTypeOf(s) === group).sort((a, b) => a.positionId.localeCompare(b.positionId) || (a.employeeId ?? '~').localeCompare(b.employeeId ?? '~'))
          const rows = coverage.filter((r) => r.templateId.split(/\s+/)[0] === group)
          const required = rows.reduce((s, r) => s + r.required, 0)
          const scheduled = rows.reduce((s, r) => s + Math.min(r.scheduled, r.required), 0)
          return (
            <div class="sch-daycol" key={group}>
              <div class="sch-daycol-head">
                <b>{group}</b>
                <span class="staff-sub">{TIMES[group]}</span>
                {required > 0 && <span class={`staff-chip ${scheduled >= required ? 'staff-chip-ok' : 'staff-chip-high'}`}>{scheduled >= required ? 'Covered' : `${required - scheduled} short`} · {scheduled}/{required}</span>}
              </div>
              {mine.length === 0 && <span class="staff-muted">Nothing scheduled.</span>}
              {mine.map((s) => {
                const name = data.meta[s.id]?.employeeName ?? ''
                const open = !s.employeeId && (s.status === 'open' || s.status === 'offered')
                const label = open ? 'Open' : s.status === 'called_off' ? `${name} · called off` : s.status === 'pto' ? `${name} · time off` : name || 'Unassigned'
                const clickable = open || s.status === 'scheduled' || s.status === 'filled'
                const body = (
                  <>
                    <span>
                      <b>{label}</b>
                      <span class="staff-sub">
                        {' '}
                        {s.positionId}
                        {s.unit ? ` · ${s.unit}` : ''}
                      </span>
                    </span>
                    <span class="staff-sub">
                      {clockLabel(s.startMin)}–{clockLabel(s.endMin)}
                      {s.status === 'offered' ? ' · offers out' : ''}
                    </span>
                  </>
                )
                const klass = `sch-dayitem${open ? ' sch-dayitem-open' : ''}${s.status === 'called_off' ? ' sch-dayitem-off' : ''}${selectedId === s.id ? ' sch-dayitem-picked' : ''}`
                return clickable ? (
                  <button type="button" key={s.id} class={klass} onClick={() => onSelect(s.id)}>
                    {body}
                  </button>
                ) : (
                  <div key={s.id} class={klass}>
                    {body}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </section>
  )
}
