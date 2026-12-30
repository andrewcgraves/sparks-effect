import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import LoginView from './LoginView.vue'
import { seriousA11yViolations } from '../test/axe'
import { useAuthStore } from '../stores/auth'

const AuthoringStub = { template: '<div>authoring</div>' }
const OtherStub = { template: '<div>other</div>' }

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/login', name: 'login', component: LoginView },
      { path: '/authoring', name: 'authoring', component: AuthoringStub },
      { path: '/scenario/:slug', name: 'scenario', component: OtherStub },
    ],
  })
}

describe('LoginView', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  async function mountLogin(query: Record<string, string> = {}) {
    const router = makeRouter()
    await router.push({ path: '/login', query })
    return mount(LoginView, { global: { plugins: [router] } })
  }

  async function signIn(wrapper: Awaited<ReturnType<typeof mountLogin>>): Promise<void> {
    await wrapper.get('[data-testid="sign-in"]').trigger('click')
    await flushPromises()
  }

  it('says accounts are by invitation, and asks for no credentials', async () => {
    const wrapper = await mountLogin()
    expect(wrapper.text()).toContain('Invite-only')
    expect(wrapper.find('input').exists()).toBe(false)
  })

  it.each([
    [{}, '/authoring'],
    [{ redirect: '/scenario/ca-hsr?origin=1' }, '/scenario/ca-hsr?origin=1'],
    [{ redirect: 'https://evil.example/phish' }, '/authoring'],
  ])('given %o, begins a sign-in that will end at %s', async (query, returnTo) => {
    const begin = vi.spyOn(useAuthStore(), 'beginSignIn').mockResolvedValue()

    await signIn(await mountLogin(query))

    expect(begin).toHaveBeenCalledExactlyOnceWith(returnTo)
  })

  it('says why when the sign-in could not begin, and can be pressed again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const wrapper = await mountLogin()

    await signIn(wrapper)

    // Hashing the code verifier happens off the thread, where flushPromises
    // cannot see it.
    await vi.waitFor(() => {
      expect(wrapper.get('[data-testid="login-error"]').text()).toBe("Couldn't reach the server. Try again.")
    })
    expect((wrapper.get('[data-testid="sign-in"]').element as HTMLButtonElement).disabled).toBe(false)
  })

  describe('after a session expired', () => {
    it('explains why the user is being asked to sign in', async () => {
      const auth = useAuthStore()
      auth.signIn('tok-1', { id: 'u1' })
      auth.expireSession()

      const router = makeRouter()
      await router.push('/login?redirect=/authoring')
      const wrapper = mount(LoginView, { global: { plugins: [router] } })

      expect(wrapper.find('[data-testid="session-expired"]').text()).toBe('Your session expired. Sign in to continue.')
    })

    it('does not repeat the notice on a later visit', async () => {
      const auth = useAuthStore()
      auth.signIn('tok-1', { id: 'u1' })
      auth.expireSession()
      const router = makeRouter()
      await router.push('/login?redirect=/authoring')
      mount(LoginView, { global: { plugins: [router] } }).unmount()

      const wrapper = mount(LoginView, { global: { plugins: [router] } })

      expect(wrapper.find('[data-testid="session-expired"]').exists()).toBe(false)
    })

    it('says nothing about expiry on an ordinary visit', async () => {
      const router = makeRouter()
      await router.push('/login')
      const wrapper = mount(LoginView, { global: { plugins: [router] } })

      expect(wrapper.find('[data-testid="session-expired"]').exists()).toBe(false)
    })
  })

  it('has no serious or critical accessibility violations', async () => {
    const router = makeRouter()
    await router.push('/login')
    const wrapper = mount(LoginView, { global: { plugins: [router] }, attachTo: document.body })
    expect(await seriousA11yViolations(wrapper)).toEqual([])
    wrapper.unmount()
  })
})
