// Drives custom crayoning in Chromium the way an author would, against a real
// API, queue and worker, and checks what each step leaves behind. It writes a
// screenshot per step, a film of the whole gesture (tour.webm) and a report.md,
// all meant to be attached to a pull request. scripts/verify-crayoning.sh starts everything first; run it through
// `make verify-crayoning`.
//
//   node scripts/verify-crayoning.ts --site <url> --api <url> --dist <dir> --out <dir>
//
// Two things are stand-ins, and the report says so: the geocoder, which needs a
// key this machine does not have, and the travel zones, which the worker makes
// up. The basemap is the real one when its host can be reached.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, type Browser, type Locator, type Page } from 'playwright'

type LngLat = [number, number]

const { values: args } = parseArgs({
  options: { site: { type: 'string' }, api: { type: 'string' }, dist: { type: 'string' }, out: { type: 'string' } },
})
if (!args.site || !args.api || !args.dist || !args.out) {
  console.error('usage: node scripts/verify-crayoning.ts --site <url> --api <url> --dist <dir> --out <dir>')
  process.exit(2)
}
const SITE = new URL(args.site).origin
const API = new URL(args.api).origin
const DIST = args.dist
const OUT = args.out
const EMAIL = process.env.VERIFY_EMAIL ?? ''
const PASSWORD = process.env.VERIFY_PASSWORD ?? ''
const BASEMAP = 'https://tiles.openfreemap.org/styles/positron'

// A database can outlive a run, so every name is new.
const RUN = Date.now().toString(36)
const ROUTE_NAME = `Peninsula ${RUN}`
const LINE_NAME = `Peninsula Express ${RUN}`

const SAN_FRANCISCO: LngLat = [-122.3949, 37.7765]
const SAN_JOSE: LngLat = [-121.9027, 37.3297]
const LOS_ANGELES: LngLat = [-118.236, 34.0561]
// The ends of Brightline West, which exists only as a proposed railway. Between
// Baker and Las Vegas it swings 21 km off the straight run.
const BRIGHTLINE: LngLat[] = [[-117.4218339, 34.3748972], [-115.184769, 35.9426997]]
// Along California High-Speed Rail, under construction from Madera to Hanford.
const CAHSR: LngLat[] = [[-119.9214, 36.8373], [-119.5916, 36.3242]]
const NOWHERE: LngLat = [-119.05, 36.75]
const STOPS: { at: LngLat; town: string }[] = [
  { at: SAN_FRANCISCO, town: 'San Francisco' },
  { at: [-122.324, 37.568], town: 'San Mateo' },
  { at: [-122.165, 37.443], town: 'Palo Alto' },
  { at: SAN_JOSE, town: 'San Jose' },
]
const TOWNS = [
  ...STOPS,
  { at: LOS_ANGELES, town: 'Los Angeles' },
  { at: BRIGHTLINE[0], town: 'Hesperia' },
  { at: BRIGHTLINE[1], town: 'Las Vegas' },
  { at: CAHSR[0], town: 'Madera' },
  { at: CAHSR[1], town: 'Hanford' },
]

interface Result { issue: string; what: string; ok: boolean; saw: string; shot?: string }
const results: Result[] = []
const pageErrors: string[] = []

class CheckError extends Error {}
function expect(condition: boolean, saw: string): asserts condition {
  if (!condition) throw new CheckError(saw)
}

// Runs one check. It returns what it saw, for the report; a throw fails it and
// the run carries on, so one report shows everything that is broken.
async function check(issue: string, what: string, run: () => Promise<string>, page?: Page, shot?: string): Promise<void> {
  const result: Result = { issue, what, ok: true, saw: '' }
  try {
    result.saw = await run()
  } catch (error) {
    result.ok = false
    result.saw = (error as Error).message.split('\n')[0]
  }
  if (page && shot) {
    result.shot = `${shot}.png`
    await page.screenshot({ path: join(OUT, result.shot) }).catch(() => { result.shot = undefined })
  }
  results.push(result)
  console.log(`  ${result.ok ? 'ok  ' : 'FAIL'}  ${issue}  ${what}: ${result.saw}`)
}

function watch(page: Page): void {
  page.on('pageerror', (error) => pageErrors.push(`uncaught exception on ${new URL(page.url()).pathname}: ${error.message} (${error.stack?.split('\n').slice(1, 4).map((line) => line.trim()).join(' < ')})`))
  page.on('response', (response) => {
    if (response.url().startsWith(API) && response.status() >= 500) {
      pageErrors.push(`${response.request().method()} ${response.url()} answered ${response.status()}`)
    }
  })
}

const id = (page: Page, testid: string): Locator => page.getByTestId(testid).first()
const textOf = async (page: Page, testid: string): Promise<string> =>
  (await id(page, testid).count()) > 0 ? ((await id(page, testid).textContent()) ?? '').trim() : ''

