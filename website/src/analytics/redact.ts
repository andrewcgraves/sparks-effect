// A set-password link carries a one-time token that signs its holder in, and the
// way back from WorkOS carries a code and state that do the same, so none may
// reach an analytics store. The site no longer opens those links, but they are
// still in inboxes and the API may still honour one. Both the router's page
// views and Vercel's own <Analytics /> pass through here. Anything under
// /welcome/ is caught, so a mangled link that falls through to the not-found
// page is redacted too.
const SET_PASSWORD_PATH = /^\/welcome\/./

export const SIGN_IN_PARAMS = ['token', 'code', 'state', 'code_verifier']

export function redactPath(path: string): string {
  return SET_PASSWORD_PATH.test(path) ? '/welcome' : path
}

export function redactUrl(url: string): string {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return url
  }
  parsed.pathname = redactPath(parsed.pathname)
  for (const param of SIGN_IN_PARAMS) parsed.searchParams.delete(param)
  return parsed.toString()
}

// An embed learns who frames it from the referrer, which can be a full URL
// with anything in its path and query; only the host is kept.
export function referrerHost(referrer: string): string | null {
  if (!referrer) return null
  try {
    return new URL(redactUrl(referrer)).hostname || null
  } catch {
    return null
  }
}
