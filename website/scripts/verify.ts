// Drives the built site in Chromium against a running API and fails on what a
// visitor would hit: an uncaught exception, a console error, an API call that
// fails or answers 5xx, a missing asset, or a page whose content never
// appears. scripts/verify.sh builds and serves the site and starts the API
// first; run it through `make verify`.
//
//   node scripts/verify.ts --site <url> --api <url> --out <dir>
//
// PAGES and SIGNED_IN_PAGES add pages, space-separated, each a path with an
// optional `|selector` that must become visible: `/routes/foo|h1`. SIGNED_IN_PAGES
// are visited after signing in through /login with VERIFY_EMAIL and VERIFY_PASSWORD.
//
// Requests to other hosts (map tiles, fonts, analytics) may be blocked where
// this runs, so their failures are listed but do not fail the run.

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'

const { values: args } = parseArgs({
  options: {
    site: { type: 'string' },
    api: { type: 'string' },
    out: { type: 'string' },
  },
})
if (!args.site || !args.api || !args.out) {
  console.error('usage: node scripts/verify.ts --site <url> --api <url> --out <dir>')
  process.exit(2)
}
const SITE = new URL(args.site).origin
const API = new URL(args.api).origin
const OUT = args.out
const EMAIL = process.env.VERIFY_EMAIL ?? ''
const PASSWORD = process.env.VERIFY_PASSWORD ?? ''

interface PageCheck {
  path: string
  expect?: string
}

function parsePages(list: string | undefined): PageCheck[] {
  return (list ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((entry) => {
      const [path, expect] = entry.split('|', 2)
      return { path, expect: expect || undefined }
    })
}

const failures: string[] = []
const notes: string[] = []
const thirdParty = new Map<string, number>()

function fail(where: string, what: string) {
  failures.push(`${where}: ${what}`)
}

function isThirdParty(url: string): boolean {
  try {
    const origin = new URL(url).origin
    return origin !== SITE && origin !== API
  } catch {
    return false
  }
}

// Vercel serves /_vercel/insights in production; vite preview does not.
function isVercelOnly(url: string): boolean {
  return url.startsWith(`${SITE}/_vercel/`)
}

function countThirdParty(url: string) {
  const host = new URL(url).host
  thirdParty.set(host, (thirdParty.get(host) ?? 0) + 1)
}

function watch(page: Page, label: () => string) {
  page.on('pageerror', (err) => fail(label(), `uncaught exception: ${err.message}`))
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return
    const url = msg.location().url
    if (url && (isThirdParty(url) || isVercelOnly(url))) return
    // A failed resource load is reported by the response and requestfailed
    // handlers below, with its URL; the console's copy of it says less.
    if (msg.text().startsWith('Failed to load resource')) return
    // MapLibre logs a tile or style it could not fetch from the site's own
    // bundle, so the location is ours but the failure is the other host's.
    const thirdPartyUrl = (msg.text().match(/https?:\/\/[^\s)'"]+/g) ?? []).find(isThirdParty)
    if (thirdPartyUrl) return countThirdParty(thirdPartyUrl)
    fail(label(), `console error: ${msg.text()}`)
  })
  page.on('requestfailed', (req) => {
    const url = req.url()
    if (isThirdParty(url)) return countThirdParty(url)
    if (isVercelOnly(url)) return
    // A navigation away aborts whatever the old page had in flight.
    if (req.failure()?.errorText === 'net::ERR_ABORTED') return
    fail(label(), `${req.method()} ${url} failed: ${req.failure()?.errorText}`)
  })
  page.on('response', (res) => {
    const url = res.url()
    const status = res.status()
    if (isThirdParty(url)) {
      if (status >= 400) countThirdParty(url)
      return
    }
    if (isVercelOnly(url)) return
    const where = `${res.request().method()} ${url.replace(SITE, '').replace(API, '<api>')}`
    if (status >= 500) fail(label(), `${where} answered ${status}`)
    else if (status >= 400 && url.startsWith(API)) notes.push(`${label()}: ${where} answered ${status}`)
    else if (status >= 400) fail(label(), `${where} answered ${status}`)
  })
}

function fileName(path: string, signedIn: boolean): string {
  const slug = path.replace(/^\/+/, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/-+$/, '') || 'home'
  return `${signedIn ? 'signed-in-' : ''}${slug}.png`
}

async function visit(page: Page, check: PageCheck, signedIn: boolean, current: { label: string }) {
  current.label = `${signedIn ? '[signed in] ' : ''}${check.path}`
  const before = failures.length
  try {
    await page.goto(SITE + check.path, { waitUntil: 'load' })
    if (check.expect) {
      const expect = check.expect
      await page
        .locator(expect)
        .first()
        .waitFor({ state: 'visible', timeout: 15_000 })
        .catch(() => {
          throw new Error(`${expect} never became visible`)
        })
    }
    // Let the API calls a page starts on mount finish. Third-party tiles can
    // keep the network busy indefinitely, so this is a bounded wait.
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
  } catch (err) {
    fail(current.label, (err as Error).message.split('\n')[0])
  }
  const shot = join(OUT, fileName(check.path, signedIn))
  await page.screenshot({ path: shot }).catch(() => {})
  const ok = failures.length === before
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${current.label}${check.expect ? `  (${check.expect})` : ''}  -> ${shot}`)
}

async function signIn(page: Page, current: { label: string }): Promise<boolean> {
  current.label = 'sign in at /login'
  const before = failures.length
  try {
    await page.goto(`${SITE}/login`, { waitUntil: 'load' })
    await page.getByTestId('email').fill(EMAIL)
    await page.getByTestId('password').fill(PASSWORD)
    await page.getByTestId('submit').click()
    await page.waitForURL((url) => url.pathname !== '/login', { timeout: 15_000 })
  } catch (err) {
    fail(current.label, (err as Error).message.split('\n')[0])
  }
  const shot = join(OUT, 'signed-in-landing.png')
  await page.screenshot({ path: shot }).catch(() => {})
  const ok = failures.length === before
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${current.label}, landed on ${new URL(page.url()).pathname}  -> ${shot}`)
  return ok
}

