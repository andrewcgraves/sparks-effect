import { equals, texts, type Feature } from './feature.ts'

const NETWORK = '/scenario/ca-hsr'
const EMBED = '/embed/scenario/ca-hsr'

// Bakersfield is the example with stations on two lines, a finished ride each
// way and an unfinished one, so its answer covers what the card can say.
const EXAMPLE = 'Bakersfield 45 min · Walk'
const REACHED = ['Fresno 3m', 'Kings/Tulare (Hanford) 17m', 'Bakersfield 45m', 'Palmdale 11m']

export const travelZone: Feature = {
  id: 'travel-zone',
  surface: 'the signed-out network page and its embed: example travel zones, the plot form, the Stations card, the phone tabs',
  pages: [NETWORK, EMBED, `${EMBED}?controls=1`],
  goals: [
    'Compare two examples: choose one, then another, and read whether the map key, the Stations card and the form all moved to the second.',
    'Reach every station row and the whole Stations card on a phone, then get back to the map.',
    'Use the embed with controls (?controls=1) the way a reader of somebody else\'s article would: open, choose, minimize, plot another.',
    'Make your own travel zone, while the form is offered: address, map pick (click the Map region with --at), coordinates.',
  ],
  vary: [
    'which example, and choosing a second one before the first has finished drawing',
    'mouse or keyboard only: arrows in the radio groups and the phone tabs, Tab and Enter elsewhere',
    'resizing to a phone and back with an example chosen',
    'leaving by a link and coming back with Back, and reloading',
    'odd starting points: 0,0, a cleared field, a latitude of 999',
  ],
  rules: [
    { id: 'one-answer', text: 'At most one example is pressed, and the Stations card\'s "Starting point" line names that example\'s mode and travel time.' },
    { id: 'counts-agree', text: 'After a plot, each line\'s "n of m reached" equals the number of its rows whose time left is not "—".' },
    { id: 'url-honest', text: 'The URL carries at, mode or mins only while a travel zone of the visitor\'s own is drawn, never for an example.' },
    { id: 'focus-kept', text: 'After a key press that acts on a control, the state line\'s focus names that control or what it opened, never "(nothing)".' },
    { id: 'phone-tab-fits', text: 'On a phone the selected tab and the panel shown are the same one, and choosing an example turns the panel to Stations.' },
    { id: 'embed-stays', text: 'Nothing pressed in an embed navigates the frame away from /embed/: its one link to the site opens a new tab.' },
  ],
  known: [
    'No routing worker runs here. For about two minutes after verify-up the page offers the form, and plotting answers 503 with "Couldn\'t plot this travel zone. Please try again."; that records two problems, so list "/api/isochrone" under expected if you plot. A starting point too far from a station is refused before any request.',
    'After those two minutes the page says "Live routing is offline right now", hides the form behind "Making your own travel zone isn\'t available right now", and only the examples can be explored. It can switch while you watch.',
    'Bug: choosing an example with the keyboard leaves the focus on nothing.',
    'Bug: in the embed, opening the panel again with Enter on "Plot another" leaves the focus on nothing.',
    'Bug: after a plot fails, the page\'s announcement for screen readers still says "Plotting travel zone…".',
    'The map itself is a canvas: look at it with shot, since no snapshot shows what is drawn. Map tiles come from another host and may be missing.',
  ],
  async script({ page, goto, click, viewport, shot, check }) {
    const examples = page.getByTestId('prerendered-entry')
    const pressed = () => texts(page.locator('[data-testid="prerendered-entry"][aria-pressed="true"]'))
    const line = page.getByTestId('station-time-group')
    const summaries = () => texts(page.getByTestId('station-time-group-summary'))
    const choice = (label: string) => page.getByRole('radio', { name: label, exact: true })
    const tab = (label: string) => page.getByRole('tab', { name: label, exact: true })

    // The page's own answer, so the check below holds it to what it was told.
    let routing = ''
    page.on('response', async (response) => {
      if (!response.url().endsWith('/api/routing/status')) return
      routing = ((await response.json().catch(() => ({}))) as { status?: string }).status ?? ''
    })

    await goto(NETWORK)
    await check('examples', 'the five example travel zones are offered, none pressed', async () =>
      equals([await texts(examples), await pressed()], [[
        EXAMPLE, 'Downtown SF 180 min · Transit', 'Fresno (Chukchansi Park) 120 min · Walk',
        'Los Angeles (Union Station) 120 min · Transit', 'San Jose (Diridon) 90 min · Bike',
      ], []]))
    await check('timetable', 'before a plot the Stations card is the timetable of the three routes', async () =>
      equals(await summaries(), ['12 stops · 4 h 49 min', '2 stops · 22 min', '3 stops · 1 h 46 min']))

    await click(choice('To San Francisco (Transbay)'))
    await check('direction', 'the direction switch turns the first route around, with its own run times', async () => {
      const stops = await texts(line.first().getByTestId('station-time-stop-name'))
      const hops = await texts(line.first().getByTestId('station-time-hop'))
      return equals([stops[0], stops.at(-1), hops[0], (await summaries())[0]],
        ['Anaheim (ARTIC)', 'San Francisco (Transbay)', 'to Los Angeles (Union Station), run time 34:30', '12 stops · 4 h 47 min'])
    })

    await click(examples.filter({ hasText: 'Bakersfield' }))
    await check('example-pressed', 'choosing Bakersfield presses it alone and leaves the URL as it was', async () =>
      equals([await pressed(), new URL(page.url()).pathname + new URL(page.url()).search], [[EXAMPLE], NETWORK]))
    await check('example-answer', 'the Stations card answers it: 45 minutes on foot, 4 of 12, 0 of 2 and 1 of 3 reached', async () =>
      equals(
        [await texts(page.getByTestId('stations-plot-summary')), await summaries()],
        [['Starting point · Walk · 45m travel time'], ['4 of 12 reached', '0 of 2 reached', '1 of 3 reached']],
      ))
    await check('example-times', 'each station reached shows its time left, and Bakersfield is where the rider boarded', async () => {
      const names = await texts(line.first().getByTestId('station-time-stop-name'))
      const left = await texts(line.first().getByTestId('station-time-left'))
      const reached = names.map((name, i) => `${name} ${left[i].replace('time left ', '')}`).filter((row) => !row.endsWith('—'))
      const boarded = line.first().getByTestId('station-time-stop').filter({ hasText: 'Boarded here' })
      return equals([reached, await texts(boarded.getByTestId('station-time-stop-name'))], [REACHED, ['Bakersfield']])
    })
    await shot('example-chosen')

    await click(choice('Make your own'))
    await check('make-your-own', 'Make your own takes over the example\'s question, or says it is unavailable when routing is offline', async () => {
      const own = page.getByTestId('plot-own')
      if (routing === 'offline') {
        const said = [await texts(page.getByTestId('plot-unavailable')), await own.locator('form').isVisible()]
        return equals(said, [['Making your own travel zone isn’t available right now.'], false])
      }
      const chosen = await own.locator('label:has(input:checked)').allInnerTexts()
      const start = await texts(own.getByTestId('origin-card').locator('p'))
      return equals([routing, start, chosen.map((text) => text.split('\n').pop())], ['ok', ['Starting point', '35.3890, -119.0220'], ['Walk', '45 min']])
    })
    await click(choice('Example travel zones'))
    await check('examples-again', 'switching back shows the examples with Bakersfield still pressed', async () =>
      equals([await examples.first().isVisible(), await pressed()], [true, [EXAMPLE]]))

    await viewport('phone')
    const tabs = async () => ({
      labels: await texts(page.getByRole('tab')),
      selected: await texts(page.getByRole('tab', { selected: true })),
      panel: await page.getByRole('tabpanel').getAttribute('aria-labelledby') === await page.getByRole('tab', { selected: true }).getAttribute('id'),
    })
    const allTabs = ['Plot', 'Stations', 'About']
    await check('phone-tabs', 'on a phone the page is a map over the tabs Plot, Stations and About, one of them open', async () => {
      const { labels, selected, panel } = await tabs()
      return equals([labels, selected.length, panel, await page.getByRole('tabpanel').count()], [allTabs, 1, true, 1])
    })
    await click(tab('Plot'))
    await check('phone-plot', 'the Plot tab still has Bakersfield pressed', async () =>
      equals([await tabs(), await pressed()], [{ labels: allTabs, selected: ['Plot'], panel: true }, [EXAMPLE]]))
    await click(examples.filter({ hasText: 'Fresno' }))
    await check('phone-choose', 'choosing Fresno there turns the panel to Stations, with its answer', async () =>
      equals(
        [await tabs(), await texts(page.getByTestId('stations-plot-summary'))],
        [{ labels: allTabs, selected: ['Stations'], panel: true }, ['Starting point · Walk · 2h 0m travel time']],
      ))
    await shot('phone-stations')
    await click(page.getByRole('button', { name: 'More map' }))
    await check('phone-more-map', 'More map shortens the panel and offers More panel', async () =>
      equals(await page.getByRole('button', { name: 'More panel' }).getAttribute('aria-expanded'), 'false'))
    await viewport('desktop')

    await goto(EMBED)
    const offered = page.getByTestId('embed-examples')
    await check('embed-examples', 'the embed offers the same five examples and links to the network page in a new tab', async () => {
      const link = page.getByRole('link', { name: /sparks-effect\.app/ })
      return equals(
        [await texts(offered.getByTestId('prerendered-entry-detail')), await link.getAttribute('target'), new URL(await link.getAttribute('href') ?? '').pathname],
        [['45 min · Walk', '180 min · Transit', '120 min · Walk', '120 min · Transit', '90 min · Bike'], '_blank', NETWORK],
      )
    })
    await click(examples.filter({ hasText: 'Bakersfield' }))
    await check('embed-choose', 'choosing Bakersfield in the embed draws it and clears the examples off the map', async () =>
      equals([await offered.isVisible(), await texts(page.getByRole('status').filter({ hasText: 'Travel zone ready' }))], [false, ['Travel zone ready: 4 stations reached']]))
    await shot('embed-chosen')
  },
}
