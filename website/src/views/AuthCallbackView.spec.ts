import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import AuthCallbackView from './AuthCallbackView.vue'
import { SIGN_IN_ATTEMPT_KEY, storeSignInAttempt } from '../auth/signInAttempt'
import { useAuthStore } from '../stores/auth'
import { seriousA11yViolations } from '../test/axe'

const Stub = { template: '<div />' }
const AUTHORIZE_URL = 'https://workos.example/authorize'
const LOGOUT_URL = 'https://workos.example/logout?session_id=s1'
const SESSION = {
  token: 'tok-1',
  expires_at: '2026-12-30T00:00:00Z',
  user: { id: 'u1', email: 'a@example.com' },
  logout_url: LOGOUT_URL,
}

function respond(status: number, body: unknown): void {
  vi.mocked(fetch).mockResolvedValueOnce({ ok: status < 400, status, json: async () => body } as Response)
}

function requests(): { path: string; body: Record<string, string> }[] {
  return vi.mocked(fetch).mock.calls.map(([url, init]) => ({
    path: new URL(String(url)).pathname,
    body: JSON.parse(init?.body as string),
  }))
}

function remember(returnTo = '/account'): void {
  storeSignInAttempt({ state: 'our-state', codeVerifier: 'our-verifier', returnTo })
}

// Hashing the code verifier happens off the thread, where flushPromises cannot
// see it.
async function settled(done: () => void): Promise<void> {
  await vi.waitFor(done)
  await flushPromises()
}

async function arrive(query: Record<string, string>) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/auth/callback', component: AuthCallbackView },
      { path: '/:rest(.*)*', component: Stub },
    ],
  })
  await router.push({ path: '/auth/callback', query })
  const wrapper = mount(AuthCallbackView, { global: { plugins: [router] }, attachTo: document.body })
  await flushPromises()
  return { wrapper, router, text: (id: string) => wrapper.get(`[data-testid="${id}"]`).text() }
}

describe('AuthCallbackView', () => {
  let leave: MockInstance<Location['replace']>

  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    setActivePinia(createPinia())
    vi.stubGlobal('fetch', vi.fn())
    vi.spyOn(console, 'error').mockImplementation(() => {})
    leave = vi.spyOn(window.location, 'replace').mockImplementation(() => {})
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('signs in and goes on to where the visitor was headed', async () => {
    remember('/scenario/ca-hsr?origin=1')
    respond(200, SESSION)

    const { router } = await arrive({ code: 'the-code', state: 'our-state' })

    expect(requests()).toEqual([
      { path: '/api/auth/sign-in/complete', body: { code: 'the-code', code_verifier: 'our-verifier' } },
    ])
    expect(useAuthStore().token).toBe('tok-1')
    expect(router.currentRoute.value.fullPath).toBe('/scenario/ca-hsr?origin=1')
  })

  it('has forgotten the attempt and the code by the time it asks for a session', async () => {
    remember()
    vi.mocked(fetch).mockReturnValueOnce(new Promise(() => {}))

    const { router, text } = await arrive({ code: 'the-code', state: 'our-state' })

    expect(fetch).toHaveBeenCalledOnce()
    expect(window.sessionStorage.getItem(SIGN_IN_ATTEMPT_KEY)).toBeNull()
    expect(router.currentRoute.value.fullPath).toBe('/auth/callback')
    expect(text('signing-in')).not.toBe('')
  })

  it('does not follow a stored destination off the site', async () => {
    remember('//evil.example/phish')
    respond(200, SESSION)
    const { router } = await arrive({ code: 'the-code', state: 'our-state' })
    expect(router.currentRoute.value.fullPath).toBe('/authoring')
  })

  it('starts a sign-in of its own rather than spend a code it never asked for', async () => {
    respond(200, { url: AUTHORIZE_URL })

    const { router } = await arrive({ code: 'someone-elses-code' })
    await settled(() => expect(leave).toHaveBeenCalled())

    expect(requests().map((r) => r.path)).toEqual(['/api/auth/sign-in'])
    expect(JSON.stringify(requests())).not.toContain('someone-elses-code')
    expect(leave).toHaveBeenCalledExactlyOnceWith(AUTHORIZE_URL)
    expect(window.sessionStorage.getItem(SIGN_IN_ATTEMPT_KEY)).not.toBeNull()
    expect(router.currentRoute.value.fullPath).toBe('/auth/callback')
  })

  it('stops, rather than going round again, when the browser will not remember the attempt', async () => {
    vi.stubGlobal('sessionStorage', { setItem: () => { throw new Error('SecurityError') }, getItem: () => null })
    respond(200, { url: AUTHORIZE_URL })

    const { text } = await arrive({ code: 'someone-elses-code' })
    await settled(() => expect(text('sign-in-error')).not.toBe(''))

    expect(leave).not.toHaveBeenCalled()
    expect(text('sign-in-error')).toContain('blocking the storage')
  })

  it.each([
    ['a state that is not ours', { code: 'the-code', state: 'theirs' }],
    ['an error from WorkOS', { error: 'access_denied', error_description: 'raw detail' }],
  ])('refuses %s, and offers to try again for the same page', async (_label, query) => {
    remember('/account')
    const { text, wrapper } = await arrive(query)

    expect(fetch).not.toHaveBeenCalled()
    expect(text('sign-in-error')).toBe("That sign-in didn't go through. Try again.")

    respond(200, { url: AUTHORIZE_URL })
    await wrapper.get('[data-testid="try-again"]').trigger('click')
    await settled(() => expect(leave).toHaveBeenCalled())
    expect(leave).toHaveBeenCalledExactlyOnceWith(AUTHORIZE_URL)
    expect(JSON.parse(window.sessionStorage.getItem(SIGN_IN_ATTEMPT_KEY) as string).returnTo).toBe('/account')
  })

  it('tells someone with no account what to do, with a way out of the address they used', async () => {
    remember()
    respond(403, { error: 'raw detail', code: 'no_account', detail: { logout_url: LOGOUT_URL } })

    const { text, wrapper } = await arrive({ code: 'the-code', state: 'our-state' })

    expect(text('sign-in-error')).toContain('Use the address you were invited with, or ask an admin')
    expect(wrapper.get('[data-testid="other-address"]').attributes('href')).toBe(LOGOUT_URL)
    expect(useAuthStore().isAuthenticated).toBe(false)
  })

  it('offers no other address for a failure that is not about the address', async () => {
    remember()
    respond(400, { error: 'raw detail', code: 'sign_in_failed' })
    const { text, wrapper } = await arrive({ code: 'the-code', state: 'our-state' })
    expect(text('sign-in-error')).toBe("That sign-in didn't go through. Try again.")
    expect(wrapper.find('[data-testid="other-address"]').exists()).toBe(false)
  })

  it('has no serious or critical accessibility violations', async () => {
    remember()
    respond(403, { code: 'no_account', detail: { logout_url: LOGOUT_URL } })
    const { wrapper } = await arrive({ code: 'the-code', state: 'our-state' })
    expect(await seriousA11yViolations(wrapper)).toEqual([])
  })
})
