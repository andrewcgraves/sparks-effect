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
// are visited after signing in through /login as VERIFY_EMAIL, and before signing
// out again.
//
// Requests to other hosts (map tiles, fonts, analytics) may be blocked where
// this runs, so their failures are listed but do not fail the run.

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { type BrowserContext, type Page } from 'playwright'
import { signInAs } from './sign-in.ts'
import { createRecorder, DESKTOP, firstLine, launch } from './verifyBrowser.ts'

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

const { problems: failures, notes, thirdParty, problem: fail, watch } = createRecorder(SITE, API)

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
    fail(current.label, firstLine(err))
  }
  const shot = join(OUT, fileName(check.path, signedIn))
  await page.screenshot({ path: shot }).catch(() => {})
  const ok = failures.length === before
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${current.label}${check.expect ? `  (${check.expect})` : ''}  -> ${shot}`)
}

// WorkOS sends a browser that signed out back to the front page, and asks the
// next person who signs in who they are.
async function signOut(page: Page): Promise<void> {
  await page.goto(`${SITE}/account`, { waitUntil: 'load' })
  await page.getByTestId('sign-out').click()
  await page.waitForURL(`${SITE}/`, { timeout: 15_000 })
  await page.goto(`${SITE}/login`, { waitUntil: 'load' })
  await page.getByTestId('sign-in').click()
  await page.getByLabel('Email').waitFor({ timeout: 15_000 })
}

async function step(
  page: Page,
  current: { label: string },
  label: string,
  screenshot: string,
  act: () => Promise<void>,
): Promise<boolean> {
  current.label = label
  const before = failures.length
  try {
    await act()
  } catch (err) {
    fail(current.label, firstLine(err))
  }
  const shot = join(OUT, screenshot)
  await page.screenshot({ path: shot }).catch(() => {})
  const ok = failures.length === before
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${current.label}, landed on ${new URL(page.url()).pathname}  -> ${shot}`)
  return ok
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
    { path: '/login', expect: '[data-testid="sign-in"]' },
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
  let context: BrowserContext = await browser.newContext({ viewport: DESKTOP })
  let page = await context.newPage()
  watch(page, () => current.label)

  console.log(`verify: ${SITE} against ${API}, signed out`)
  for (const check of signedOut) await visit(page, check, false, current)

  await context.close()
  if (EMAIL) {
    context = await browser.newContext({ viewport: DESKTOP })
    page = await context.newPage()
    watch(page, () => current.label)
    console.log('verify: signed in')
    const landed = await step(page, current, 'sign in at /login', 'signed-in-landing.png', () => signInAs(page, SITE, EMAIL))
    if (landed) {
      for (const check of signedIn) await visit(page, check, true, current)
      await step(page, current, 'sign out at /account', 'signed-out.png', () => signOut(page))
    }
    await context.close()
  } else {
    console.log('verify: no VERIFY_EMAIL, skipping the signed-in pages')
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
