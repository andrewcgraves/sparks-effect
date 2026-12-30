// The browser both verify.ts and explore.ts drive, and the one definition they
// share of what a visitor would hit (a problem), what a person has to judge (a
// note) and what is another host's failure (counted, never held against the site).

import { setTimeout as sleep } from 'node:timers/promises'
import { chromium, type Browser, type Page, type Request } from 'playwright'

export const DESKTOP = { width: 1280, height: 800 }
export const PHONE = { width: 390, height: 844 }

export interface Account {
  email: string
  password: string
}

export async function launch(): Promise<Browser> {
  // An environment with Chromium installed outside Playwright's cache can
  // point at it; otherwise `npx playwright install chromium` provides one.
  const executablePath = process.env.VERIFY_CHROMIUM || undefined
  try {
    return await chromium.launch({ executablePath })
  } catch (err) {
    console.error((err as Error).message.split('\n').slice(0, 3).join('\n'))
    console.error('\nNo Chromium for Playwright: run `npx playwright install chromium` in website/, or set VERIFY_CHROMIUM.')
    process.exit(1)
  }
}

export async function submitSignIn(page: Page, site: string, { email, password }: Account) {
  await page.goto(`${site}/login`, { waitUntil: 'load' })
  await page.getByTestId('email').fill(email)
  await page.getByTestId('password').fill(password)
  await page.getByTestId('submit').click()
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 15_000 })
}

export function firstLine(err: unknown): string {
  return (err as Error).message.split('\n')[0]
}

// A Playwright timeout says only how long it waited; what it was waiting out is
// in the call log under it.
export function explain(err: unknown): string {
  const log = (err as Error).message.split('\n').slice(1)
  const reason = log.findLast((line) => /intercepts pointer|is not (visible|enabled|stable|editable)|did not find|outside of the viewport/.test(line))
  // Whole tags, class list and all, reduced to what finds the element again.
  const brief = reason?.replace(/^\s*-\s*/, '').replace(/<(\w+)([^>]*)>…?/g, (_, tag: string, attributes: string) => {
    const testId = attributes.match(/data-testid="[^"]*"/)?.[0]
    return testId ? `<${tag} ${testId}>` : `<${tag}>`
  })
  return [firstLine(err), brief].filter(Boolean).join(' ')
}

const SETTLE_TIMEOUT_MS = 5_000

export function createRecorder(site: string, api: string) {
  const problems: string[] = []
  const notes: string[] = []
  const warnings: string[] = []
  const thirdParty = new Map<string, number>()
  const pending = new Set<Request>()
  const tooWide = new Set<string>()

  function problem(where: string, what: string) {
    problems.push(`${where}: ${what}`)
  }

  function isThirdParty(url: string): boolean {
    try {
      const origin = new URL(url).origin
      return origin !== site && origin !== api
    } catch {
      return false
    }
  }

  // Vercel serves /_vercel/insights in production; vite preview does not.
  function isVercelOnly(url: string): boolean {
    return url.startsWith(`${site}/_vercel/`)
  }

  function countThirdParty(url: string) {
    const host = new URL(url).host
    thirdParty.set(host, (thirdParty.get(host) ?? 0) + 1)
  }

  function watch(page: Page, label: () => string) {
    page.on('pageerror', (err) => problem(label(), `uncaught exception: ${err.message}`))
    page.on('console', (msg) => {
      const url = msg.location().url
      if (url && (isThirdParty(url) || isVercelOnly(url))) return
      if (msg.type() === 'warning') {
        // Headless Chromium's own graphics driver, once per map screenshot.
        if (!msg.text().includes('GL Driver Message')) warnings.push(`${label()}: console warning: ${msg.text()}`)
        return
      }
      if (msg.type() !== 'error') return
      // A failed resource load is reported by the response and requestfailed
      // handlers below, with its URL; the console's copy of it says less.
      if (msg.text().startsWith('Failed to load resource')) return
      // MapLibre logs a tile or style it could not fetch from the site's own
      // bundle, so the location is ours but the failure is the other host's.
      const thirdPartyUrl = (msg.text().match(/https?:\/\/[^\s)'"]+/g) ?? []).find(isThirdParty)
      if (thirdPartyUrl) return countThirdParty(thirdPartyUrl)
      problem(label(), `console error: ${msg.text()}`)
    })
    page.on('request', (req) => {
      if (!isThirdParty(req.url())) pending.add(req)
    })
    page.on('requestfinished', (req) => pending.delete(req))
    page.on('requestfailed', (req) => {
      pending.delete(req)
      const url = req.url()
      if (isThirdParty(url)) return countThirdParty(url)
      if (isVercelOnly(url)) return
      // A navigation away aborts whatever the old page had in flight.
      if (req.failure()?.errorText === 'net::ERR_ABORTED') return
      problem(label(), `${req.method()} ${url} failed: ${req.failure()?.errorText}`)
    })
    page.on('response', (res) => {
      const url = res.url()
      const status = res.status()
      if (isThirdParty(url)) {
        if (status >= 400) countThirdParty(url)
        return
      }
      if (isVercelOnly(url)) return
      const where = `${res.request().method()} ${url.replace(site, '').replace(api, '<api>')}`
      if (status >= 500) problem(label(), `${where} answered ${status}`)
      else if (status >= 400 && url.startsWith(api)) notes.push(`${label()}: ${where} answered ${status}`)
      else if (status >= 400) problem(label(), `${where} answered ${status}`)
    })
  }

  // Third-party tiles can keep the network busy indefinitely, so only the
  // site's and the API's own requests are waited for, and not for ever.
  async function settle(quietMs: number) {
    const deadline = Date.now() + SETTLE_TIMEOUT_MS
    let quietSince = Date.now()
    while (Date.now() < deadline && Date.now() - quietSince < quietMs) {
      await sleep(50)
      if (pending.size > 0) quietSince = Date.now()
    }
    // Whatever outlasted this wait is not waited for again: Chromium never says
    // how the map's worker script ended once its page is gone.
    if (Date.now() >= deadline) pending.clear()
  }

  // How far the page scrolls sideways. At phone width that is a problem, raised
  // once per page however many steps are taken on it.
  async function sidewaysScroll(page: Page, where: string): Promise<number> {
    const extra = await page.evaluate<number>(
      'document.documentElement.scrollWidth - document.documentElement.clientWidth',
    )
    const path = new URL(page.url()).pathname
    if (extra > 0 && page.viewportSize()?.width === PHONE.width && !tooWide.has(path)) {
      tooWide.add(path)
      problem(where, `the page scrolls sideways by ${extra}px at phone width`)
    }
    return extra
  }

  return { problems, notes, warnings, thirdParty, problem, watch, settle, sidewaysScroll }
}

export type Recorder = ReturnType<typeof createRecorder>