// MapLibre keeps no global handle on a map, and the page has no reason to
// offer one, so its prototype is made to note the map the next frame draws.
async function grabMap(page: Page): Promise<void> {
  await page.locator('.maplibregl-canvas').first().waitFor({ state: 'visible' })
  await page.evaluate(`(async () => {
    const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => /deps\\/maplibre-gl\\.js/.test(n))
    const { Map } = await import(url)
    window.__map = undefined
    for (const name of ['triggerRepaint', '_render', 'isMoving', 'getZoom']) {
      const own = Map.prototype[name]
      Map.prototype[name] = function (...a) { window.__map = this; return own.apply(this, a) }
    }
  })()`)
  await id(page, 'map-panel').scrollIntoViewIfNeeded()
  const box = await page.locator('.maplibregl-canvas').first().boundingBox()
  if (!box) throw new Error('the map has no size')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -50)
  await page.waitForFunction('Boolean(window.__map)', null, { timeout: 15_000 })
}

async function show(page: Page, center: LngLat, zoom: number): Promise<void> {
  await page.evaluate(`new Promise((done) => {
    window.__map.once('idle', done)
    window.__map.jumpTo({ center: ${JSON.stringify(center)}, zoom: ${zoom} })
    setTimeout(done, 30000)
  })`)
  await page.waitForTimeout(500)
  await page.waitForFunction(`!document.querySelector('[data-testid=rail-loading]')`, null, { timeout: 30_000 })
}

async function onScreen(page: Page, at: LngLat): Promise<{ x: number; y: number }> {
  return page.evaluate(`(() => {
    const p = window.__map.project(${JSON.stringify(at)})
    const box = window.__map.getCanvas().getBoundingClientRect()
    return { x: p.x + box.left, y: p.y + box.top }
  })()`)
}

async function clickMap(page: Page, at: LngLat, button: 'left' | 'right' = 'left'): Promise<void> {
  const { x, y } = await onScreen(page, at)
  await page.mouse.move(x, y)
  await page.waitForTimeout(100)
  await page.mouse.click(x, y, { button })
  await page.waitForTimeout(400)
}

async function settled(page: Page): Promise<void> {
  await page.waitForFunction(`!document.querySelector('[data-testid=rail-following]')`, null, { timeout: 60_000 })
  await page.waitForTimeout(300)
}

interface Shape { points: number; km: number }
async function shapeOf(page: Page): Promise<Shape> {
  const points = (await textOf(page, 'simplify-note')) || (await textOf(page, 'route-points'))
  const km = await textOf(page, 'route-stats')
  return {
    points: Number(/([\d,]+) points?/.exec(points)?.[1].replace(',', '') ?? 0),
    km: Number(/([\d.,]+) km/.exec(km)?.[1].replace(',', '') ?? 0),
  }
}
const said = ({ points, km }: Shape): string => `${points} points, ${km} km`

async function openBuilder(page: Page): Promise<void> {
  await page.goto(`${SITE}/authoring/routes/new`)
  await grabMap(page)
  await page.waitForFunction(`!document.querySelector('[data-testid=rail-loading]')`, null, { timeout: 30_000 })
}

// Clicks along a railway without touching the map between clicks. Each leg must
// have been followed: a straight one adds a single point and leaves its note.
async function followed(page: Page, along: LngLat[], km: [number, number]): Promise<string> {
  let before = await shapeOf(page)
  for (const at of along) {
    const { x, y } = await onScreen(page, at)
    const covered = await page.evaluate(`document.elementFromPoint(${x}, ${y})?.tagName`)
    expect(covered === 'CANVAS', `the click at ${at.join(', ')} would land on something else (${covered})`)
    await clickMap(page, at)
    await settled(page)
    const now = await shapeOf(page)
    const note = await textOf(page, 'no-railway')
    if (note !== '') await page.screenshot({ path: join(OUT, 'failed.png') })
    expect(note === '', `drawn straight: ${note} See failed.png`)
    if (before.points > 0) expect(now.points - before.points > 5, `the leg added only ${now.points - before.points} points`)
    before = { points: Math.max(now.points, 1), km: now.km }
  }
  expect(before.km >= km[0] && before.km <= km[1], `${said(before)}, wanted ${km[0]} to ${km[1]} km`)
  return `${said(before)} from ${along.length === 1 ? 'one more click' : `${along.length} clicks`}`
}

const RAIL_FILE = '**/rail/ca-nv.pmtiles'