async function launch(): Promise<Browser> {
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

async function main() {
  mkdirSync(OUT, { recursive: true })
  const res = await fetch(`${API}/api/scenarios`)
  if (!res.ok) throw new Error(`GET ${API}/api/scenarios answered ${res.status}; is the API up?`)
  const scenarios = (await res.json()) as { slug: string }[]
  const slug = scenarios[0]?.slug
  if (!slug) throw new Error('the API lists no scenarios')

  const signedOut: PageCheck[] = [
    { path: '/', expect: '[data-testid="scenario-link"]' },
    { path: `/scenario/${slug}`, expect: '.maplibregl-canvas' },
    { path: '/how-it-works', expect: '[data-testid="how-it-works-attribution"]' },
    { path: '/about', expect: '[data-testid="cer-links"]' },
    { path: `/embed/scenario/${slug}`, expect: '[data-testid="embed-root"]' },
    { path: '/no-such-page', expect: '[data-testid="not-found-home"]' },
    ...parsePages(process.env.PAGES),
  ]
  const signedIn: PageCheck[] = [
    { path: '/authoring', expect: 'main' },
    { path: '/account', expect: 'main' },
    ...parsePages(process.env.SIGNED_IN_PAGES),
  ]

  const browser = await launch()
  const current = { label: '' }
  let context: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  let page = await context.newPage()
  watch(page, () => current.label)

  console.log(`verify: ${SITE} against ${API}, signed out`)
  for (const check of signedOut) await visit(page, check, false, current)

  await context.close()
  if (EMAIL && PASSWORD) {
    context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    page = await context.newPage()
    watch(page, () => current.label)
    console.log('verify: signed in')
    if (await signIn(page, current)) {
      for (const check of signedIn) await visit(page, check, true, current)
    }
    await context.close()
  } else {
    console.log('verify: no VERIFY_EMAIL / VERIFY_PASSWORD, skipping the signed-in pages')
  }
  await browser.close()

  if (notes.length > 0) {
    console.log('\nAPI answers in the 4xx range (not failures, but check they are expected):')
    for (const n of notes) console.log(`  ${n}`)
  }
  if (thirdParty.size > 0) {
    const hosts = [...thirdParty].map(([host, n]) => `${host} (${n})`).join(', ')
    console.log(`\nThird-party requests that failed, not counted as failures: ${hosts}`)
  }
  if (failures.length > 0) {
    console.log('\nFAILED:')
    for (const f of failures) console.log(`  ${f}`)
    process.exit(1)
  }
  console.log(`\nverify: every page loaded cleanly; screenshots in ${OUT}`)
}

main().catch((err: unknown) => {
  console.error(`verify: ${(err as Error).message}`)
  process.exit(1)
})
