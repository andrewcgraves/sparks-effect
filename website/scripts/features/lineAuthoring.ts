import { equals, texts, type Feature } from './feature.ts'

const ROUTE = 'Brightline West — Palmdale to Las Vegas'

// The curated network's own stations on that route, so they sit on its geometry.
const STOPS = [
  { name: 'Palmdale', lat: '34.591', lng: '-118.119' },
  { name: 'Victor Valley', lat: '34.6443', lng: '-117.218' },
  { name: 'Las Vegas', lat: '36.0545', lng: '-115.1778' },
]
const STOP_NAMES = STOPS.map((stop) => stop.name)

export const lineAuthoring: Feature = {
  id: 'line-authoring',
  surface: 'signed in: My authoring, the new-line form, and a created line\'s own page and edit page',
  pages: ['/authoring', '/authoring/services/new', '/authoring/services/:slug', '/authoring/services/:slug/edit'],
  goals: [
    'Place stops by clicking the map: turn on "Add stops by clicking the map", then click the "Stop placement map" Map region with --at, on the route and well off it.',
    'Reorder stops from a stop\'s Actions menu until the order disagrees with the route, then put it right.',
    'Change the created line (rename it, move a stop, add a second frequency window), save, then check that its page and its edit form both say what you saved.',
    'Leave a half-filled form by a link and come back: the draft is kept in this browser.',
    'Publish the created line, edit it, and read what Publication says about the difference.',
  ],
  vary: [
    'odd input: a blank stop name, latitude 91, a headway of 0 or 0.4, two stops with one name, a very long line name, a window that ends before it starts',
    'keyboard only: open the Actions menu with ArrowDown, move with arrows, close with Escape',
    'Back and forward between the form, the line and My authoring, and a reload with unsaved changes',
    'resizing to a phone halfway through the form',
  ],
  rules: [
    { id: 'save-gate', text: 'The save button is enabled only with a line name, a route, two or more stops and a frequency window, and never while a stop is marked off the route or an alert says the order is wrong.' },
    { id: 'order-warning', text: 'While the stops run against the route an alert names the order along it, and "Put in route order" clears that alert.' },
    { id: 'nothing-lost', text: 'Leaving the form and coming back, or reloading it, shows every stop, window and field as they were left.' },
    { id: 'page-matches', text: 'After a save, the line\'s page lists the same stops, vehicle and frequency windows the form held, and reopening its edit form shows them again with "No changes".' },
    { id: 'menu-focus', text: 'Closing a stop\'s Actions menu with Escape puts the focus back on that stop\'s Actions button.' },
    { id: 'confirm-first', text: 'Whichever you try of removing a stop, discarding changes and deleting a line opens a dialog that names the consequence, and cancelling it changes nothing.' },
  ],
  known: [
    'No routing worker runs here, so plotting on a line\'s page answers 503, and about two minutes after verify-up the page says live routing is offline. Compiling does work: the API does that itself.',
    'A save the API refuses, such as one with a blank stop name, is explained in the save bar and also logged as a console error: list part of it, such as "failed: 422", under expected.',
    'Pages for authors are desktop pages for launch: a stacked layout on a phone is intended, scrolling sideways is not.',
    'Reading a line that is not published answers 404 for its /publication, and its /graph answers 404 until it has compiled.',
    'Bug: a line\'s page scrolls sideways by 16px at 320px wide; at 360px and up it fits.',
    'Bug: a headway under half a minute is saved and shown as "every 0 min".',
    'Bug: the alert for a refused frequency window says a time "isn\'t valid" but not why, and stays after that window is removed.',
    'Bug: removing a frequency window leaves the focus on nothing.',
    'Bug: calling off a delete, with Keep it or Escape, leaves the focus on nothing.',
    "Bug: on a desktop screen a stop's Actions menu can open underneath the save bar, out of sight.",
    'Earlier runs against the same database leave their "Verify line …" rows under Lines.',
  ],
  async script({ page, click, fill, select, shot, check, signIn }) {
    const lineName = `Verify line ${Date.now().toString(36)}`
    const field = (testId: string) => page.getByTestId(testId)
    const valueOf = (testId: string) => field(testId).inputValue()
    const heading = () => texts(page.getByRole('heading', { level: 1 }))
    const status = async () => (await texts(field('save-status')))[0]
    const vehicle = async () => Promise.all(['vehicle-max-speed', 'vehicle-acceleration', 'vehicle-deceleration', 'vehicle-dwell'].map(valueOf))
    const stopNames = async () =>
      Promise.all((await page.getByRole('textbox', { name: /^Rename / }).all()).map((input) => input.inputValue()))

    // The form checks stops a moment after the last change and shows nothing
    // when they are fine, so an empty complaint list alone proves nothing.
    let stopsChecked = 0
    page.on('response', async (response) => {
      if (!response.url().endsWith('/snap-stops')) return
      stopsChecked = ((await response.json().catch(() => ({ stops: [] }))) as { stops: unknown[] }).stops.length
    })

    await signIn()
    await check('signed-in', 'signing in lands on My authoring', async () =>
      equals([new URL(page.url()).pathname, await heading()], ['/authoring', ['My authoring']]))
    // The page offers one link to an author with no lines yet and another after.
    await click(page.getByTestId(/^(new|first)-service-link$/))
    await check('empty-form', 'the new-line form opens empty, with nothing to save', async () =>
      equals(
        [new URL(page.url()).pathname, await valueOf('service-name'), await stopNames(), await status(), await field('submit').isEnabled()],
        ['/authoring/services/new', '', [], 'Nothing here yet', false],
      ))

    await fill(field('service-name'), lineName)
    await select(field('route-select'), `${ROUTE} (rail)`)
    await click(page.getByText('Add by coordinates', { exact: true }))
    for (const stop of STOPS) {
      await fill(field('stop-name'), stop.name)
      await fill(field('stop-lat'), stop.lat)
      await fill(field('stop-lng'), stop.lng)
      await click(field('add-stop'))
    }
    await check('stops-on-route', 'three stops typed as coordinates are listed in order, on the route and in its order', async () => {
      const checking = await field('preview-loading').isVisible()
      const complaints = await texts(page.locator('[data-testid="stop-off-route"], [data-testid="order-warning"]'))
      return equals([stopsChecked, checking, await stopNames(), complaints], [STOPS.length, false, STOP_NAMES, []])
    })
    await check('not-yet', 'without a frequency window the line still cannot be created', async () =>
      equals([await status(), await field('submit').isEnabled()], ['Not created yet · Draft kept in this browser', false]))

    await click(page.getByRole('radio', { name: 'Regional rail', exact: true }))
    await check('preset', 'the Regional rail preset fills in 177 km/h, 0.6 and 0.7 m/s² and a 45 s dwell', async () =>
      equals(await vehicle(), ['177', '0.6', '0.7', '45']))
    await fill(field('frequency-headway'), '30')
    await click(field('add-frequency'))
    await check('window', 'a 30-minute headway is listed as 06:00–22:00, every 30 min, and the line can be created', async () =>
      equals(
        [await texts(field('frequency-list').getByRole('listitem')), await field('submit').isEnabled()],
        [['06:00–22:00, every 30 min✕'], true],
      ))
    await shot('form-filled')

    await click(field('submit'))
    await check('created', 'creating it opens the line\'s own page under its name', async () =>
      equals([/^\/authoring\/services\/(?!new$)[^/]+$/.test(new URL(page.url()).pathname), await heading()], [true, [lineName]]))
    const linePath = new URL(page.url()).pathname
    const line = async () => ({
      times: [await texts(field('station-time-group-summary')), await texts(field('station-time-hop'))],
      stops: await texts(field('service-stop-row')),
      windows: await texts(field('service-window-row')),
      publication: (await texts(field('publication-status')))[0],
    })
    const compiled = {
      times: [['3 stops · 2 h 05 min'], ['to Victor Valley, run time 31:21', 'to Las Vegas, run time 93:54']],
      stops: STOPS.map((stop, i) => `${i + 1}. ${stop.name}${Number(stop.lat).toFixed(4)}, ${Number(stop.lng).toFixed(4)}`),
      windows: ['06:00–22:00, every 30 min'],
      publication: 'Not published. Only you can see this line.',
    }
    await check('compiled', 'it compiles: run times between the three stops, beside the stops, window and publication as authored', async () =>
      equals(await line(), compiled))
    await shot('line-compiled')

    await click(page.getByRole('link', { name: 'My authoring' }))
    const row = page.getByRole('link', { name: lineName })
    await check('listed', 'Lines has one row for it, linking to its page', async () =>
      equals([await row.count(), await row.getAttribute('href')], [1, linePath]))
    await click(row)
    await check('reopened', 'opening it from there shows the same build', async () => equals(await line(), compiled))

    await click(field('edit-service'))
    await check('edit-form', 'the edit form holds what was saved, with no changes to save', async () =>
      equals(
        [
          new URL(page.url()).pathname, await valueOf('service-name'), await texts(field('route-select').locator('option:checked')),
          await stopNames(), await vehicle(), await status(), await field('submit').isEnabled(),
        ],
        [`${linePath}/edit`, lineName, [`${ROUTE} (rail)`], STOP_NAMES, ['177', '0.6', '0.7', '45'], 'No changes', false],
      ))
  },
}