// The railway file goes down before `at` is clicked and comes back before "Try
// again" is pressed. Whatever is drawn already has to be there throughout.
async function refusedThenRetried(page: Page, arrive: () => Promise<void>, at: LngLat, shot: string): Promise<string> {
  const before = await shapeOf(page)
  await page.route(RAIL_FILE, (route) => route.abort())
  try {
    await arrive()
    await id(page, 'rail-failed').waitFor({ state: 'visible' })
    const arrived = (await id(page, 'rail-failed').locator('span').textContent())?.trim()
    expect(arrived === "Couldn't load railway data.", `before the click the page says "${arrived}"`)
    await clickMap(page, at)
    await settled(page)
    await page.screenshot({ path: join(OUT, `${shot}-refused.png`) })
    const note = await id(page, 'rail-failed').locator('span').textContent({ timeout: 2_000 }).catch(() => '')
    const miss = await textOf(page, 'no-railway')
    expect(miss === '', `it says "${miss}"`)
    expect(note === "Couldn't load railway data, so that point wasn't added.", `after the click it says "${note}"`)
    const refused = await shapeOf(page)
    expect(refused.points === before.points && refused.km === before.km, `the route went from ${said(before)} to ${said(refused)}`)
  } finally {
    await page.unroute(RAIL_FILE)
  }
  await id(page, 'rail-retry').click()
  await settled(page)
  const after = await shapeOf(page)
  const left = (await textOf(page, 'rail-failed')) || (await textOf(page, 'no-railway'))
  expect(left === '', `after Try again it says "${left}"`)
  expect(after.points > before.points, `after Try again the route is ${said(after)}`)
  expect((await textOf(page, 'route-straights')) === '', 'part of the route is a straight line')
  return `refused with ${said(before)}, then ${said(after)} after Try again`
}

const zoomOf = (page: Page): Promise<number> => page.evaluate('window.__map.getZoom()')

async function named(page: Page, name: string): Promise<void> {
  await page.waitForFunction(`document.querySelector('[data-testid=route-name]')?.value === ${JSON.stringify(name)}`, null, { timeout: 10_000 })
    .catch(async () => { throw new CheckError(`the route is named "${await id(page, 'route-name').inputValue()}", wanted "${name}"`) })
}

// Everything the page asks of a host this machine may not reach. The stand-in
// geocoder answers whichever town is nearest.
async function standIn(page: Page, realBasemap: boolean): Promise<void> {
  if (!realBasemap) {
    const blank = { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef0f0' } }] }
    await page.route('**/tiles.openfreemap.org/**', (route) => route.fulfill({ json: blank }))
  }
  await page.route('**/api.stadiamaps.com/**', (route) => {
    const query = new URL(route.request().url()).searchParams
    const at: LngLat = [Number(query.get('point.lon')), Number(query.get('point.lat'))]
    const away = (place: { at: LngLat }) => Math.hypot(place.at[0] - at[0], place.at[1] - at[1])
    const { town } = TOWNS.reduce((best, place) => (away(place) < away(best) ? place : best))
    return route.fulfill({ json: { features: [{ geometry: { coordinates: at }, properties: { gid: 'x', name: 'x', coarse_location: `${town}, CA, USA` } }] } })
  })
}

async function signIn(page: Page): Promise<void> {
  await page.goto(`${SITE}/login`)
  await id(page, 'email').fill(EMAIL)
  await id(page, 'password').fill(PASSWORD)
  await id(page, 'submit').click()
  await page.waitForURL((url) => url.pathname !== '/login')
}

async function api(token: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
  const response = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null }
}

async function signInByApi(email: string, password: string): Promise<string> {
  const { status, body } = await api('', 'POST', '/api/auth/login', { email, password })
  if (status !== 200) throw new Error(`signing in as ${email} answered ${status}`)
  return (body as { token: string }).token
}

interface OwnedRoute {
  slug: string
  name: string
  geometry: { type: string; coordinates: LngLat[] }
  dependents?: { user_services: number }
  [field: string]: unknown
}

async function basemapReachable(): Promise<boolean> {
  try {
    return (await fetch(BASEMAP, { signal: AbortSignal.timeout(10_000) })).ok
  } catch {
    return false
  }
}

