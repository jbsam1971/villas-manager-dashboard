import { useEffect, useMemo, useState } from 'preact/hooks'
import { Link } from 'preact-router'
import { fetchScheduleData } from '../lib/scheduleData.ts'
import type { ScheduleData } from '../lib/scheduleData.ts'
import { fetchAllMessages, simulatedPhones } from '../lib/scheduleWrite.ts'
import type { MessageEntry } from '../lib/scheduling/offers.ts'
import { FakeProvider, clockLabel } from '../lib/scheduling/sms.ts'
import { GqlError } from '../lib/gql.ts'
import { SignInPrompt } from '../components/SignInPrompt.tsx'
import './staff.css'
import './schedule.css'

/**
 * Texting setup and report. Numbers, quiet hours and the escalation timer are read from the Setup forms
 * (edit them there). The test message is a simulation until BlueStep connects the texting account.
 */
export function StaffTexting() {
  const [data, setData] = useState<ScheduleData | null>(null)
  const [messages, setMessages] = useState<MessageEntry[]>([])
  const [error, setError] = useState<{ message: string; code?: string } | null>(null)
  const [person, setPerson] = useState('')
  const [testResult, setTestResult] = useState<string | null>(null)
  const provider = useMemo(() => new FakeProvider(), [])

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchScheduleData(), fetchAllMessages()])
      .then(([d, m]) => {
        if (cancelled) return
        setData(d)
        setMessages(m)
        setPerson((p) => p || d.employees[0]?.id || '')
      })
      .catch((err: unknown) => {
        if (!cancelled) setError({ message: err instanceof Error ? err.message : String(err), code: err instanceof GqlError ? err.code : undefined })
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (error) {
    return (
      <div class="staff-page">
        <h1>Texting</h1>
        {error.code === 'UNAUTHENTICATED' ? <SignInPrompt /> : <p class="staff-error">Could not load texting setup: {error.message}</p>}
      </div>
    )
  }
  if (!data) {
    return (
      <div class="staff-page">
        <h1>Texting</h1>
        <p class="staff-muted">Loading…</p>
      </div>
    )
  }

  const t = data.texting
  const phones = simulatedPhones(data.employees.map((e) => e.id))
  const optedIn = data.employees.filter((e) => e.smsOptIn).length
  const out = messages.filter((m) => m.direction === 'out')
  const inbound = messages.filter((m) => m.direction === 'in')
  const failed = out.filter((m) => m.status === 'failed')
  const recent = [...messages].reverse().slice(0, 25)

  const sendTest = async () => {
    const who = data.employees.find((e) => e.id === person)
    if (!who) return
    const r = await provider.send({ to: phones[who.id], text: `${data.communityName}: this is a test message from Staffing.`, template: 'help', employeeId: who.id, shiftId: null })
    setTestResult(`Simulated: "${data.communityName}: this is a test message from Staffing." to ${who.name} (${phones[who.id]}). ${r.ok ? 'It would have been sent.' : 'It would have failed.'} No real text was sent, and nothing was saved.`)
  }

  return (
    <div class="staff-page">
      <div class="staff-panel-head">
        <div>
          <h1>Texting</h1>
          <span class="staff-muted">{data.communityName} · open-shift texts</span>
        </div>
        <Link href="/schedule" class="staff-button">
          Back to schedule
        </Link>
      </div>

      <p class="staff-attn staff-attn-info">
        <b>Real texting is not connected yet.</b>
        <span>BlueStep sets up the texting account, number and approval. Until then, offers and replies are simulated and saved here so the whole flow can be tried.</span>
      </p>

      <div class="staff-grid">
        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Texting number</h2>
          </div>
          <dl class="staff-kv">
            <dt>Mode</dt>
            <dd>{t.numberMode}</dd>
          </dl>
          {t.numbers.length === 0 ? (
            <p class="staff-muted">No number set up yet.</p>
          ) : (
            <table class="staff-table">
              <thead>
                <tr>
                  <th>Label</th>
                  <th>Number</th>
                  <th>Community</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {t.numbers.map((n, i) => (
                  <tr key={i}>
                    <td>{n.label}</td>
                    <td>{n.phone}</td>
                    <td>{n.community ?? 'Shared'}</td>
                    <td>
                      <span class={`staff-chip staff-chip-${/approved|active/i.test(n.status) && !/pending/i.test(n.status) ? 'ok' : 'warn'}`}>{n.status || 'Unknown'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p class="staff-note">Change numbers on the Setup: Text Numbers form. A number cannot send until it is approved.</p>
        </section>

        <section class="staff-panel">
          <div class="staff-panel-head">
            <h2>Rules</h2>
          </div>
          <dl class="staff-kv">
            <dt>Quiet hours</dt>
            <dd>
              No texts from {clockLabel(t.quietStartMin)} to {clockLabel(t.quietEndMin)}, unless the shift is urgent
            </dd>
            <dt>Wait for answers</dt>
            <dd>{t.escalationMinutes} minutes, then ask the next group</dd>
            <dt>Urgent shifts</dt>
            <dd>Starting within {t.urgentHours} hours: ask everyone eligible at once</dd>
            <dt>Opt-in</dt>
            <dd>
              {optedIn} of {data.employees.length} staff have agreed to texts. Everyone else gets the app offer.
            </dd>
            <dt>Replies</dt>
            <dd>YES takes the shift, NO passes, STOP opts out, START opts back in, HELP explains.</dd>
          </dl>
          <p class="staff-note">Change these on the Setup: Staffing Settings form.</p>
        </section>
      </div>

      <section class="staff-panel">
        <div class="staff-panel-head">
          <h2>Send a test message</h2>
        </div>
        <div class="sch-actions">
          <select aria-label="Send the test to" value={person} onChange={(e) => setPerson((e.target as HTMLSelectElement).value)} style="min-height: 44px">
            {data.employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
          <button type="button" class="staff-button staff-button-primary" onClick={sendTest}>
            Send test
          </button>
        </div>
        {testResult && <p class="staff-attn staff-attn-info">{testResult}</p>}
      </section>

      <section class="staff-panel">
        <div class="staff-panel-head">
          <h2>Delivery report</h2>
          <span class="staff-count">{messages.length} messages</span>
        </div>
        <div class="sch-cards">
          <div class="sch-card">
            <span class="staff-sub">Sent</span>
            <span class="sch-card-value">{out.length - failed.length}</span>
          </div>
          <div class="sch-card">
            <span class="staff-sub">Failed</span>
            <span class="sch-card-value">{failed.length}</span>
          </div>
          <div class="sch-card">
            <span class="staff-sub">Replies received</span>
            <span class="sch-card-value">{inbound.length}</span>
          </div>
          <div class="sch-card">
            <span class="staff-sub">STOP replies</span>
            <span class="sch-card-value">{inbound.filter((m) => /^\s*stop/i.test(m.text)).length}</span>
          </div>
        </div>
        {recent.length === 0 ? (
          <p class="staff-muted">No messages yet. Send an offer from the schedule to see it here.</p>
        ) : (
          <div class="sch-table-wrap">
            <table class="staff-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Person</th>
                  <th>Direction</th>
                  <th>Message</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((m, i) => (
                  <tr key={i}>
                    <td>{m.at.startsWith('1970') ? '' : new Date(m.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</td>
                    <td>{m.employeeName}</td>
                    <td>{m.direction === 'out' ? 'Sent' : 'Received'}</td>
                    <td>{m.text}</td>
                    <td>
                      <span class={`staff-chip staff-chip-${m.status === 'failed' ? 'high' : 'ok'}`}>{m.status === 'received' ? 'Received' : m.status === 'failed' ? 'Failed' : 'Sent'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
