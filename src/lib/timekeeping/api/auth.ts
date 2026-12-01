// Public API (v1) — client credentials, salted secret hashes and signed bearer tokens. Uses only WebCrypto, so it runs in
// a browser, in Node and on the platform's script engine if that offers `crypto.subtle`.

import { sha256Hex } from '../payroll.ts'
import { ALL_SCOPES } from './types.ts'
import type { Scope } from './types.ts'

const enc = new TextEncoder()

export function randomHex(bytes: number): string {
  const b = new Uint8Array(bytes)
  crypto.getRandomValues(b)
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}

/** Compares two strings in time that depends only on their length, so a guess cannot be sped up by how much matched. */
export function constantTimeEqual(a: string, b: string): boolean {
  const x = enc.encode(a)
  const y = enc.encode(b)
  let diff = x.length ^ y.length
  const n = Math.max(x.length, y.length)
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

// ---------------------------------------------------------------- secrets

/** "salt:hash": SHA-256 of the salt and the secret. Only this is stored. */
export async function hashSecret(secret: string, salt: string = randomHex(16)): Promise<string> {
  return `${salt}:${await sha256Hex(`${salt}:${secret}`)}`
}

export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  const i = stored.indexOf(':')
  if (i <= 0) return false
  const salt = stored.slice(0, i)
  return constantTimeEqual(await hashSecret(secret, salt), stored)
}

export interface NewCredentials {
  clientId: string
  /** Shown to the person once; only its hash is kept. */
  secret: string
  secretHash: string
}

export async function generateCredentials(): Promise<NewCredentials> {
  const secret = `tcs_${randomHex(24)}`
  return { clientId: `tc_${randomHex(8)}`, secret, secretHash: await hashSecret(secret) }
}

// ---------------------------------------------------------------- HMAC and tokens

export function base64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64url(text: string): Uint8Array | null {
  try {
    const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4))
    return Uint8Array.from(s, (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

export async function hmacHex(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(message))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export interface TokenPayload {
  /** The client id (not the row id). */
  cid: string
  /** The community the token is for. Handlers use THIS, never anything from the request. */
  com: string
  scopes: Scope[]
  /** Issued at and expires at, unix seconds. */
  iat: number
  exp: number
}

export const TOKEN_LIFETIME_SECONDS = 3600

export async function issueToken(args: { clientId: string; communityId: string; scopes: Scope[] }, signingKey: string, nowMs: number, lifetimeSeconds = TOKEN_LIFETIME_SECONDS): Promise<{ token: string; expiresIn: number }> {
  const iat = Math.floor(nowMs / 1000)
  const payload: TokenPayload = { cid: args.clientId, com: args.communityId, scopes: args.scopes, iat, exp: iat + lifetimeSeconds }
  const body = base64url(enc.encode(JSON.stringify(payload)))
  return { token: `${body}.${await hmacHex(signingKey, body)}`, expiresIn: lifetimeSeconds }
}

export type TokenCheck = { ok: true; payload: TokenPayload } | { ok: false; reason: 'malformed' | 'bad_signature' | 'expired' }

export async function verifyToken(token: string, signingKey: string, nowMs: number): Promise<TokenCheck> {
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: 'malformed' }
  if (!constantTimeEqual(await hmacHex(signingKey, parts[0]), parts[1])) return { ok: false, reason: 'bad_signature' }
  const raw = fromBase64url(parts[0])
  if (!raw) return { ok: false, reason: 'malformed' }
  let payload: TokenPayload
  try {
    payload = JSON.parse(new TextDecoder().decode(raw)) as TokenPayload
  } catch {
    return { ok: false, reason: 'malformed' }
  }
  if (typeof payload.cid !== 'string' || typeof payload.com !== 'string' || !Array.isArray(payload.scopes) || typeof payload.exp !== 'number') return { ok: false, reason: 'malformed' }
  if (Math.floor(nowMs / 1000) >= payload.exp) return { ok: false, reason: 'expired' }
  return { ok: true, payload: { ...payload, scopes: payload.scopes.filter((s): s is Scope => ALL_SCOPES.includes(s)) } }
}

/** Reads "Authorization: Basic base64(client_id:client_secret)" for the token endpoint. */
export function parseBasicAuth(header: string | undefined): { clientId: string; secret: string } | null {
  if (!header || !/^basic /i.test(header)) return null
  const raw = fromBase64url(header.slice(6).trim().replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''))
  if (!raw) return null
  const text = new TextDecoder().decode(raw)
  const i = text.indexOf(':')
  return i <= 0 ? null : { clientId: text.slice(0, i), secret: text.slice(i + 1) }
}