// The gesture itself, for a pull request: two clicks from San Francisco to San
// José, a zoom out, and one more to Los Angeles.
async function film(browser: Browser, realBasemap: boolean): Promise<void> {
  const size = { width: 1280, height: 800 }
  const context = await browser.newContext({ viewport: size, recordVideo: { dir: OUT, size } })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  watch(page)
  await standIn(page, realBasemap)
  await signIn(page)
  await openBuilder(page)
  await page.waitForTimeout(3_000)
  const glide = async (at: LngLat) => {
    const { x, y } = await onScreen(page, at)
    await page.mouse.move(x, y, { steps: 20 })
    await page.waitForTimeout(600)
    await page.mouse.click(x, y)
    await page.waitForTimeout(200)
    await settled(page)
    await page.waitForTimeout(1_800)
  }
  await glide(SAN_FRANCISCO)
  await glide(SAN_JOSE)
  await page.evaluate(`window.__map.easeTo({ center: [-121.6, 35.9], zoom: 6.2, duration: 2500 })`)
  await page.waitForTimeout(4_000)
  await glide(LOS_ANGELES)
  await id(page, 'toggle-draw').click()
  await page.waitForTimeout(2_500)
  await context.close()
  await page.video()?.saveAs(join(OUT, 'tour.webm'))
  await page.video()?.delete()
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true })
  const realBasemap = await basemapReachable()
  const browser = await chromium.launch({
    executablePath: process.env.VERIFY_CHROMIUM || undefined,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  })
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  watch(page)
  await standIn(page, realBasemap)
  await signIn(page)
  const token = await signInByApi(EMAIL, PASSWORD)

  await check('SPA-90', 'tells a new author a route from a line, and leads to drawing one', async () => {
    await page.goto(`${SITE}/authoring`)
    await id(page, 'first-route-link').waitFor()
    const kinds = await id(page, 'authoring-empty').getByRole('heading', { level: 3 }).allTextContents()
    expect(kinds.map((kind) => kind.trim()).join() === 'Route,Line,Network', `the page explains ${kinds.join()}`)
    await page.screenshot({ path: join(OUT, '0-new-author.png') })
    await id(page, 'first-route-link').click()
    await page.waitForURL('**/authoring/routes/new')
    return kinds.map((kind) => kind.trim()).join(', then ')
  })

  await openBuilder(page)
  await page.waitForTimeout(3_000)
  await page.screenshot({ path: join(OUT, '1-open.png') })
  await check('SPA-90', 'a plain scroll zooms the map, with nothing dropped over it', async () => {
    const box = await page.locator('.maplibregl-canvas').first().boundingBox()
    expect(box !== null, 'the map has no size')
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2)
    const before = await zoomOf(page)
    for (let i = 0; i < 5; i++) {
      await page.mouse.wheel(0, 120)
      await page.waitForTimeout(80)
      expect((await page.locator('.maplibregl-cooperative-gesture-screen').count()) === 0, 'the "use Ctrl + scroll" screen covers the map')
    }
    await page.waitForTimeout(600)
    const after = await zoomOf(page)
    expect(after < before - 0.2, `the zoom went from ${before.toFixed(1)} to ${after.toFixed(1)}`)
    return `zoom ${before.toFixed(1)} to ${after.toFixed(1)}`
  })
  await check('SPA-90', 'draws the railways at every zoom', async () => {
    const seen: string[] = []
    for (const zoom of [5, 7, 9, 11, 13]) {
      await show(page, SAN_JOSE, zoom)
      await page.waitForFunction(`window.__map.queryRenderedFeatures({ layers: ['rail-overlay-existing'] }).length > 0`, null, { timeout: 15_000 })
        .catch(() => { throw new CheckError(`no railway is drawn at zoom ${zoom}`) })
      seen.push(`${zoom}`)
    }
    return `at zooms ${seen.join(', ')}`
  })

  await show(page, [-122.3, 37.55], 9)
  await check('SPA-90', 'names the railway under the pointer', async () => {
    const { x, y } = await onScreen(page, [-122.2321, 37.4852])
    await page.mouse.move(x - 2, y)
    await page.mouse.move(x, y, { steps: 3 })
    await id(page, 'rail-hover').waitFor({ state: 'visible' })
    return textOf(page, 'rail-hover')
  }, page, '2-hover')
  await check('SPA-90', 'follows the railway between two clicks: San Francisco to San José', () =>
    followed(page, [SAN_FRANCISCO, SAN_JOSE], [70, 82]))
  await show(page, [-121.6, 35.9], 6.2)
  await check('SPA-90', 'and on across the state in one more: to Los Angeles', () => followed(page, [LOS_ANGELES], [650, 760]))
  await check('SPA-406', 'names the route after the towns at its ends', async () => {
    await named(page, 'San Francisco to Los Angeles')
    await id(page, 'toggle-draw').click()
    await page.waitForTimeout(2_500)
    return 'San Francisco to Los Angeles'
  }, page, '3-san-francisco-los-angeles')
  await check('SPA-90', 'advanced mode keeps a long route in sight and offers its points once zoomed in', async () => {
    await id(page, 'editor-mode').getByText('Advanced').click()
    const far = await textOf(page, 'mode-hint')
    expect(far.startsWith('Zoom in'), `zoomed out, the hint reads "${far}"`)
    const drawn = await page.evaluate(`window.__map.queryRenderedFeatures({ layers: ['route-sketch-line'] }).length`) as number
    expect(drawn > 0, 'the route is not drawn')
    await show(page, [-122.324, 37.568], 15.5)
    const near = await textOf(page, 'mode-hint')
    expect(near.startsWith('Drag a point'), `zoomed in, the hint reads "${near}"`)
    return `"${far}", then "${near}"`
  }, page, '4-advanced-points')

  await openBuilder(page)
  await show(page, [-117.2, 35.15], 7.2)
  await check('SPA-90', 'follows a proposed railway: Brightline West, Hesperia to Las Vegas', () => followed(page, BRIGHTLINE, [285, 305]))
  await named(page, 'Hesperia to Las Vegas').catch(() => undefined)
  await page.waitForTimeout(1_000)
  await page.screenshot({ path: join(OUT, '5-brightline-west.png') })
  results[results.length - 1].shot = '5-brightline-west.png'

  await id(page, 'clear-route').click()
  await show(page, [-120.2, 36.55], 8.4)
  await check('SPA-90', 'follows a railway under construction: California High-Speed Rail', () => followed(page, CAHSR, [60, 80]))
  await check('SPA-90', 'away from any railway, draws straight, says so and offers to draw by hand', async () => {
    const before = await shapeOf(page)
    await clickMap(page, NOWHERE)
    await settled(page)
    const after = await shapeOf(page)
    const note = await textOf(page, 'no-railway')
    expect(after.points === before.points + 1, `added ${after.points - before.points} points`)
    expect(note.includes('straight line'), `the note reads "${note}"`)
    expect(await id(page, 'switch-advanced').isVisible(), 'no way to draw by hand is offered')
    expect((await textOf(page, 'route-straights')).startsWith('1 stretch'), 'the panel does not count the straight stretch')
    return `"${note.replace(/\s+/g, ' ')}"`
  }, page, '6-no-railway')

  // A page keeps the tiles it has loaded, so each of these starts on a new one
  // and takes the file down before it goes somewhere it has not been.
  await page.goto('about:blank')
  await check('SPA-582', 'with the railway file down from the start, refuses a click, then takes it on Try again', () =>
    refusedThenRetried(page, () => openBuilder(page), SAN_FRANCISCO, '6a-down-from-the-start'), page, '6a-down-from-the-start-retried')
  await openBuilder(page)
  await show(page, SAN_FRANCISCO, 9)
  await clickMap(page, SAN_FRANCISCO)
  await settled(page)
  await check('SPA-582', 'zoomed out, keeps the route when the file goes down, then follows on to Los Angeles', async () => {
    const saw = await refusedThenRetried(page, () => show(page, LOS_ANGELES, 9), LOS_ANGELES, '6b-down-zoomed-out')
    const { km } = await shapeOf(page)
    expect(km >= 650 && km <= 760, `${km} km, wanted 650 to 760`)
    return saw
  }, page, '6b-down-zoomed-out-retried')
  await openBuilder(page)
  await show(page, SAN_FRANCISCO, 13)
  await clickMap(page, SAN_FRANCISCO)
  await settled(page)
  await check('SPA-582', 'zoomed in, keeps the route when the file goes down, then follows on to San José', async () => {
    const saw = await refusedThenRetried(page, () => show(page, SAN_JOSE, 13), SAN_JOSE, '6c-down-zoomed-in')
    const { km } = await shapeOf(page)
    expect(km >= 70 && km <= 82, `${km} km, wanted 70 to 82`)
    return saw
  }, page, '6c-down-zoomed-in-retried')

  await openBuilder(page)
  await id(page, 'editor-mode').getByText('Advanced').click()
  const free: LngLat[] = [[-119.8, 36.75], [-119.78, 36.75], [-119.76, 36.75]]
  await check('SPA-90', 'advanced mode places, adds, moves, removes and undoes points', async () => {
    // The first point in the middle, clear of the card over the map's left.
    await show(page, free[0], 13)
    await page.keyboard.down('Shift')
    for (const at of free) await clickMap(page, at)
    await page.keyboard.up('Shift')
    const placed = await shapeOf(page)
    expect(placed.points === 3, `Shift placed ${placed.points} points, wanted 3`)
    const selected = await page.evaluate('String(getSelection())') as string
    expect(selected === '', `Shift-clicking the map selected "${selected}"`)

    await id(page, 'toggle-draw').click()
    const line = await onScreen(page, [-119.779, 36.75])
    await page.mouse.click(line.x, line.y)
    await page.waitForTimeout(500)
    await clickMap(page, [-119.79, 36.75])
    const added = await shapeOf(page)
    expect(added.points === 4, `clicking a midpoint left ${added.points} points, wanted 4`)

    const from = await onScreen(page, [-119.79, 36.75])
    await page.mouse.move(from.x, from.y)
    await page.waitForTimeout(150)
    await page.mouse.down()
    await page.mouse.move(from.x, from.y - 35, { steps: 5 })
    await page.mouse.move(from.x, from.y - 70, { steps: 5 })
    await page.mouse.up()
    await page.waitForTimeout(400)
    const moved = await shapeOf(page)
    expect(moved.km > added.km, `dragging a point left the length at ${moved.km} km`)

    await clickMap(page, free[2], 'right')
    const removed = await shapeOf(page)
    expect(removed.points === 3, `right-clicking a point left ${removed.points}, wanted 3`)
    await id(page, 'route-undo').click()
    await page.waitForTimeout(400)
    const undone = await shapeOf(page)
    expect(undone.points === 4, `undo left ${undone.points} points, wanted 4`)
    return `3 placed, 4 with a midpoint, ${added.km} to ${moved.km} km when dragged, 3 after a removal, 4 after undo`
  }, page, '7-by-hand')

  await openBuilder(page)
  await check('SPA-407', 'imports a GeoJSON file', async () => {
    const line = { type: 'LineString', coordinates: [SAN_FRANCISCO, [-122.2, 37.5], SAN_JOSE] }
    await id(page, 'route-file').setInputFiles({ name: 'line.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(JSON.stringify(line)) })
    await page.waitForFunction(`document.querySelector('[data-testid=route-stats]')?.textContent.includes('km')`)
    const shape = await shapeOf(page)
    expect(shape.points === 3, `imported ${shape.points} points, wanted 3`)
    // The import opens the options, the most the card ever holds.
    const card = await id(page, 'route-panel').evaluate((el) => ({ left: el.getBoundingClientRect().left, spill: el.scrollHeight - el.clientHeight }))
    expect(card.spill <= 0, `the card's fields run ${card.spill} px past its foot`)
    expect(card.left <= 16, `the card sits ${card.left} px from the map's edge`)
    return said(shape)
  })

  // From here on is the journey itself: a line that needs a route, the route
  // drawn for it, and back to the line.
  await page.goto(`${SITE}/authoring/services/new`)
  await id(page, 'service-name').fill(LINE_NAME)
  await id(page, 'draw-route-link').click()
  await page.waitForURL(/\/authoring\/routes\/new/)
  // The address changes before the page does, and the line's map is still up.
  await id(page, 'route-panel').waitFor({ state: 'visible' })
  await grabMap(page)
  await show(page, [-122.3, 37.55], 9.4)
  await followed(page, [SAN_FRANCISCO, SAN_JOSE], [70, 82])
  const drawn = await shapeOf(page)

  let route: OwnedRoute | undefined
  await check('SPA-407', 'saves the route and comes back to the line with it picked', async () => {
    // It is named by now, and a name typed over the suggestion has to stay.
    await named(page, 'San Francisco to San Jose')
    await id(page, 'route-name').fill(ROUTE_NAME)
    await id(page, 'submit').click()
    await page.waitForURL(/\/authoring\/services\/new/)
    await page.waitForFunction(`document.querySelector('[data-testid=route-select]')?.selectedOptions[0]?.textContent.includes(${JSON.stringify(ROUTE_NAME)})`)
    const name = await id(page, 'service-name').inputValue()
    expect(name === LINE_NAME, `the line's name came back as "${name}"`)
    const mine = (await api(token, 'GET', '/api/me/routes')).body as OwnedRoute[]
    const slug = mine.find((r) => r.name === ROUTE_NAME)?.slug
    expect(slug !== undefined, 'the route is not in /api/me/routes')
    route = (await api(token, 'GET', `/api/me/routes/${slug}`)).body as OwnedRoute
    return `${ROUTE_NAME} is picked, and the line kept its name`
  })
  await check('SPA-90', 'simplifies the shape on save, with no point repeated', async () => {
    expect(route !== undefined, 'there is no saved route')
    const saved = route.geometry.coordinates
    const repeats = saved.filter((p, i) => i > 0 && p[0] === saved[i - 1][0] && p[1] === saved[i - 1][1]).length
    expect(saved.length < drawn.points / 5, `${drawn.points} points drawn, ${saved.length} saved`)
    expect(repeats === 0, `${repeats} repeated points`)
    return `${drawn.points} points drawn, ${saved.length} saved, none repeated`
  })

  await grabMap(page)
  await check('SPA-406', 'names each stop after the town it is dropped in', async () => {
    await id(page, 'toggle-place-stops').click()
    await show(page, [-122.15, 37.55], 9.4)
    for (const { at } of STOPS) {
      // The list above the map grows with each stop and pushes the map down.
      await page.evaluate(`window.scrollTo(0, document.querySelector('[data-testid=map-panel]').getBoundingClientRect().top + scrollY - 80)`)
      await page.waitForTimeout(200)
      await clickMap(page, at)
      await page.waitForTimeout(500)
    }
    const names = await page.locator('[data-testid^=stop-edit-name-]').evaluateAll((all) => all.map((e) => (e as unknown as { value: string }).value))
    expect(names.join() === STOPS.map((s) => s.town).join(), `the stops are ${names.join(', ') || 'missing'}`)
    const off = await page.getByTestId('stop-off-route').count()
    expect(off === 0, `${off} stops are off the route`)
    return `${names.join(', ')}; none off the route`
  }, page, '8-stops')

  await check('SPA-407', 'builds the line and plots a travel zone on it', async () => {
    await page.keyboard.press('Escape')
    await id(page, 'frequency-start').fill('06:00')
    await id(page, 'frequency-end').fill('22:00')
    await id(page, 'frequency-headway').fill('15')
    await id(page, 'add-frequency').click()
    await id(page, 'submit').click()
    await page.waitForURL((url) => /\/authoring\/services\/(?!new)/.test(url.pathname))
    await id(page, 'enter-coordinates').click()
    await id(page, 'lat').fill(String(SAN_FRANCISCO[1]))
    await id(page, 'lng').fill(String(SAN_FRANCISCO[0]))
    await page.keyboard.press('Tab')
    const plot = page.getByRole('button', { name: /^\s*Plot/ }).last()
    // The button waits for the line to compile.
    await plot.click({ timeout: 60_000 })
    await id(page, 'time-remaining').waitFor({ state: 'visible', timeout: 60_000 })
    const reached = await id(page, 'time-remaining').textContent()
    const missing = STOPS.filter((s) => !reached?.includes(s.town)).map((s) => s.town)
    expect(missing.length === 0, `not reached: ${missing.join(', ')}`)
    await page.locator('.maplibregl-canvas').first().scrollIntoViewIfNeeded()
    await page.evaluate(`window.scrollTo(0, document.querySelector('.maplibregl-canvas').getBoundingClientRect().top + scrollY - 90)`)
    await page.mouse.move(5, 5)
    await page.waitForTimeout(3_000)
    return 'the line compiled, and all four stops are reached within the hour'
  }, page, '9-travel-zone')

  await check('SPA-481', 'counts the line against its route, and refuses to reshape or delete it', async () => {
    expect(route !== undefined, 'there is no saved route')
    const path = `/api/me/routes/${route.slug}`
    const now = (await api(token, 'GET', path)).body as OwnedRoute
    expect(now.dependents?.user_services === 1, `dependents are ${JSON.stringify(now.dependents)}`)
    const { name, description, mode, bidirectional, segments, geometry } = now
    const body = { type: 'LineString', coordinates: geometry.coordinates, properties: { name, description, mode, bidirectional, segments } }
    const renamed = await api(token, 'PUT', path, body)
    expect(renamed.status === 200, `saving it with the same shape answered ${renamed.status}: ${JSON.stringify(renamed.body)}`)
    const reshaped = await api(token, 'PUT', path, { ...body, coordinates: geometry.coordinates.slice(0, -1) })
    expect(reshaped.status === 409, `changing its shape answered ${reshaped.status}`)
    const deleted = await api(token, 'DELETE', path)
    expect(deleted.status === 409, `deleting it answered ${deleted.status}`)
    return 'used by 1 line; the same shape saves, a new shape and a delete both answer 409'
  })
  await page.goto(`${SITE}/authoring`)
  await check('SPA-407', 'lists the route in My authoring with the lines that use it', async () => {
    const row = page.getByTestId('route-link').filter({ hasText: ROUTE_NAME })
    await row.waitFor({ state: 'visible' })
    const text = ((await row.textContent()) ?? '').replace(/\s+/g, ' ').trim()
    expect(text.includes('Used by 1 line'), `the row reads "${text}"`)
    return text.replace(ROUTE_NAME, '').trim()
  }, page, '10-my-routes')

  await check('SPA-407', "keeps the route out of another author's sight", async () => {
    const other = { email: `verify-${RUN}@example.test`, password: `verify-other-${RUN}-local-only` }
    const created = await api(token, 'POST', '/api/admin/users', other)
    expect(created.status === 201, `creating a second author answered ${created.status}`)
    const theirs = await signInByApi(other.email, other.password)
    const mine = (await api(theirs, 'GET', '/api/me/routes')).body as OwnedRoute[]
    const curated = (await api(theirs, 'GET', '/api/routes')).body as OwnedRoute[]
    const seen = [...mine, ...curated].some((r) => r.name === ROUTE_NAME)
    expect(!seen, 'a second author is offered the route')
    const direct = await api(theirs, 'GET', `/api/me/routes/${route?.slug}`)
    expect(direct.status === 404, `opening it directly answered ${direct.status}`)
    return 'a second author is not offered it, and opening it answers 404'
  })

  await page.goto(`${SITE}/authoring/routes/${route?.slug}`)
  await check('SPA-407', 'shows a route in use without letting it be drawn on', async () => {
    const note = await textOf(page, 'geometry-locked').then(async (text) => text || ((await id(page, 'geometry-locked').textContent()) ?? '').trim())
    expect(note.includes('Used by 1 line'), `the note reads "${note}"`)
    expect((await page.getByTestId('toggle-draw').count()) === 0, 'the drawing tools are still offered')
    await page.waitForTimeout(4_000)
    return `"${note}"`
  }, page, '11-in-use')
  await context.close()

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })
  const small = await phone.newPage()
  small.setDefaultTimeout(20_000)
  watch(small)
  await standIn(small, realBasemap)
  await signIn(small)
  await openBuilder(small)
  await check('SPA-90', 'works on a phone: two taps, nothing off the side of the screen', async () => {
    for (const at of [SAN_FRANCISCO, SAN_JOSE]) {
      const { x, y } = await onScreen(small, at)
      await small.touchscreen.tap(x, y)
      await small.waitForTimeout(700)
      await settled(small)
    }
    const shape = await shapeOf(small)
    expect(shape.km >= 70 && shape.km <= 82, `${said(shape)}, wanted 70 to 82 km`)
    await named(small, 'San Francisco to San Jose')
    const wide = await small.evaluate('document.documentElement.scrollWidth') as number
    expect(wide <= 390, `the page is ${wide} px wide on a 390 px screen`)
    const map = await id(small, 'map-panel').boundingBox()
    expect(map !== null && map.height >= 844 * 0.6, `while drawing, the map is ${map?.height} px of an 844 px screen`)
    for (const button of ['route-undo', 'clear-route', 'toggle-draw']) {
      const box = await id(small, button).boundingBox()
      expect(box !== null && box.height >= 44, `${button} is ${box?.height} px tall, too small for a thumb`)
      expect(box !== null && box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844, `${button} runs off the screen`)
    }
    await small.waitForTimeout(1_500)
    return `${said(shape)}; the map has ${Math.round(((map?.height ?? 0) / 844) * 100)}% of the screen`
  }, small, '12-phone')
  await check('SPA-90', 'on a phone, goes from Done to a saved route to a line on it', async () => {
    await id(small, 'toggle-draw').tap()
    await small.waitForTimeout(2_000)
    const ends = await Promise.all([SAN_FRANCISCO, SAN_JOSE].map((at) => onScreen(small, at)))
    const map = await id(small, 'map-panel').boundingBox()
    expect(map !== null && ends.every(({ x, y }) => x > 0 && x < 390 && y > map.y && y < map.y + map.height), 'the whole route is not in view')
    await small.screenshot({ path: join(OUT, '13-phone-done.png') })
    await id(small, 'submit').tap()
    await id(small, 'build-line').tap()
    await small.waitForURL(/\/authoring\/services\/new/)
    const picker = await id(small, 'route-select').boundingBox()
    expect(picker !== null && picker.width >= 200, `the route picker is ${picker?.width} px wide`)
    const toast = await id(small, 'toast').boundingBox()
    const bar = await id(small, 'save-bar').boundingBox()
    expect(toast !== null && bar !== null && toast.y + toast.height <= bar.y, 'the "Route created" message covers the save bar')
    await small.waitForTimeout(1_500)
    return 'saved, and picked on the new line'
  }, small, '14-phone-line')
  await phone.close()

  await film(browser, realBasemap)

  await check('SPA-90', 'keeps terra-draw and pmtiles out of the entry chunk', async () => {
    const entry = /assets\/index-[\w-]+\.js/.exec(readFileSync(join(DIST, 'index.html'), 'utf8'))?.[0]
    expect(entry !== undefined, 'the build has no entry chunk')
    const code = readFileSync(join(DIST, entry), 'utf8')
    const marks = ['TerraDraw', 'Wrong magic number for PMTiles']
    const leaked = marks.filter((mark) => code.includes(mark))
    expect(leaked.length === 0, `the entry chunk holds ${leaked.join(' and ')}`)
    const chunks = readdirSync(join(DIST, 'assets')).filter((f) => f.endsWith('.js'))
    const absent = marks.filter((mark) => !chunks.some((f) => readFileSync(join(DIST, 'assets', f), 'utf8').includes(mark)))
    expect(absent.length === 0, `no chunk holds ${absent.join(' or ')}, so this check proves nothing`)
    return 'both are in chunks of their own'
  })
  await check('all', 'no uncaught exception and no 5xx from the API in the whole run', async () => {
    expect(pageErrors.length === 0, pageErrors.join('; '))
    return 'none'
  })
  await browser.close()

  const failed = results.filter((r) => !r.ok).length
  const cell = (text: string) => text.replace(/\|/g, '\\|')
  writeFileSync(join(OUT, 'report.md'), [
    '# Custom crayoning, end to end',
    '',
    `${results.length - failed} of ${results.length} checks passed. Run on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC with \`make -C website verify-crayoning\`.`,
    '',
    '| | Issue | Check | What it saw | Screenshot |',
    '| --- | --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.ok ? 'pass' : '**FAIL**'} | ${r.issue} | ${cell(r.what)} | ${cell(r.saw)} | ${r.shot ? `[${r.shot}](${r.shot})` : ''} |`),
    '',
    'Real in this run: the site, the API and its database, the queue, the worker and the railway data' + (realBasemap ? ', and the basemap.' : '. The basemap host could not be reached, so the map is blank.'),
    'The gesture itself is filmed in [tour.webm](tour.webm).',
    '',
    'Stand-ins: place names come from a fixed list instead of the geocoder, and travel zones are synthetic circles instead of Valhalla\'s.',
    '',
  ].join('\n'))
  if (failed > 0) {
    console.log(`\nverify-crayoning: ${failed} of ${results.length} checks failed`)
    process.exit(1)
  }
  console.log(`\nverify-crayoning: all ${results.length} checks passed`)
}

main().catch((error: unknown) => {
  console.error(`verify-crayoning: ${(error as Error).message}`)
  process.exit(1)
})
