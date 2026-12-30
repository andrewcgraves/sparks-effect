// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { completeSignIn, logout, revokeAllSessions, startSignIn, updateMe } from './auth'

const LOGOUT_URL = 'https://workos.example/logout?session_id=s1'

function respond(body: unknown): void {
  vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200, json: async () => body } as Response)
}

function sent(): { path: string; init: RequestInit; body: unknown } {
  const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit]
  return { path: new URL(url).pathname, init, body: init.body ? JSON.parse(init.body as string) : undefined }
}

describe('auth API', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('starts a sign-in and answers where to send the browser', async () => {
    respond({ url: 'https://workos.example/authorize' })
    const request = { redirect_uri: 'https://site/auth/callback', state: 's', code_challenge: 'c' }

    expect(await startSignIn(request)).toBe('https://workos.example/authorize')

    expect(sent()).toMatchObject({ path: '/api/auth/sign-in', init: { method: 'POST' }, body: request })
  })

  it('completes a sign-in with the code and its verifier, answering the session', async () => {
    const session = { token: 'tok-1', expires_at: '2026-07-21T00:00:00Z', user: { id: 'u1', email: 'a@example.com' } }
    respond(session)

    expect(await completeSignIn({ code: 'c', code_verifier: 'v' })).toEqual(session)

    expect(sent()).toMatchObject({
      path: '/api/auth/sign-in/complete',
      init: { method: 'POST' },
      body: { code: 'c', code_verifier: 'v' },
    })
  })

  it('logs out on the token it is given and answers the logout URL', async () => {
    respond({ logout_url: LOGOUT_URL })

    expect(await logout('tok-1')).toBe(LOGOUT_URL)

    expect(sent()).toMatchObject({ path: '/api/auth/logout', init: { method: 'POST' } })
    expect(new Headers(sent().init.headers).get('Authorization')).toBe('Bearer tok-1')
  })

  it('revokes every session and answers the logout URL, null when WorkOS has no part in it', async () => {
    respond({ logout_url: null })

    expect(await revokeAllSessions()).toBeNull()

    expect(sent()).toMatchObject({ path: '/api/auth/sessions/revoke-all', init: { method: 'POST' } })
  })

  it('PATCHes only the name to /api/auth/me and returns the updated user', async () => {
    const user = { id: 'u1', email: 'a@example.com', name: 'Ada' }
    respond(user)

    expect(await updateMe('Ada')).toEqual(user)

    expect(sent()).toMatchObject({ path: '/api/auth/me', init: { method: 'PATCH' }, body: { name: 'Ada' } })
  })
})
