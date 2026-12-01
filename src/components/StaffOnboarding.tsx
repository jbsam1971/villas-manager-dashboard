import { useEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { checklistToStart, completionPatch, documentState, missingDocuments, summarizeDocuments, summarizeOnboarding, taskState, TASK_STATUS_LABEL } from '../lib/onboarding.ts'
import type { DocumentState, EmployeeDocument, OnboardingTask, TaskState, TaskStatus } from '../lib/onboarding.ts'
import { addDocument, createOnboardingTasks, DOCUMENT_TYPES, fetchDocuments, fetchOnboarding, markDocumentSigned, removeRow, saveMobilePhone, saveTaskStatus, TASK_NAMES, VISIBILITY } from '../lib/staffOnboardingData.ts'
import type { Employee } from '../lib/staff.ts'

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const isoOfDate = (d: Date | null): string | null => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null)

const shortDate = (iso: string | null): string => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—')

function Panel({ title, aside, children }: { title: string; aside?: ComponentChildren; children: ComponentChildren }) {
  return (
    <section class="staff-panel">
      <div class="staff-panel-head">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** A save that failed: say so in plain words; a missing permission is the usual reason. */
function problemText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return /permission|not allowed|access|forbidden/i.test(m) ? `${m} Saving onboarding and documents needs the Human Resources permission.` : m
}

const TASK_CHIP: Record<TaskState, { cls: string; label: string }> = {
  done: { cls: 'staff-chip-ok', label: 'Done' },
  waived: { cls: 'staff-chip', label: 'Waived' },
  overdue: { cls: 'staff-chip-high', label: 'Overdue' },
  due_soon: { cls: 'staff-chip-warn', label: 'Due soon' },
  upcoming: { cls: 'staff-chip-info', label: 'Upcoming' },
}

// ---------------------------------------------------------------- onboarding

export function OnboardingTab({ employee, onChanged }: { employee: Employee; onChanged?: () => void }) {
  const [tasks, setTasks] = useState<OnboardingTask[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [newTask, setNewTask] = useState(TASK_NAMES[0])
  const [newDue, setNewDue] = useState(localToday())
  const today = localToday()

  useEffect(() => {
    let cancelled = false
    fetchOnboarding(employee.recordId)
      .then((t) => !cancelled && (setTasks(t), setLoadError(null)))
      .catch((e: unknown) => !cancelled && setLoadError(problemText(e)))
    return () => {
      cancelled = true
    }
  }, [employee.recordId, reload])

  const act = async (work: () => Promise<string>) => {
    setBusy(true)
    setProblem(null)
    setNotice(null)
    try {
      setNotice(await work())
    } catch (e) {
      setProblem(problemText(e))
    } finally {
      setReload((n) => n + 1)
      onChanged?.()
      setBusy(false)
    }
  }

  if (loadError) return <Panel title="Onboarding"><p class="staff-muted">The checklist could not be loaded ({loadError}).</p></Panel>
  if (!tasks) return <p class="staff-muted">Loading onboarding…</p>

  const summary = summarizeOnboarding(tasks, today)
  const toStart = checklistToStart(tasks, isoOfDate(employee.hireDate), employee.position, today)
  const setStatus = (t: OnboardingTask, status: TaskStatus) => act(async () => {
    await saveTaskStatus(t, completionPatch(status, today, 'Human Resources'))
    return `${t.task}: ${TASK_STATUS_LABEL[status].toLowerCase()}.`
  })

  return (
    <Panel title="Onboarding checklist" aside={<span class="staff-count">{summary.total === 0 ? 'Not started' : `${summary.finished} of ${summary.total} finished${summary.overdue ? ` · ${summary.overdue} overdue` : ''}`}</span>}>
      {summary.total > 0 && (
        <div class="onb-bar" role="progressbar" aria-valuenow={summary.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Onboarding progress">
          <div class={`onb-bar-fill${summary.complete ? ' onb-bar-done' : ''}`} style={`width: ${summary.percent}%`} />
        </div>
      )}
      {notice && <p class="staff-attn staff-attn-info">{notice}</p>}
      {problem && <p class="staff-error">{problem}</p>}

      {tasks.length === 0 ? (
        <p class="staff-muted">No checklist yet for {employee.preferredName ?? employee.firstName ?? employee.fullName}. The standard checklist has offer letter, background check, I-9, W-4, handbook, orientation and competency check-off, each with a due date counted from the hire date{employee.hireDate ? '' : ' (today, since no hire date is on file)'}.</p>
      ) : (
        <div class="staff-table" role="table" aria-label="Onboarding tasks">
          <div class="staff-row staff-row-head staff-cols-onb" role="row">
            <span>Task</span>
            <span>Due</span>
            <span>Status</span>
            <span>Finished</span>
            <span>Actions</span>
          </div>
          {tasks.map((t) => {
            const st = taskState(t, today)
            return (
              <div key={t.id} class="staff-row staff-cols-onb" role="row">
                <span>
                  <b>{t.task}</b>
                  {t.notes ? <span class="staff-sub"> · {t.notes}</span> : null}
                </span>
                <span>{shortDate(t.due)}</span>
                <span>
                  <span class={`staff-chip ${TASK_CHIP[st].cls}`}>{st === 'done' || st === 'waived' ? TASK_CHIP[st].label : t.status === 'in_progress' ? `In progress${st === 'overdue' ? ' · overdue' : ''}` : TASK_CHIP[st].label}</span>
                </span>
                <span class="staff-sub">{t.completedOn ? `${shortDate(t.completedOn)}${t.completedBy ? ` · ${t.completedBy}` : ''}` : '—'}</span>
                <span class="onb-actions">
                  {t.status !== 'done' && (
                    <button type="button" class="staff-button" disabled={busy} onClick={() => setStatus(t, 'done')}>
                      Mark done
                    </button>
                  )}
                  {t.status === 'not_started' && (
                    <button type="button" class="staff-button" disabled={busy} onClick={() => setStatus(t, 'in_progress')}>
                      Started
                    </button>
                  )}
                  {t.status !== 'waived' && t.status !== 'done' && (
                    <button type="button" class="staff-button" disabled={busy} onClick={() => setStatus(t, 'waived')}>
                      Waive
                    </button>
                  )}
                  {(t.status === 'done' || t.status === 'waived') && (
                    <button type="button" class="staff-button" disabled={busy} onClick={() => setStatus(t, 'not_started')}>
                      Reopen
                    </button>
                  )}
                </span>
              </div>
            )
          })}
        </div>
      )}

      <div class="onb-form">
        {toStart.length > 0 && (
          <button
            type="button"
            class="staff-button staff-button-primary"
            disabled={busy}
            onClick={() => act(async () => `Added ${await createOnboardingTasks(employee.staffRecordId, toStart)} task${toStart.length === 1 ? '' : 's'} to the checklist.`)}
          >
            {tasks.length === 0 ? `Start the standard checklist (${toStart.length} tasks)` : `Add the ${toStart.length} missing standard task${toStart.length === 1 ? '' : 's'}`}
          </button>
        )}
        <label class="staff-sub" for="onb-new-task">
          Add one task
        </label>
        <select id="onb-new-task" value={newTask} onChange={(e) => setNewTask((e.target as HTMLSelectElement).value)}>
          {TASK_NAMES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <input type="date" aria-label="Due date" value={newDue} onInput={(e) => setNewDue((e.target as HTMLInputElement).value)} />
        <button type="button" class="staff-button" disabled={busy || !newDue} onClick={() => act(async () => {
            await createOnboardingTasks(employee.staffRecordId, [{ task: newTask, due: newDue }])
            return `${newTask} added.`
          })}>
          Add task
        </button>
      </div>
    </Panel>
  )
}

// ---------------------------------------------------------------- documents

const DOC_CHIP: Record<DocumentState, { cls: string; label: string }> = {
  expired: { cls: 'staff-chip-high', label: 'Expired' },
  expiring: { cls: 'staff-chip-warn', label: 'Expires soon' },
  unsigned: { cls: 'staff-chip-warn', label: 'Needs signature' },
  ok: { cls: 'staff-chip-ok', label: 'On file' },
}

export function DocumentsTab({ employee, onChanged }: { employee: Employee; onChanged?: () => void }) {
  const [docs, setDocs] = useState<EmployeeDocument[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [removing, setRemoving] = useState<string | null>(null)
  const [type, setType] = useState('Offer letter')
  const [title, setTitle] = useState('')
  const [expires, setExpires] = useState('')
  const [visible, setVisible] = useState('HR only')
  const [signed, setSigned] = useState(false)
  const today = localToday()

  useEffect(() => {
    let cancelled = false
    fetchDocuments(employee.recordId)
      .then((d) => !cancelled && (setDocs(d), setLoadError(null)))
      .catch((e: unknown) => !cancelled && setLoadError(problemText(e)))
    return () => {
      cancelled = true
    }
  }, [employee.recordId, reload])

  const act = async (work: () => Promise<string>) => {
    setBusy(true)
    setProblem(null)
    setNotice(null)
    try {
      setNotice(await work())
    } catch (e) {
      setProblem(problemText(e))
    } finally {
      setReload((n) => n + 1)
      onChanged?.()
      setBusy(false)
    }
  }

  if (loadError) return <Panel title="Documents"><p class="staff-muted">Documents could not be loaded ({loadError}).</p></Panel>
  if (!docs) return <p class="staff-muted">Loading documents…</p>

  const summary = summarizeDocuments(docs, today)
  const missing = missingDocuments(docs)

  return (
    <Panel title="Documents" aside={<span class="staff-count">{docs.length} on file{summary.expired ? ` · ${summary.expired} expired` : ''}</span>}>
      {notice && <p class="staff-attn staff-attn-info">{notice}</p>}
      {problem && <p class="staff-error">{problem}</p>}
      {missing.length > 0 && (
        <p class="staff-attn staff-attn-warn">
          <b>Still missing</b>
          <span>{missing.join(', ')}.</span>
        </p>
      )}

      {docs.length === 0 ? (
        <p class="staff-muted">No documents recorded yet.</p>
      ) : (
        <div class="staff-table" role="table" aria-label="Employee documents">
          <div class="staff-row staff-row-head staff-cols-doc" role="row">
            <span>Document</span>
            <span>Expires</span>
            <span>Who can see it</span>
            <span>Status</span>
            <span>Actions</span>
          </div>
          {docs.map((d) => {
            const st = documentState(d, today)
            return (
              <div key={d.id} class="staff-row staff-cols-doc" role="row">
                <span>
                  <b>{d.title || d.type}</b>
                  <span class="staff-sub"> · {d.type}</span>
                  <span class="staff-sub" style="display: block">
                    {d.file ? `File: ${d.file}` : 'No file attached'}
                    {d.signed ? ` · signed ${shortDate(d.signedOn)}` : ''}
                  </span>
                </span>
                <span>{shortDate(d.expiresOn)}</span>
                <span>{d.visibleTo ?? '—'}</span>
                <span>
                  <span class={`staff-chip ${DOC_CHIP[st].cls}`}>{DOC_CHIP[st].label}</span>
                </span>
                <span class="onb-actions">
                  {d.signed !== true && (
                    <button type="button" class="staff-button" disabled={busy} onClick={() => act(async () => (await markDocumentSigned(d, today), `${d.title || d.type} marked signed.`))}>
                      Mark signed
                    </button>
                  )}
                  {removing === d.id ? (
                    <>
                      <button type="button" class="staff-button staff-button-primary" disabled={busy} onClick={() => act(async () => (setRemoving(null), await removeRow(d), `${d.title || d.type} removed.`))}>
                        Yes, remove
                      </button>
                      <button type="button" class="staff-button" onClick={() => setRemoving(null)}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <button type="button" class="staff-button" disabled={busy} onClick={() => setRemoving(d.id)}>
                      Remove
                    </button>
                  )}
                </span>
              </div>
            )
          })}
        </div>
      )}

      <div class="onb-form">
        <b>Add a document record</b>
        <select aria-label="Document type" value={type} onChange={(e) => setType((e.target as HTMLSelectElement).value)}>
          {Object.keys(DOCUMENT_TYPES).map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <input type="text" placeholder="Title (for example, CPR card)" aria-label="Title" value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
        <label class="staff-sub">
          Expires <input type="date" value={expires} onInput={(e) => setExpires((e.target as HTMLInputElement).value)} />
        </label>
        <select aria-label="Who can see it" value={visible} onChange={(e) => setVisible((e.target as HTMLSelectElement).value)}>
          {Object.keys(VISIBILITY).map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
        <label class="staff-sub">
          <input type="checkbox" checked={signed} onChange={(e) => setSigned((e.target as HTMLInputElement).checked)} /> Already signed
        </label>
        <button
          type="button"
          class="staff-button staff-button-primary"
          disabled={busy}
          onClick={() =>
            act(async () => {
              await addDocument(employee.staffRecordId, { type, title: title.trim() || type, expiresOn: expires || null, visibleTo: visible, signed, notes: null }, today)
              setTitle('')
              setExpires('')
              setSigned(false)
              return `${title.trim() || type} added.`
            })
          }
        >
          Add document
        </button>
      </div>
      <p class="staff-note">This records the paper, who may see it, when it expires and whether it is signed. Attaching the scanned file itself is done on the staff record inside BlueStep (the File field); uploading a file from this screen is not available yet.</p>
    </Panel>
  )
}

// ---------------------------------------------------------------- mobile phone

/** The mobile number used for texts, with a small edit box. Saving needs the Human Resources permission. */
export function PhoneEditor({ employee, onSaved }: { employee: Employee; onSaved: () => void }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(employee.mobilePhone ?? '')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const save = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await saveMobilePhone(employee.employmentEntry, value)
      setEditing(false)
      onSaved()
    } catch (e) {
      setProblem(problemText(e))
    } finally {
      setBusy(false)
    }
  }

  if (!editing) {
    return (
      <span class="onb-phone">
        {employee.mobilePhone ?? '—'}
        <button type="button" class="staff-button" onClick={() => setEditing(true)}>
          {employee.mobilePhone ? 'Change' : 'Add number'}
        </button>
      </span>
    )
  }
  return (
    <span class="onb-phone">
      <input type="tel" aria-label="Mobile phone" placeholder="(406) 555-0100" value={value} onInput={(e) => setValue((e.target as HTMLInputElement).value)} />
      <button type="button" class="staff-button staff-button-primary" disabled={busy} onClick={() => void save()}>
        Save
      </button>
      <button type="button" class="staff-button" disabled={busy} onClick={() => (setEditing(false), setValue(employee.mobilePhone ?? ''))}>
        Cancel
      </button>
      {problem && <span class="staff-error">{problem}</span>}
    </span>
  )
}
