// Past Entries: filling in a form to add or change an entry. Pure (no platform, no screen); tested in tests/entries.test.ts.
//
// Only field types that can be typed into a plain box are offered (text, notes, numbers, dates, times, checkboxes, dropdowns).
// Anything else (a link to another record, a file, a signature) is left out of the form and left alone on a change.

import { usDate } from './entryLogic.ts'

export type Control = 'text' | 'memo' | 'number' | 'money' | 'date' | 'datetime' | 'time' | 'checkbox' | 'select'

export interface Choice {
  id: string
  label: string
}

/** What kind of box a field gets from the platform's name for its type; null when it cannot be typed in. */
export function controlOf(typeName: string, hasChoices: boolean): Control | null {
  const t = typeName.toLowerCase()
  if (/checkbox(?!es)/.test(t) && !/multi/.test(t)) return 'checkbox'
  if (/singleselect/.test(t)) return hasChoices ? 'select' : null
  if (/memo/.test(t)) return 'memo'
  if (/datetime/.test(t)) return 'datetime'
  if (/timefield$/.test(t)) return 'time'
  if (/datefield$/.test(t)) return 'date'
  if (/numbermoney/.test(t)) return 'money'
  if (/number/.test(t)) return 'number'
  if (/plaintextfield$|phonenumber/.test(t)) return 'text'
  return null
}

/** What is in a box: text, or true/false for a checkbox. Dates are "2026-12-04", times "21:16", date-times "2026-12-04T21:16". */
export type Input = string | boolean
export type Inputs = Record<string, Input>

const pad = (n: number): string => String(n).padStart(2, '0')

/** "21:16" -> "9:16PM" */
export function platformTime(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm)
  if (!m) return ''
  const h = Number(m[1])
  if (h > 23 || Number(m[2]) > 59) return ''
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]}${h >= 12 ? 'PM' : 'AM'}`
}

/** "9:16PM" -> "21:16"; '' when it is not a time. */
export function timeFromText(s: string): string {
  const m = /(\d{1,2}):(\d{2})\s*([AP]M)?/i.exec(s)
  if (!m) return ''
  let h = Number(m[1])
  if (m[3]) h = (h % 12) + (m[3].toUpperCase() === 'PM' ? 12 : 0)
  return h > 23 || Number(m[2]) > 59 ? '' : `${pad(h)}:${m[2]}`
}

/** "2026-12-04T21:16" -> "12/04/2026 9:16PM" */
export function platformDateTime(local: string): string {
  const [d, t] = local.split('T')
  if (!d || !t) return ''
  const time = platformTime(t)
  return time ? `${usDate(d)} ${time}` : ''
}

/** "12/04/2026" -> "2026-12-04"; '' when it is not a date. */
export function isoFromUs(s: string): string {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s)
  return m ? `${m[3]}-${pad(Number(m[1]))}-${pad(Number(m[2]))}` : ''
}

/** What the box starts with when changing an entry, from the text the entry shows. */
export function inputFromText(control: Control, text: string, choices: Choice[]): Input {
  switch (control) {
    case 'checkbox':
      return text === 'Yes'
    case 'date':
      return isoFromUs(text)
    case 'time':
      return timeFromText(text)
    case 'datetime': {
      const d = isoFromUs(text)
      const t = timeFromText(text.replace(/^\s*\d{1,2}\/\d{1,2}\/\d{4}/, ''))
      return d ? `${d}T${t || '00:00'}` : ''
    }
    case 'select':
      return choices.find((c) => c.label.trim().toLowerCase() === text.trim().toLowerCase())?.id ?? ''
    case 'money':
    case 'number':
      return text.replace(/[$,\s]/g, '')
    default:
      return text
  }
}

/** The value the platform is sent for a box. An empty box sends '' so a value can be cleared. */
export function platformValue(control: Control, input: Input): unknown {
  switch (control) {
    case 'checkbox':
      return input === true
    case 'date':
      return typeof input === 'string' && input ? usDate(input) : ''
    case 'time':
      return typeof input === 'string' ? platformTime(input) : ''
    case 'datetime':
      return typeof input === 'string' ? platformDateTime(input) : ''
    case 'money': {
      const n = Number(String(input).replace(/[$,\s]/g, ''))
      return String(input).trim() === '' || !Number.isFinite(n) ? '' : `$${n.toFixed(2)}`
    }
    case 'number':
      return String(input).trim()
    default:
      return typeof input === 'string' ? input.trim() : ''
  }
}

export interface FormBox {
  id: string
  name: string
  control: Control
  required: boolean
  choices: Choice[]
}

/** Problems with what was typed, by field id: required boxes left empty, numbers that are not numbers, dates that are not real. */
export function validateInputs(boxes: FormBox[], inputs: Inputs): Record<string, string> {
  const problems: Record<string, string> = {}
  for (const b of boxes) {
    const v = inputs[b.id]
    if (b.required && b.control !== 'checkbox' && (v === undefined || v === '')) {
      problems[b.id] = `${b.name} is required.`
      continue
    }
    if (typeof v !== 'string' || v === '') continue
    if ((b.control === 'number' || b.control === 'money') && !Number.isFinite(Number(v.replace(/[$,\s]/g, '')))) problems[b.id] = `${b.name} must be a number.`
    if ((b.control === 'date' || b.control === 'datetime') && !/^\d{4}-\d{2}-\d{2}/.test(v)) problems[b.id] = `${b.name} is not a real date.`
  }
  return problems
}

/** Everything typed, as the platform's values by field id. For a change, only the boxes that differ from `before` are sent. */
export function valuesToSend(boxes: FormBox[], inputs: Inputs, before?: Inputs): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const b of boxes) {
    const v = inputs[b.id]
    if (v === undefined) continue
    if (before && before[b.id] === v) continue
    if (!before && (v === '' || v === false) && b.control !== 'checkbox') continue
    out[b.id] = platformValue(b.control, v)
  }
  return out
}
