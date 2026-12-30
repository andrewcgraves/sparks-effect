import { SignInStorageError } from '../auth/signInAttempt'
import { ApiError } from './authoring/client'
import type { Schemas } from './spec'
import { retryAfterSentence } from './authoringFault'

export const SIGN_IN_FAILED_FAULT = "That sign-in didn't go through. Try again."

const NO_ACCOUNT_CODE = 'no_account'
const FAULTS_BY_CODE: Record<string, string> = {
  sign_in_failed: SIGN_IN_FAILED_FAULT,
  [NO_ACCOUNT_CODE]: 'There is no account for that address. Use the address you were invited with, or ask an admin for an invite.',
  identity_provider_unavailable: "The sign-in service isn't answering. Try again in a few minutes.",
}

export function signInFault(err: unknown): string {
  console.error('[sign-in]', err)
  if (err instanceof SignInStorageError) {
    return 'Your browser is blocking the storage that signing in needs. Allow this site to store data, then try again.'
  }
  if (err instanceof ApiError) {
    if (err.status === 429) return retryAfterSentence(err.retryAfterS)
    return FAULTS_BY_CODE[err.code ?? ''] ?? 'Something went wrong signing in. Try again.'
  }
  if (err instanceof TypeError) return "Couldn't reach the server. Try again."
  return 'Something went wrong signing in. Try again.'
}

// Someone with no account here is still signed in at WorkOS, so trying again
// brings back the same refusal. This is the link that ends that session.
export function refusedSessionLogoutUrl(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.code !== NO_ACCOUNT_CODE) return null
  return (err.detail as Partial<Pick<Schemas['LoginResponse'], 'logout_url'>> | null | undefined)?.logout_url ?? null
}
