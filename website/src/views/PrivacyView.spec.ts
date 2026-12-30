import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import PrivacyView from './PrivacyView.vue'
import { CONTACT_EMAIL, SOURCE_URL } from '../legal/contact'
import { seriousA11yViolations } from '../test/axe'

const Blank = { template: '<div />' }

async function mountView(attachTo?: Element) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: Blank }, { path: '/privacy', component: PrivacyView }],
  })
  await router.push('/privacy')
  await router.isReady()
  return mount(PrivacyView, { global: { plugins: [router] }, attachTo })
}

describe('PrivacyView', () => {
  it('is a dated privacy policy', async () => {
    const wrapper = await mountView()
    expect(wrapper.get('h1').text()).toBe('Privacy policy')
    expect(wrapper.get('[data-testid="page-updated"] time').attributes('datetime')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('says what is collected', async () => {
    expect((await mountView()).findAll('h2').map((h) => h.text())).toEqual([
      'What we collect',
    ])
  })

  it('points at the source code for the detail', async () => {
    const links = (await mountView()).findAll('a').map((a) => a.attributes('href'))
    expect(links).toContain(SOURCE_URL)
  })

  it('names every third party that receives data', async () => {
    const text = (await mountView()).text()
    for (const name of ['Vercel', 'Railway', 'Stadia Maps', 'OpenFreeMap', 'Grafana Cloud', 'WorkOS']) {
      expect(text).toContain(name)
    }
  })

  it('says what the address box and "use my location" send, and to whom', async () => {
    const text = (await mountView()).text()
    expect(text).toMatch(/type into the address box.*Stadia Maps/s)
    expect(text).toMatch(/use my location.*asks your permission/s)
  })

  it('says the site sets no cookies, and what local storage holds instead', async () => {
    const text = (await mountView()).text()
    expect(text).toContain('sets no cookies')
    expect(text).toMatch(/local storage.*session token/s)
    expect(text).toMatch(/local storage.*drafts/s)
  })

  it('says what an account stores and when a session ends', async () => {
    const text = (await mountView()).text()
    expect(text).toMatch(/Accounts:.*email address.*display name/s)
    expect(text).toContain('24 hours')
  })

  it('says who holds the password, and that the sign-in pages do set cookies', async () => {
    const text = (await mountView()).text()
    expect(text).toMatch(/WorkOS.*holds your email address, name\s+and password/s)
    expect(text).toMatch(/sets cookies on those pages/)
    // The column stays until the password endpoints go, so the copy must not
    // claim every password has left.
    expect(text).toMatch(/hash of its last password/)
  })

  it('describes the error reports and what is scrubbed from them', async () => {
    const text = (await mountView()).text()
    expect(text).toMatch(/Grafana Cloud/)
    expect(text).toMatch(/scrubbed of sign-in tokens/)
    // Faro keeps the page URL, query and all (scrub.spec.ts), so the copy
    // must not claim less.
    expect(text).toMatch(/the page address/)
  })

  it('does not claim the typed address search leaves the browser, which the sink keeps', async () => {
    const text = (await mountView()).text()
    expect(text).toMatch(/usage events, never what you type/)
  })

  it('gives one address for deletion requests', async () => {
    const links = (await mountView()).findAll(`a[href="mailto:${CONTACT_EMAIL}"]`)
    expect(links.length).toBeGreaterThan(0)
    expect(links[0].text()).toBe(CONTACT_EMAIL)
  })

  it('uses the product words, not the domain ones', async () => {
    const visible = (await mountView()).text()
    for (const word of ['scenarios?', 'services?', 'isochrones?', 'alignments?'].map(
      (w) => new RegExp(`(?<![\\w-])${w}(?![\\w-])`, 'i'),
    )) {
      expect(visible).not.toMatch(word)
    }
  })

  it('has no serious or critical accessibility violations', async () => {
    const wrapper = await mountView(document.body)
    expect(await seriousA11yViolations(wrapper)).toEqual([])
    wrapper.unmount()
  })
})
