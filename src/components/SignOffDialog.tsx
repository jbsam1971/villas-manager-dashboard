import { useEffect, useRef, useState } from 'preact/hooks'
import { nowMinutes } from '../lib/timekeeping/data.ts'
import { ATTESTATION, signOffService } from '../lib/timekeeping/signatures.ts'
import type { SignatureRecord, Signer } from '../lib/timekeeping/signatures.ts'
import './SignOffDialog.css'

interface Props {
  title: string
  /** What is being signed, in a line or two ("Keisha Williams · 22.79 h · $910.74"). */
  summary: string[]
  signer: Signer
  confirmLabel: string
  /** Runs once the sign-off is recorded. Throwing shows the message and keeps the dialog open. */
  onSigned: (record: SignatureRecord) => Promise<void>
  onCancel: () => void
}

/** The confirmation shared by every approval: who is signing and what they are agreeing to, then one button. */
export function SignOffDialog({ title, summary, signer, confirmLabel, onSigned, onCancel }: Props) {
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const confirm = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    confirm.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy])

  const submit = async () => {
    setBusy(true)
    setMessage(null)
    try {
      await onSigned(await signOffService.signOff(signer, nowMinutes()))
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <div class="so-backdrop" role="presentation">
      <div class="so-dialog" role="dialog" aria-modal="true" aria-labelledby="so-title">
        <h2 id="so-title">{title}</h2>
        {summary.map((s) => (
          <p key={s} class="so-summary">
            {s}
          </p>
        ))}
        <p class="so-who">
          Signing as <b>{signer.name}</b> ({signer.role})
        </p>
        <p class="so-attest">{ATTESTATION[signer.role]}</p>
        {message && (
          <p class="so-error" role="alert">
            {message}
          </p>
        )}
        <div class="so-actions">
          <button type="button" class="staff-button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button ref={confirm} type="button" class="staff-button staff-button-primary" onClick={() => void submit()} disabled={busy}>
            {busy ? 'Signing…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
