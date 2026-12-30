import { SIGN_IN_CALLBACK_PATH } from './signInAttempt'

export const SIGNED_IN_HOME = '/authoring'

// Where to go once signed in, if it is a path on this site. Anything else — an
// absolute or protocol-relative URL, or a path a browser would read as one
// (`/\\host`) — is dropped, so a crafted sign-in link cannot send the user
// off-site once they have authenticated.
export function safeRedirect(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/')) return SIGNED_IN_HOME
  if (value.startsWith('//') || value.startsWith('/\\')) return SIGNED_IN_HOME
  try {
    const resolved = new URL(value, window.location.origin)
    // The callback page is already open when this is read, so going "back" to
    // it would leave the visitor on its loading line.
    const usable = resolved.origin === window.location.origin && resolved.pathname !== SIGN_IN_CALLBACK_PATH
    return usable ? value : SIGNED_IN_HOME
  } catch {
    return SIGNED_IN_HOME
  }
}
