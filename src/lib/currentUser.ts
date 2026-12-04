// Who is signed in, so a change can say who made it.

import { gql } from './gql.ts'

let cached: Promise<string | null> | null = null

/** The signed-in person's name, or null when it cannot be read (a failed read is tried again next time). */
export function currentUserName(): Promise<string | null> {
  cached ??= gql<{ user: { displayName: string } | null }>('{ user { displayName } }')
    .then((r) => r.user?.displayName?.trim() || null)
    .catch(() => {
      cached = null
      return null
    })
  return cached
}
