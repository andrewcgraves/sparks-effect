import { createHash } from 'node:crypto'
import { beforeEach, afterEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAuthStore, AUTH_STORAGE_KEY } from './auth'
import { SIGN_IN_ATTEMPT_KEY, SignInStorageError } from '../auth/signInAttempt'
import {
  ApiError,
  setAuthTokenProvider,
} from '../api/authoring'

const LOGOUT_URL = 'https://workos.example/logout?session_id=s1'

function ok(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

const NO_CONTENT = { ok: true, status: 204 } as Response

function failed(status: number): Response {
  return { ok: false, status, json: async () => ({ error: 'refused' }) } as Response
}

describe('useAuthStore', () => {
  let leave: MockInstance<Location['replace']>

  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    leave = vi.spyOn(window.location, 'replace').mockImplementation(() => {})
    setActivePinia(createPinia())
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('starts signed out', () => {
    const auth = useAuthStore()
    expect(auth.token).toBeNull()
    expect(auth.user).toBeNull()
    expect(auth.isAuthenticated).toBe(false)
  })

  it('signIn records the session and marks the user authenticated', () => {
    const auth = useAuthStore()
    auth.signIn('tok-1', { id: 'u1', email: 'a@example.com' })
    expect(auth.token).toBe('tok-1')
    expect(auth.user).toEqual({ id: 'u1', email: 'a@example.com' })
    expect(auth.isAuthenticated).toBe(true)
  })

  it('persists the token so it survives a reload', () => {
    useAuthStore().signIn('tok-1', { id: 'u1', email: 'a@example.com' })

    // A fresh Pinia stands in for a page reload.
    setActivePinia(createPinia())
    const restored = useAuthStore()
    expect(restored.token).toBe('tok-1')
    expect(restored.isAuthenticated).toBe(true)
  })

  it('persists only what belongs to the session itself, so nothing can go stale', () => {
    useAuthStore().signIn('tok-1', { id: 'u1', email: 'a@example.com', is_admin: true }, LOGOUT_URL)
    // The id and logout URL can never go stale for a given token; email and
    // is_admin can, and is_admin gates admin-only UI, so neither is written.
    expect(JSON.parse(window.localStorage.getItem(AUTH_STORAGE_KEY) as string)).toEqual({
      token: 'tok-1',
      userId: 'u1',
      logoutUrl: LOGOUT_URL,
    })

    setActivePinia(createPinia())
    const restored = useAuthStore()
    expect(restored.user).toBeNull()
    // Identity is known on boot even though the user record is not.
    expect(restored.userId).toBe('u1')
  })

  it('signOut clears both state and persisted session', () => {
    const auth = useAuthStore()
    auth.signIn('tok-1', { id: 'u1', email: 'a@example.com' })
    auth.signOut()

    expect(auth.token).toBeNull()
    expect(auth.user).toBeNull()
    expect(auth.userId).toBeNull()
    expect(auth.isAuthenticated).toBe(false)
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull()
  })

  it('treats an empty token as signed out, matching what it will persist', () => {
    const auth = useAuthStore()
    auth.signIn('')
    expect(auth.isAuthenticated).toBe(false)
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull()
  })

  it('ignores a corrupt persisted session rather than throwing', () => {
    window.localStorage.setItem(AUTH_STORAGE_KEY, 'not json')
    setActivePinia(createPinia())
    const auth = useAuthStore()
    expect(auth.token).toBeNull()
    expect(auth.isAuthenticated).toBe(false)
  })

  it('ignores a persisted session that has no token', () => {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ user: { id: 'u1' } }))
    setActivePinia(createPinia())
    expect(useAuthStore().isAuthenticated).toBe(false)
  })

  describe('restoreSession', () => {
    it('rehydrates the user behind a persisted token', async () => {
      const me = { id: 'u1', email: 'a@example.com', is_admin: false }
      vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200, json: async () => me } as Response)

      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ token: 'tok-1' }))
      setActivePinia(createPinia())
      const auth = useAuthStore()
      await auth.restoreSession()

      expect(vi.mocked(fetch).mock.calls[0][0]).toContain('/api/auth/me')
      expect(auth.user).toEqual(me)
      expect(auth.isAuthenticated).toBe(true)
    })

    it('backfills the account id for a session stored without one', async () => {
      const me = { id: 'u1', email: 'a@example.com' }
      vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200, json: async () => me } as Response)

      // A session written before the id was kept alongside the token.
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ token: 'tok-1' }))
      setActivePinia(createPinia())
      const auth = useAuthStore()
      expect(auth.userId).toBeNull()

      await auth.restoreSession()

      expect(auth.userId).toBe('u1')
      expect(JSON.parse(window.localStorage.getItem(AUTH_STORAGE_KEY) as string)).toEqual({
        token: 'tok-1',
        userId: 'u1',
      })
    })

    it('makes no request when there is no token', async () => {
      await useAuthStore().restoreSession()
      expect(fetch).not.toHaveBeenCalled()
    })

    it('signs out when the API rejects the token as expired', async () => {
      vi.mocked(fetch).mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ error: 'session expired' }),
      } as Response)

      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ token: 'stale' }))
      setActivePinia(createPinia())
      const auth = useAuthStore()
      await auth.restoreSession()

      expect(auth.isAuthenticated).toBe(false)
      expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull()
    })

    it('keeps the session when the failure is transient rather than a 401', async () => {
      vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'))

      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ token: 'tok-1' }))
      setActivePinia(createPinia())
      const auth = useAuthStore()
      await auth.restoreSession()

      expect(auth.isAuthenticated).toBe(true)
      expect(auth.user).toBeNull()
    })

    it('keeps the session when the API is erroring, not rejecting the token', async () => {
      vi.mocked(fetch).mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'boom' }),
      } as Response)

      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ token: 'tok-1' }))
      setActivePinia(createPinia())
      const auth = useAuthStore()
      await auth.restoreSession()

      expect(auth.isAuthenticated).toBe(true)
    })

    it('shares one /api/auth/me request between callers that ask while it is in flight', async () => {
      const me = { id: 'u1', email: 'a@example.com', is_admin: true }
      vi.mocked(fetch).mockResolvedValue({ ok: true, status: 200, json: async () => me } as Response)

      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ token: 'tok-1' }))
      setActivePinia(createPinia())
      const auth = useAuthStore()
      await Promise.all([auth.restoreSession(), auth.restoreSession()])

      expect(fetch).toHaveBeenCalledTimes(1)
      expect(auth.user).toEqual(me)

      // Once settled, a later call asks again.
      await auth.restoreSession()
      expect(fetch).toHaveBeenCalledTimes(2)
    })

    it('surfaces a 401 as an ApiError carrying the status', async () => {
      vi.mocked(fetch).mockResolvedValueOnce({
        ok: false,
        status: 401,
        json: async () => ({ error: 'nope' }),
      } as Response)
      const { fetchCurrentUser } = await import('../api/authoring')
      await expect(fetchCurrentUser()).rejects.toBeInstanceOf(ApiError)
    })
  })

  describe('beginSignIn', () => {
    const AUTHORIZE_URL = 'https://workos.example/authorize?client_id=c'

    function s256(verifier: string): string {
      return createHash('sha256').update(verifier).digest('base64url')
    }

    it('asks for a sign-in tied to this browser, remembers it, and sends the browser there', async () => {
      vi.mocked(fetch).mockResolvedValueOnce(ok({ url: AUTHORIZE_URL }))

      await useAuthStore().beginSignIn('/account')

      const [url, init] = vi.mocked(fetch).mock.calls[0]
      expect(url).toContain('/api/auth/sign-in')
      const kept = JSON.parse(window.sessionStorage.getItem(SIGN_IN_ATTEMPT_KEY) as string)
      expect(JSON.parse((init as RequestInit).body as string)).toEqual({
        redirect_uri: `${window.location.origin}/auth/callback`,
        state: kept.state,
        code_challenge: s256(kept.codeVerifier),
      })
      expect(kept.returnTo).toBe('/account')
      expect(leave).toHaveBeenCalledExactlyOnceWith(AUTHORIZE_URL)
    })

    it('stays put when the browser keeps no session storage, or drops what it is given', async () => {
      vi.mocked(fetch).mockImplementation(async () => ok({ url: AUTHORIZE_URL }))

      vi.stubGlobal('sessionStorage', { setItem: () => { throw new Error('SecurityError') } })
      await expect(useAuthStore().beginSignIn('/account')).rejects.toBeInstanceOf(SignInStorageError)
      vi.stubGlobal('sessionStorage', { setItem: () => {}, getItem: () => null })
      await expect(useAuthStore().beginSignIn('/account')).rejects.toBeInstanceOf(SignInStorageError)

      expect(leave).not.toHaveBeenCalled()
    })

    it('stays put when the API is unreachable', async () => {
      vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'))

      await expect(useAuthStore().beginSignIn('/account')).rejects.toBeInstanceOf(TypeError)

      expect(leave).not.toHaveBeenCalled()
    })
  })

  describe('completeSignIn', () => {
    it('exchanges the code for a session and signs in', async () => {
      const session = {
        token: 'tok-1',
        expires_at: '2026-07-21T00:00:00Z',
        user: { id: 'u1', email: 'a@example.com', is_admin: false },
        logout_url: LOGOUT_URL,
      }
      vi.mocked(fetch).mockResolvedValueOnce(ok(session))

      const auth = useAuthStore()
      await auth.completeSignIn('the-code', 'the-verifier')

      expect(auth.token).toBe('tok-1')
      expect(auth.user).toEqual(session.user)
      expect(auth.isAuthenticated).toBe(true)
      expect(JSON.parse(window.localStorage.getItem(AUTH_STORAGE_KEY) as string).logoutUrl).toBe(LOGOUT_URL)
    })

    it('leaves the store signed out and propagates the error when refused', async () => {
      vi.mocked(fetch).mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({ code: 'no_account' }),
      } as Response)

      const auth = useAuthStore()
      await expect(auth.completeSignIn('the-code', 'the-verifier')).rejects.toBeInstanceOf(ApiError)
      expect(auth.isAuthenticated).toBe(false)
    })
  })

  describe('logout', () => {
    it('signs out locally at once, revokes, then ends the WorkOS session', async () => {
      let answer!: (res: Response) => void
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))

      const auth = useAuthStore()
      auth.signIn('tok-1', { id: 'u1', email: 'a@example.com' }, LOGOUT_URL)
      const leaving = auth.logout()

      expect(auth.isAuthenticated).toBe(false)
      expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull()
      expect(leave).not.toHaveBeenCalled()
      const [url, init] = vi.mocked(fetch).mock.calls[0]
      expect(url).toContain('/api/auth/logout')
      expect(new Headers((init as RequestInit).headers).get('Authorization')).toBe('Bearer tok-1')

      answer(NO_CONTENT)
      await leaving
      expect(leave).toHaveBeenCalledExactlyOnceWith(LOGOUT_URL)
    })

    // Otherwise the next person at this browser is let straight in as them.
    it.each<[string, () => Promise<Response>]>([
      ['has already ended the session', async () => failed(401)],
      ['fails', async () => failed(500)],
      ['cannot be reached', async () => { throw new TypeError('Failed to fetch') }],
    ])('still ends the WorkOS session when the API %s', async (_label, respond) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(fetch).mockImplementationOnce(respond)

      const auth = useAuthStore()
      auth.signIn('tok-1', { id: 'u1', email: 'a@example.com' }, LOGOUT_URL)
      await auth.logout()

      expect(auth.isAuthenticated).toBe(false)
      expect(leave).toHaveBeenCalledExactlyOnceWith(LOGOUT_URL)
    })

    it('does not wait for ever on an API that never answers', async () => {
      vi.useFakeTimers()
      try {
        vi.mocked(fetch).mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        }))

        const auth = useAuthStore()
        auth.signIn('tok-1', { id: 'u1', email: 'a@example.com' }, LOGOUT_URL)
        void auth.logout()
        await vi.advanceTimersByTimeAsync(10_000)

        expect(leave).toHaveBeenCalledExactlyOnceWith(LOGOUT_URL)
      } finally {
        vi.useRealTimers()
      }
    })

    it('ends the WorkOS session of a sign-in from before a reload', async () => {
      useAuthStore().signIn('tok-1', { id: 'u1', email: 'a@example.com' }, LOGOUT_URL)
      setActivePinia(createPinia())
      vi.mocked(fetch).mockResolvedValueOnce(NO_CONTENT)

      await useAuthStore().logout()

      expect(leave).toHaveBeenCalledExactlyOnceWith(LOGOUT_URL)
    })

    it('stays on the site when the session was stored with no logout URL', async () => {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ token: 'tok-1', userId: 'u1' }))
      vi.mocked(fetch).mockResolvedValueOnce(NO_CONTENT)

      const auth = useAuthStore()
      await auth.logout()

      expect(auth.isAuthenticated).toBe(false)
      expect(leave).not.toHaveBeenCalled()
    })
  })

  it('leaves the WorkOS session alone when ours expires', () => {
    const auth = useAuthStore()
    auth.signIn('tok-1', { id: 'u1', email: 'a@example.com' }, LOGOUT_URL)
    auth.expireSession()

    expect(auth.isAuthenticated).toBe(false)
    expect(leave).not.toHaveBeenCalled()
  })

  describe('updateName', () => {
    it('saves the name and replaces the user with the one the API returns', async () => {
      const updated = { id: 'u1', email: 'a@example.com', name: 'Ada' }
      vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200, json: async () => updated } as Response)

      const auth = useAuthStore()
      auth.signIn('tok-1', { id: 'u1', email: 'a@example.com', name: 'Bootstrap Admin' })
      await auth.updateName('Ada')

      const [url, init] = vi.mocked(fetch).mock.calls[0]
      expect(url).toContain('/api/auth/me')
      expect((init as RequestInit).method).toBe('PATCH')
      expect(auth.user).toEqual(updated)
    })

    it('leaves the user as it was when the API refuses the name', async () => {
      vi.mocked(fetch).mockResolvedValueOnce({
        ok: false,
        status: 422,
        json: async () => ({ code: 'validation', detail: { faults: [{ field: 'name', rule: 'required' }] } }),
      } as Response)

      const auth = useAuthStore()
      auth.signIn('tok-1', { id: 'u1', email: 'a@example.com', name: 'Ada' })
      await expect(auth.updateName('')).rejects.toBeInstanceOf(ApiError)
      expect(auth.user?.name).toBe('Ada')
    })
  })

  describe('logoutEverywhere', () => {
    it('revokes every session, then signs out locally and ends the WorkOS session', async () => {
      vi.mocked(fetch).mockResolvedValueOnce(NO_CONTENT)

      const auth = useAuthStore()
      auth.signIn('tok-1', { id: 'u1', email: 'a@example.com' }, LOGOUT_URL)
      setAuthTokenProvider(() => auth.token)
      await auth.logoutEverywhere()
      setAuthTokenProvider(null)

      const [url, init] = vi.mocked(fetch).mock.calls[0]
      expect(url).toContain('/api/auth/sessions/revoke-all')
      expect(new Headers((init as RequestInit).headers).get('Authorization')).toBe('Bearer tok-1')
      expect(auth.isAuthenticated).toBe(false)
      expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull()
      expect(leave).toHaveBeenCalledExactlyOnceWith(LOGOUT_URL)
    })

    it('stays signed in when the other sessions could not be revoked', async () => {
      vi.mocked(fetch).mockResolvedValueOnce(failed(500))

      const auth = useAuthStore()
      auth.signIn('tok-1', { id: 'u1', email: 'a@example.com' }, LOGOUT_URL)
      await expect(auth.logoutEverywhere()).rejects.toBeInstanceOf(ApiError)
      expect(auth.isAuthenticated).toBe(true)
      expect(leave).not.toHaveBeenCalled()
    })
  })

  it('survives localStorage being unavailable', () => {
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceeded')
    })
    const auth = useAuthStore()
    expect(() => auth.signIn('tok-1', { id: 'u1', email: 'a@example.com' })).not.toThrow()
    expect(auth.isAuthenticated).toBe(true)
  })
})
