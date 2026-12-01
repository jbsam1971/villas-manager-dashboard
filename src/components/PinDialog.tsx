import { useEffect, useRef, useState } from 'preact/hooks'
import { nowMinutes } from '../lib/timekeeping/data.ts'
import { ATTESTATION, DEMO_PIN, signatureService } from '../lib/timekeeping/signatures.ts'
import type { SignatureRecord, Signer } from '../lib/timekeeping/signatures.ts'
import './PinDialog.css'

interface Props {
  title: string
  /** What is being signed, in a line or two ("Keisha Williams · 22.79 h · $910.74"). */
  summary: string[]
  signer: Signer
  confirmLabel: string
  /** Runs after the PIN is accepted. Throwing shows the message and keeps the dialog open. */
  onSigned: (record: SignatureRecord) => Promise<void>
  onCancel: () => void
}

/** The PIN step shared by every approval: who is signing, what they are agreeing to, and a PIN box with tries left. */
export function PinDialog({ title, summary, signer, confirmLabel, onSigned, onCancel }: Props) {
  const [pin, setPin] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    input.current?.focus()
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
      const result = await signatureService.verify(signer, pin, nowMinutes())
      if (!result.ok) {
        setMessage(result.message)
        setPin('')
        setBusy(false)
        input.current?.focus()
        return
      }
      await onSigned(result.record)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <div class="pin-backdrop" role="presentation">
      <div class="pin-dialog" role="dialog" aria-modal="true" aria-labelledby="pin-title">
        <h2 id="pin-title">{title}</h2>
        {summary.map((s) => (
          <p key={s} class="pin-summary">
            {s}
          </p>
        ))}
        <p class="pin-who">
          Signing as <b>{signer.name}</b> ({signer.role})
        </p>
        <p class="pin-attest">{ATTESTATION[signer.role]}</p>
        <label class="pin-field">
          Your PIN
          <input
            ref={input}
            type="password"
            inputMode="numeric"
            autocomplete="off"
            maxLength={6}
            value={pin}
            onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && pin.length >= 4 && !busy) void submit()
            }}
          />
        </label>
        {message && (
          <p class="pin-error" role="alert">
            {message}
          </p>
        )}
        {signatureService.isDemo && (
          <p class="pin-demo">
            Demo only: the test PIN is <b>{DEMO_PIN}</b>. A real PIN check replaces this when BlueStep adds it.
          </p>
        )}
        <div class="pin-actions">
          <button type="button" class="staff-button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" class="staff-button staff-button-primary" onClick={() => void submit()} disabled={busy || pin.length < 4}>
            {busy ? 'Signing…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
