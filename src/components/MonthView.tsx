import { addDays, coverageForDay, dayOfWeek, shiftHours } from '../lib/scheduling/calc.ts'
import { WORKING_STATUSES } from '../lib/scheduling/types.ts'
import type { ScheduleData } from '../lib/scheduleData.ts'

const HEADERS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

interface Props {
  data: ScheduleData
  /** 'YYYY-MM-01' */
  monthStart: string
  today: string
  onPickDay: (date: string) => void
}

/** A calendar month: each day shows hours scheduled, open shifts and any short coverage. Click a day to open it. */
export function MonthView({ data, monthStart, today, onPickDay }: Props) {
  const first = monthStart
  const month = first.slice(0, 7)
  // Start the grid on the Sunday on or before the 1st and run whole weeks.
  const gridStart = addDays(first, -dayOfWeek(first))
  const cells: string[] = []
  for (let i = 0; i < 42; i++) {
    const d = addDays(gridStart, i)
    if (i >= 35 && !d.startsWith(month)) break
    cells.push(d)
  }

  return (
    <section class="staff-panel" aria-label="Month schedule">
      <div class="sch-month">
        {HEADERS.map((h) => (
          <div key={h} class="sch-month-head">
            {h}
          </div>
        ))}
        {cells.map((d) => {
          const inMonth = d.startsWith(month)
          const shifts = data.shifts.filter((s) => s.date === d)
          const hours = shifts.filter((s) => s.employeeId && WORKING_STATUSES.includes(s.status)).reduce((sum, s) => sum + shiftHours(s), 0)
          const open = shifts.filter((s) => !s.employeeId && (s.status === 'open' || s.status === 'offered')).length
          const short = coverageForDay(data.shifts, data.rules, d, data.census).reduce((sum, r) => sum + r.short, 0)
          const empty = shifts.length === 0
          return (
            <button type="button" key={d} class={`sch-month-cell${inMonth ? '' : ' sch-month-out'}${d === today ? ' sch-today' : ''}`} onClick={() => onPickDay(d)} aria-label={`Open ${d}`}>
              <b>{Number(d.slice(8))}</b>
              {!empty && <span class="staff-sub">{Math.round(hours * 10) / 10} h</span>}
              {open > 0 && <span class="staff-chip staff-chip-high">{open} open</span>}
              {open === 0 && short > 0 && !empty && <span class="staff-chip staff-chip-warn">{short} short</span>}
              {!empty && open === 0 && short === 0 && <span class="staff-chip staff-chip-ok">Covered</span>}
            </button>
          )
        })}
      </div>
    </section>
  )
}
