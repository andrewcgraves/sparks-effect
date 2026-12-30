import type { LocationQuery } from 'vue-router'

export const SIGN_IN_ATTEMPT_KEY = 'sparks-effect.sign-in'
export const SIGN_IN_CALLBACK_PATH = '/auth/callback'

export interface SignInAttempt {
  state: string
  codeVerifier: string
  returnTo: string
}

export type SignInCallback =
  | { kind: 'complete'; code: string; codeVerifier: string; returnTo: string }
  | { kind: 'failed' }
  | { kind: 'restart' }

export class SignInStorageError extends Error {
  constructor() {
    super('the sign-in attempt could not be stored')
    this.name = 'SignInStorageError'
  }
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function randomValue(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)))
}

export function newSignInAttempt(returnTo: string): SignInAttempt {
  return { state: randomValue(), codeVerifier: randomValue(), returnTo }
}

export async function codeChallenge(attempt: SignInAttempt): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(attempt.codeVerifier))
  return base64Url(new Uint8Array(digest))
}

export function storeSignInAttempt(attempt: SignInAttempt): void {
  const record = JSON.stringify(attempt)
  let kept: string | null = null
  try {
    window.sessionStorage.setItem(SIGN_IN_ATTEMPT_KEY, record)
    kept = window.sessionStorage.getItem(SIGN_IN_ATTEMPT_KEY)
  } catch {
    // Reported below, with a store that took the write and dropped it.
  }
  // Someone sent to sign in without this comes back as a stranger, and a
  // stranger is sent to sign in: with a live WorkOS session, forever.
  if (kept !== record) throw new SignInStorageError()
}

// Removes the attempt as it reads it, so no code is ever tried against it twice.
export function takeSignInAttempt(): SignInAttempt | null {
  try {
    const record = window.sessionStorage.getItem(SIGN_IN_ATTEMPT_KEY)
    window.sessionStorage.removeItem(SIGN_IN_ATTEMPT_KEY)
    const { state, codeVerifier, returnTo } = JSON.parse(record ?? '{}') as Partial<SignInAttempt>
    if (!state || !codeVerifier || !returnTo) return null
    return { state, codeVerifier, returnTo }
  } catch {
    return null
  }
}

export function readSignInCallback(query: LocationQuery, attempt: SignInAttempt | null): SignInCallback {
  if (query.error !== undefined) return { kind: 'failed' }
  // WorkOS sends people here on its own account after an accepted invite, a
  // password reset or an impersonation, with a code this browser never asked
  // for. Spending one would let anyone sign a visitor in to an account of the
  // sender's choosing, so it is dropped and a sign-in begun from here instead,
  // which passes straight through on the WorkOS session they already have.
  if (!attempt) return { kind: 'restart' }
  if (typeof query.code !== 'string' || !query.code || query.state !== attempt.state) return { kind: 'failed' }
  return { kind: 'complete', code: query.code, codeVerifier: attempt.codeVerifier, returnTo: attempt.returnTo }
}
