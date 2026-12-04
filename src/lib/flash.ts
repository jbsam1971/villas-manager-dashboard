// A one-time message carried to the next page ("Room saved"), shown there once and then forgotten.

let pending: string | null = null

export function setFlash(message: string): void {
  pending = message
}

/** Returns the waiting message, if any, and clears it. */
export function takeFlash(): string | null {
  const m = pending
  pending = null
  return m
}
