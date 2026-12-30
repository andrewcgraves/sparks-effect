import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import type { OwnedRoute, Route } from '../api/authoring/types'

vi.mock('../api/authoring/routes', () => ({
  fetchMyRoute: vi.fn(),
  createRoute: vi.fn(),
  updateRoute: vi.fn(),
  deleteRoute: vi.fn(),
}))

vi.mock('../api/geocoding', async (importOriginal) => ({
  ...await importOriginal<typeof import('../api/geocoding')>(),
  placeNameAt: vi.fn(),
}))

// The rail tiles URL is a build-time setting; a spec flips it per test. The
// editor itself is the real composable (it works without a map, which the
// stubbed MapView never gives it), recorded so a test can feed it a snap.
const { tiles, editors } = vi.hoisted(() => ({
  tiles: { url: null as string | null },
  editors: [] as ReturnType<typeof import('../composables/useRouteEditor').useRouteEditor>[],
}))

vi.mock('../railTilesUrl', () => ({ railTilesUrl: () => tiles.url }))

vi.mock('../composables/useRouteEditor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../composables/useRouteEditor')>()
  return {
    ...actual,
    useRouteEditor: (options: Parameters<typeof actual.useRouteEditor>[0]) => {
      const editor = actual.useRouteEditor(options)
      editors.push(editor)
      return editor
    },
  }
})

import RouteBuilderView from './RouteBuilderView.vue'
import { ROUTE_ADJUST_CUE, ROUTE_CONTINUE_CUE, ROUTE_FREE_CUE, ROUTE_START_CUE } from '../components/placementCues'
import { routeBoundsCorners } from '../composables/useRouteLayer'
import { seriousA11yViolations } from '../test/axe'
import { breadcrumbTrail } from '../test/breadcrumbs'
import { busyRegion, visibleText } from '../test/loading'
import { mountSharedHosts } from '../test/sharedHosts'
import { createRoute, deleteRoute, fetchMyRoute, updateRoute } from '../api/authoring/routes'
import { ApiError } from '../api/authoring/client'
import { placeNameAt } from '../api/geocoding'
import { NAME_SETTLE_MS } from '../composables/useSuggestedRouteName'
import { useAuthStore } from '../stores/auth'
import { useConfirmHost } from '../composables/useConfirm'

const sfToSj: [number, number][] = [[-122.4194, 37.7749], [-121.8863, 37.3382]]

const lineText = JSON.stringify({ type: 'LineString', coordinates: sfToSj })

const stubRoute: Route = {
  id: 'rt1',
  slug: 'main-line',
  name: 'Main Line',
  description: 'The spine',
  mode: 'rail',
  bidirectional: true,
  geometry: { type: 'LineString', coordinates: sfToSj },
  segments: [],
}

function owned(overrides: Partial<OwnedRoute> = {}): OwnedRoute {
  return { ...stubRoute, length_m: 62000, dependents: { services: 0, user_services: 0, segments: 0 }, ...overrides }
}

const Stub = { template: '<div>stub</div>' }

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/authoring', name: 'authoring', component: Stub },
      { path: '/authoring/routes/new', name: 'new-route', component: RouteBuilderView },
      { path: '/authoring/routes/:slug', name: 'edit-route', component: RouteBuilderView, props: true },
      { path: '/authoring/services/new', name: 'new-service', component: Stub },
      { path: '/authoring/services/:slug/edit', name: 'edit-service', component: Stub, props: true },
    ],
  })
}

async function mountAt(path: string, slug?: string, attachTo?: HTMLElement) {
  const router = makeRouter()
  await router.push(path)
  const wrapper = mount(RouteBuilderView, {
    props: slug ? { slug } : {},
    global: { plugins: [router], stubs: { MapView: true } },
    attachTo,
  })
  // With the map stubbed, nothing tells the editor its railways are drawn.
  for (const editor of editors) editor.loading.value = false
  await flushPromises()
  return { wrapper, router }
}

type Wrapper = Awaited<ReturnType<typeof mountAt>>['wrapper']

async function pasteLine(wrapper: Wrapper, text = lineText) {
  await wrapper.get('[data-testid="route-geojson-text"]').setValue(text)
  await wrapper.get('[data-testid="import-geojson"]').trigger('click')
  await flushPromises()
}

function mapStub(wrapper: Wrapper) {
  return wrapper.findComponent({ name: 'MapView' })
}

describe('RouteBuilderView', () => {
  let hosts: ReturnType<typeof mountSharedHosts>

  beforeEach(() => {
    hosts = mountSharedHosts()
    vi.clearAllMocks()
    tiles.url = null
    editors.length = 0
    setActivePinia(createPinia())
    useAuthStore().signIn('tok-1', { id: 'u1', email: 'a@example.com' })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(createRoute).mockResolvedValue(stubRoute)
    vi.mocked(updateRoute).mockResolvedValue(stubRoute)
    vi.mocked(fetchMyRoute).mockResolvedValue(owned())
    vi.mocked(deleteRoute).mockResolvedValue()
    vi.mocked(placeNameAt).mockResolvedValue(null)
  })

  afterEach(() => {
    hosts.unmount()
    vi.restoreAllMocks()
  })

  describe('a new route', () => {
    it('shows where it sits: a new route, under My authoring', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      expect(wrapper.get('h1').text()).toBe('New route')
      expect(breadcrumbTrail(wrapper)).toEqual([
        ['My authoring', '/authoring'],
        ['New route', null],
      ])
      expect(wrapper.find('[data-testid="route-actions"]').exists()).toBe(false)
    })

    it('offers the six modes, rail first, and runs both ways by default', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      const options = wrapper.findAll('[data-testid="route-mode"] option').map((o) => o.attributes('value'))
      expect(options).toEqual(['rail', 'metro', 'tram', 'bus', 'ferry', 'funicular'])
      expect((wrapper.get('[data-testid="route-mode"]').element as HTMLSelectElement).value).toBe('rail')
      expect((wrapper.get('[data-testid="route-bidirectional"]').element as HTMLInputElement).checked).toBe(true)
    })

    it('says run times assume a straight, level route', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      expect(wrapper.get('[data-testid="physics-note"]').text()).toContain('optimistic on curves')
    })

    it('reads the pasted GeoJSON into the stats, the editor and the map frame', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      expect(wrapper.find('[data-testid="route-stats"]').exists()).toBe(false)

      await pasteLine(wrapper)

      expect(wrapper.get('[data-testid="route-stats"]').text()).toMatch(/^6\d\.\d km$/)
      expect(wrapper.get('[data-testid="route-points"]').text()).toBe('2 points')
      expect(wrapper.get('[data-testid="import-note"]').text()).toBe('Imported 2 points from the pasted GeoJSON.')
      // The editor draws the shape, so the map is handed nothing to draw and
      // only where to look.
      expect(mapStub(wrapper).props('routes')).toEqual([])
      expect(mapStub(wrapper).props('fitTo')).toEqual(routeBoundsCorners([{ ...stubRoute, scenario_id: '' }]))
      expect(mapStub(wrapper).props('modules')).toHaveLength(3)
      expect((wrapper.get('[data-testid="route-geojson-text"]').element as HTMLTextAreaElement).value).toBe('')
    })

    it('reads an imported file the same way', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      const input = wrapper.get('[data-testid="route-file"]')
      const file = new File([lineText], 'spine.geojson', { type: 'application/geo+json' })
      Object.defineProperty(input.element, 'files', { value: [file], configurable: true })

      await input.trigger('change')
      await flushPromises()

      expect(wrapper.get('[data-testid="import-note"]').text()).toBe('Imported 2 points from spine.geojson.')
      expect(wrapper.get('[data-testid="route-points"]').text()).toBe('2 points')
    })

    it('says what was wrong with an import it could not read, as an alert', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      await pasteLine(wrapper, JSON.stringify({ type: 'MultiLineString', coordinates: [sfToSj, sfToSj] }))
      const error = wrapper.get('[data-testid="import-error"]')
      expect(error.attributes('role')).toBe('alert')
      expect(error.text()).toBe('Only a single line can be imported.')
      expect(wrapper.find('[data-testid="import-note"]').exists()).toBe(false)
    })

    it('shows a validation fault as an alert and keeps the button off until it is fixed', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      await pasteLine(wrapper, JSON.stringify({ type: 'LineString', coordinates: [sfToSj[0]] }))
      const fault = wrapper.get('[data-testid="validation-error"]')
      expect(fault.attributes('role')).toBe('alert')
      expect(fault.text()).toBe('The route needs at least two points.')
      expect(wrapper.get('[data-testid="submit"]').attributes('disabled')).toBeDefined()

      await pasteLine(wrapper)
      await wrapper.get('[data-testid="route-name"]').setValue('Main Line')
      expect(wrapper.find('[data-testid="validation-error"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="submit"]').attributes('disabled')).toBeUndefined()
    })

    it('creates the route and replaces the form with its editor', async () => {
      const { wrapper, router } = await mountAt('/authoring/routes/new')
      const replace = vi.spyOn(router, 'replace')
      await pasteLine(wrapper)
      await wrapper.get('[data-testid="route-name"]').setValue('Main Line')
      await wrapper.get('[data-testid="route-mode"]').setValue('tram')
      await wrapper.get('[data-testid="route-description"]').setValue('The spine')

      await wrapper.get('form').trigger('submit')
      await flushPromises()

      expect(createRoute).toHaveBeenCalledWith({
        type: 'LineString',
        coordinates: sfToSj,
        properties: { name: 'Main Line', description: 'The spine', mode: 'tram', bidirectional: true },
      })
      expect(hosts.toasts()).toEqual(['Route created'])
      expect(replace).toHaveBeenCalledWith('/authoring/routes/main-line')
      expect(router.currentRoute.value.path).toBe('/authoring/routes/main-line')
    })

    // The router keeps this page up for the editor path it replaces to, so
    // the page itself has to turn into the created route's editor.
    it('is the created route\'s editor afterwards: nothing to save, deletable, and never created twice', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      await pasteLine(wrapper)
      await wrapper.get('[data-testid="route-name"]').setValue('Main Line')
      await wrapper.get('form').trigger('submit')
      await flushPromises()

      expect(wrapper.find('[data-testid="submit"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="build-line"]').attributes('href')).toBe('/authoring/services/new?route=main-line')
      expect(wrapper.find('[data-testid="route-actions"]').exists()).toBe(true)

      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(createRoute).toHaveBeenCalledTimes(1)
      expect(updateRoute).not.toHaveBeenCalled()
    })

    it('goes back where it was sent from, with the new route picked, when a return path is given', async () => {
      const { wrapper, router } = await mountAt('/authoring/routes/new?return=%2Fauthoring%2Fservices%2Fnew')
      await pasteLine(wrapper)
      await wrapper.get('[data-testid="route-name"]').setValue('Main Line')

      await wrapper.get('form').trigger('submit')
      await flushPromises()

      expect(router.currentRoute.value.path).toBe('/authoring/services/new')
      expect(router.currentRoute.value.query).toEqual({ route: 'main-line' })
    })

    it('keeps a return path\'s own query and ignores one that leaves the site', async () => {
      const back = encodeURIComponent('/authoring/services/northbound-express/edit?tab=stops')
      const { wrapper, router } = await mountAt(`/authoring/routes/new?return=${back}`)
      await pasteLine(wrapper)
      await wrapper.get('[data-testid="route-name"]').setValue('Main Line')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/authoring/services/northbound-express/edit?tab=stops&route=main-line')

      const { wrapper: other, router: otherRouter } = await mountAt('/authoring/routes/new?return=//evil.example')
      await pasteLine(other)
      await other.get('[data-testid="route-name"]').setValue('Main Line')
      await other.get('form').trigger('submit')
      await flushPromises()
      expect(otherRouter.currentRoute.value.path).toBe('/authoring/routes/main-line')
    })

    it('words a refused create as an alert and stays put', async () => {
      vi.mocked(createRoute).mockRejectedValue(new ApiError('POST failed: 500', 500))
      const { wrapper, router } = await mountAt('/authoring/routes/new')
      await pasteLine(wrapper)
      await wrapper.get('[data-testid="route-name"]').setValue('Main Line')

      await wrapper.get('form').trigger('submit')
      await flushPromises()

      expect(wrapper.get('[data-testid="submit-error"]').attributes('role')).toBe('alert')
      expect(wrapper.get('[data-testid="save-status"]').text()).toBe("Couldn't save")
      expect(router.currentRoute.value.path).toBe('/authoring/routes/new')
    })

    it('has no serious or critical accessibility violations with a line imported', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new', undefined, document.body)
      await pasteLine(wrapper)
      expect(await seriousA11yViolations(wrapper)).toEqual([])
      wrapper.unmount()
    })
  })

  describe('drawing on the map', () => {
    const RAIL = 'https://rail.example.net/rail.pmtiles'

    function drawMode(wrapper: Wrapper): string {
      return (wrapper.get('[data-testid="editor-mode"] input:checked').element as HTMLInputElement).value
    }
    async function chooseAdvanced(wrapper: Wrapper) {
      await wrapper.get('[data-testid="editor-mode-option-advanced"]').setValue()
    }

    it('starts following track, ready for the first click, and says what to do as the route grows', async () => {
      tiles.url = RAIL
      const { wrapper } = await mountAt('/authoring/routes/new')
      const hint = () => wrapper.get('[data-testid="mode-hint"]').text()
      expect(drawMode(wrapper)).toBe('easy')
      expect(wrapper.find('[data-testid="rail-unavailable"]').exists()).toBe(false)
      expect(mapStub(wrapper).props('placementArmed')).toBe(true)
      expect(hint()).toBe(ROUTE_START_CUE)
      expect(wrapper.get('[data-testid="save-bar"]').attributes('style')).toContain('display: none')
      // Nothing is drawn yet, so there is nothing to be done with.
      expect(wrapper.find('[data-testid="toggle-draw"]').exists()).toBe(false)

      await pasteLine(wrapper)
      expect(wrapper.find('[data-testid="draw-status"]').exists()).toBe(false)
      await wrapper.get('[data-testid="toggle-draw"]').trigger('click')
      expect(hint()).toBe(ROUTE_CONTINUE_CUE)
    })

    it('gives the map real ground, plain scrolling and zoom buttons', async () => {
      tiles.url = RAIL
      const { wrapper } = await mountAt('/authoring/routes/new')
      expect(mapStub(wrapper).props()).toMatchObject({ terrain: true, flush: true, zoomControl: true })
    })

    it('offers places to start from until there is a route', async () => {
      tiles.url = RAIL
      const { wrapper } = await mountAt('/authoring/routes/new')
      const show = vi.spyOn(editors[0], 'showPlace')
      await wrapper.get('[data-testid="route-starts"] button').trigger('click')
      expect(show).toHaveBeenCalledTimes(1)
      await pasteLine(wrapper)
      expect(wrapper.find('[data-testid="route-starts"]').exists()).toBe(false)
    })

    it('names the route after the towns at its ends, until the author types a name', async () => {
      vi.useFakeTimers()
      try {
        vi.mocked(placeNameAt).mockImplementation(async (lat) => (lat > 37.6 ? 'San Francisco' : 'San Jose'))
        const { wrapper } = await mountAt('/authoring/routes/new')
        const name = () => (wrapper.get('[data-testid="route-name"]').element as HTMLInputElement).value
        await pasteLine(wrapper)
        expect(name()).toBe('')
        await vi.advanceTimersByTimeAsync(NAME_SETTLE_MS)
        expect(name()).toBe('San Francisco to San Jose')
        expect(wrapper.get('[data-testid="submit"]').attributes('disabled')).toBeUndefined()

        await wrapper.get('[data-testid="route-name"]').setValue('Baby Bullet')
        await pasteLine(wrapper, JSON.stringify({ type: 'LineString', coordinates: [...sfToSj].reverse() }))
        await vi.advanceTimersByTimeAsync(NAME_SETTLE_MS)
        expect(name()).toBe('Baby Bullet')
      } finally {
        vi.useRealTimers()
      }
    })

    it('lists the railways a route follows, and the stretches that follow none', async () => {
      tiles.url = RAIL
      const { wrapper } = await mountAt('/authoring/routes/new')
      await pasteLine(wrapper)
      expect(wrapper.find('[data-testid="route-follows"]').exists()).toBe(false)
      editors[0].spans.value = [
        { from: 0, to: 1, provenance: { wayId: 1, state: 'existing' }, names: ['Peninsula Subdivision', 'Coast Subdivision'] },
        { from: 1, to: 2, provenance: 'free' },
      ]
      await flushPromises()
      expect(wrapper.findAll('[data-testid="route-follows"] li').map((li) => li.text())).toEqual([
        'Peninsula Subdivision',
        'Coast Subdivision',
        '1 stretch with no railway',
      ])
    })

    it('draws freely, with no easy mode and the reason given, when no railway tiles are configured', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      expect(wrapper.find('[data-testid="editor-mode"]').exists()).toBe(false)
      const note = wrapper.get('[data-testid="rail-unavailable"]')
      expect(note.text()).toBe("Railway snapping isn't configured here — drawing freely.")
      expect(note.attributes('role')).toBe('status')
      expect(wrapper.find('[data-testid="import-controls"]').exists()).toBe(true)
    })

    it('says what a click does in advanced mode, and Escape finishes drawing', async () => {
      tiles.url = RAIL
      const { wrapper } = await mountAt('/authoring/routes/new')
      await chooseAdvanced(wrapper)
      expect(wrapper.get('[data-testid="mode-hint"]').text()).toBe(ROUTE_FREE_CUE)

      await pasteLine(wrapper)
      await wrapper.get('[data-testid="toggle-draw"]').trigger('click')
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()
      expect(mapStub(wrapper).props('placementArmed')).toBe(false)
      expect(wrapper.get('[data-testid="mode-hint"]').text()).toBe(ROUTE_ADJUST_CUE)
      expect(wrapper.get('[data-testid="toggle-draw"]').text()).toBe('Draw more')

      await wrapper.get('[data-testid="toggle-draw"]').trigger('click')
      expect(mapStub(wrapper).props('placementArmed')).toBe(true)
    })

    it('says which railway the last point snapped to, politely', async () => {
      tiles.url = RAIL
      const { wrapper } = await mountAt('/authoring/routes/new')
      expect(wrapper.find('[data-testid="snap-note"]').exists()).toBe(false)
      editors[0].lastSnap.value = { kind: 'snapped', label: 'Snapped to BNSF Stockton Subdivision' }
      await flushPromises()
      const note = wrapper.get('[data-testid="snap-note"]')
      expect(note.text()).toBe('Snapped to BNSF Stockton Subdivision')
      expect(note.attributes('aria-live')).toBe('polite')
      expect(note.attributes('role')).toBe('status')
    })

    it('says when a span was drawn straight in easy mode, and offers advanced mode', async () => {
      tiles.url = RAIL
      const { wrapper } = await mountAt('/authoring/routes/new')
      editors[0].lastSnap.value = { kind: 'free' }
      await flushPromises()
      const note = wrapper.get('[data-testid="no-railway"]')
      expect(note.text()).toContain('No railway here. Undo it, or carry on from there.')
      expect(note.attributes('aria-live')).toBe('polite')
      expect(wrapper.find('[data-testid="snap-note"]').exists()).toBe(false)

      editors[0].lastSnap.value = { kind: 'free', unjoined: true }
      await flushPromises()
      expect(note.text()).toContain("This railway doesn't join up with the last point, so this part is a straight line.")

      await note.get('[data-testid="switch-advanced"]').trigger('click')
      expect(drawMode(wrapper)).toBe('advanced')
      expect(wrapper.find('[data-testid="no-railway"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="snap-note"]').text()).toBe('Placed a free point.')
    })

    describe('when railway data will not load', () => {
      const DESKTOP_WIDTH = window.innerWidth
      afterEach(() => {
        window.innerWidth = DESKTOP_WIDTH
      })

      interface Overlay { failed: { value: boolean }; reload: () => void }
      function railOverlay(wrapper: Wrapper): Overlay {
        const modules = mapStub(wrapper).props('modules') as Overlay[]
        return modules.find((module) => 'reload' in module)!
      }

      for (const [screen, width] of [['desktop', DESKTOP_WIDTH], ['phone', 390]] as const) {
        it(`says so in place of the hint on a ${screen}, and tries again when asked`, async () => {
          window.innerWidth = width
          tiles.url = RAIL
          const { wrapper } = await mountAt('/authoring/routes/new')
          railOverlay(wrapper).failed.value = true
          await flushPromises()
          const note = wrapper.get('[data-testid="rail-failed"]')
          expect(note.get('span').text()).toBe("Couldn't load railway data.")
          expect(note.attributes()).toMatchObject({ role: 'status', 'aria-live': 'polite' })
          expect(wrapper.find('[data-testid="mode-hint"]').exists()).toBe(false)

          await note.get('[data-testid="rail-retry"]').trigger('click')
          expect(wrapper.find('[data-testid="rail-failed"]').exists()).toBe(false)
          expect(wrapper.find('[data-testid="mode-hint"]').exists()).toBe(true)
        })
      }

      it('says a click was not taken, never that there is no railway, and offers to draw by hand', async () => {
        tiles.url = RAIL
        const { wrapper } = await mountAt('/authoring/routes/new')
        const click = { lng: -122, lat: 37, containerX: 0, containerY: 0, button: 'left', heldKeys: [], isContextMenu: false } as const
        editors[0].lastSnap.value = { kind: 'unloaded', click: { ...click, heldKeys: [] } }
        await flushPromises()
        const note = wrapper.get('[data-testid="rail-failed"]')
        expect(note.get('span').text()).toBe("Couldn't load railway data, so that point wasn't added.")
        expect(wrapper.find('[data-testid="no-railway"]').exists()).toBe(false)

        await note.get('[data-testid="switch-advanced"]').trigger('click')
        expect(drawMode(wrapper)).toBe('advanced')
        expect(wrapper.find('[data-testid="rail-failed"]').exists()).toBe(false)
        expect(wrapper.find('[data-testid="snap-note"]').exists()).toBe(false)
      })

      it('has no serious or critical accessibility violations while saying so', async () => {
        tiles.url = RAIL
        const { wrapper } = await mountAt('/authoring/routes/new', undefined, document.body)
        railOverlay(wrapper).failed.value = true
        await flushPromises()
        expect(await seriousA11yViolations(wrapper)).toEqual([])
        wrapper.unmount()
      })
    })

    it('says it is following the railway while the tiles between two clicks load', async () => {
      tiles.url = RAIL
      const { wrapper } = await mountAt('/authoring/routes/new')
      editors[0].following.value = true
      await flushPromises()
      expect(wrapper.get('[data-testid="rail-following"]').text()).toBe('Following the railway…')
      expect(wrapper.find('[data-testid="mode-hint"]').exists()).toBe(false)
    })

    it('holds validation back while drawing: one point is a start, not a mistake', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      await pasteLine(wrapper, JSON.stringify({ type: 'LineString', coordinates: [sfToSj[0]] }))
      await wrapper.get('[data-testid="toggle-draw"]').trigger('click')
      expect(wrapper.find('[data-testid="validation-error"]').exists()).toBe(false)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()
      expect(wrapper.find('[data-testid="validation-error"]').exists()).toBe(true)
    })

    it('asks for a name once there is a shape and nothing else is missing', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      await pasteLine(wrapper)
      expect(wrapper.get('[data-testid="save-status"]').text()).toBe('Name this route to create it')
      await wrapper.get('[data-testid="route-name"]').setValue('Main Line')
      expect(wrapper.get('[data-testid="save-status"]').text()).toBe('Not created yet')
    })

    it('clears the shape and is ready to draw again', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      expect(wrapper.find('[data-testid="clear-route"]').exists()).toBe(false)
      await pasteLine(wrapper)
      expect(wrapper.get('[data-testid="toggle-draw"]').text()).toBe('Draw more')
      await wrapper.get('[data-testid="clear-route"]').trigger('click')
      expect(wrapper.find('[data-testid="route-stats"]').exists()).toBe(false)
      expect(mapStub(wrapper).props('placementArmed')).toBe(true)
      expect(wrapper.find('[data-testid="clear-route"]').exists()).toBe(false)
    })

    // MapView is stubbed, so nothing calls the editor module's sync: a test
    // does, as the map would on a draft change, to land an edit in the editor.
    async function editorSees(wrapper: Wrapper) {
      editors[0].module.sync(null as never)
      await flushPromises()
      return wrapper
    }

    it('offers Undo once there is an edit to take back, and takes it back', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      const undo = () => wrapper.get('[data-testid="route-undo"]')
      expect(wrapper.find('[data-testid="route-undo"]').exists()).toBe(false)

      await pasteLine(wrapper)
      expect(undo().text()).toBe('Undo')
      expect(undo().attributes('disabled')).toBeDefined()
      await editorSees(wrapper)
      expect(undo().attributes('disabled')).toBeUndefined()

      const spy = vi.spyOn(editors[0], 'undo')
      await undo().trigger('click')
      await flushPromises()
      expect(spy).toHaveBeenCalledTimes(1)
      expect(wrapper.find('[data-testid="route-stats"]').exists()).toBe(false)
      expect(undo().attributes('disabled')).toBeDefined()
    })

    it('has no serious or critical accessibility violations with Undo on offer', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new', undefined, document.body)
      await pasteLine(wrapper)
      await editorSees(wrapper)
      expect(await seriousA11yViolations(wrapper)).toEqual([])
      wrapper.unmount()
    })

    it('shows what simplifying will do to the count, and sends every point once it is turned off', async () => {
      const metres = (m: number) => m / 111_195
      const east = (km: number): [number, number] => [-120 + (km / 111.195) / Math.cos((37 * Math.PI) / 180), 37]
      const wobbly = [east(0), [east(1)[0], 37 + metres(4)], [east(2)[0], 37 - metres(6)], east(3), east(4)]
      const { wrapper } = await mountAt('/authoring/routes/new')
      await pasteLine(wrapper, JSON.stringify({ type: 'LineString', coordinates: wobbly }))
      await wrapper.get('[data-testid="route-name"]').setValue('Valley')
      expect(wrapper.get('[data-testid="simplify-note"]').text()).toBe('5 points → 2 points on save')

      await wrapper.get('[data-testid="simplify-on-save"]').setValue(false)
      expect(wrapper.find('[data-testid="simplify-note"]').exists()).toBe(false)

      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(vi.mocked(createRoute).mock.calls[0][0].coordinates).toHaveLength(5)
    })

    it('shows a route that lines are built on without any way to draw', async () => {
      tiles.url = RAIL
      vi.mocked(fetchMyRoute).mockResolvedValue(owned({ dependents: { services: 1, user_services: 0, segments: 0 } }))
      const { wrapper } = await mountAt('/authoring/routes/main-line', 'main-line')
      expect(wrapper.find('[data-testid="editor-mode"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="toggle-draw"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="clear-route"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="route-undo"]').exists()).toBe(false)
      expect(editors[0].canUndo.value).toBe(false)
      expect(wrapper.find('[data-testid="simplify-on-save"]').exists()).toBe(false)
      expect(mapStub(wrapper).props('placementArmed')).toBe(false)
      expect(mapStub(wrapper).props('modules')).toHaveLength(3)
      editors[0].start()
      await flushPromises()
      expect(mapStub(wrapper).props('placementArmed')).toBe(false)
    })

    it('has no serious or critical accessibility violations while drawing in easy mode', async () => {
      tiles.url = RAIL
      const { wrapper } = await mountAt('/authoring/routes/new', undefined, document.body)
      editors[0].lastSnap.value = { kind: 'free' }
      await flushPromises()
      expect(await seriousA11yViolations(wrapper)).toEqual([])
      wrapper.unmount()
    })
  })

  describe('on a phone', () => {
    const DESKTOP_WIDTH = window.innerWidth

    beforeEach(() => {
      tiles.url = 'https://rail.example.net/rail.pmtiles'
      window.innerWidth = 390
    })
    afterEach(() => {
      window.innerWidth = DESKTOP_WIDTH
    })

    const panelIsTall = (wrapper: Wrapper) =>
      wrapper.get('[data-testid="phone-panel-toggle"]').attributes('aria-expanded') === 'true'

    it('is a phone map page that opens on the map, ready for the first tap', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      expect(wrapper.get('h1').text()).toBe('New route')
      expect(wrapper.findAll('[role="tab"]').map((tab) => tab.text())).toEqual(['Route', 'Options'])
      expect(panelIsTall(wrapper)).toBe(false)
      expect(wrapper.get('[data-testid="mode-hint"]').text()).toBe(ROUTE_START_CUE)
    })

    it('makes room to read once drawing is done, and for the map when it goes on', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      await pasteLine(wrapper)
      expect(panelIsTall(wrapper)).toBe(true)
      expect(wrapper.find('[data-testid="route-undo"]').exists()).toBe(false)
      await wrapper.get('[data-testid="toggle-draw"]').trigger('click')
      expect(panelIsTall(wrapper)).toBe(false)
      expect(wrapper.get('[data-testid="toggle-draw"]').text()).toBe('Done')
      expect(wrapper.find('[data-testid="route-undo"]').exists()).toBe(true)
    })

    it('creates the route, then offers to build a line on it', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new')
      await pasteLine(wrapper)
      await wrapper.get('[data-testid="route-name"]').setValue('Main Line')
      expect(wrapper.get('h1').text()).toBe('Main Line')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(createRoute).toHaveBeenCalledTimes(1)
      expect(wrapper.get('[data-testid="build-line"]').attributes('href')).toBe('/authoring/services/new?route=main-line')
    })

    it('has no serious or critical accessibility violations', async () => {
      const { wrapper } = await mountAt('/authoring/routes/new', undefined, document.body)
      expect(await seriousA11yViolations(wrapper)).toEqual([])
      await pasteLine(wrapper)
      expect(await seriousA11yViolations(wrapper)).toEqual([])
      wrapper.unmount()
    })
  })

  describe('editing a route', () => {
    it('shows a skeleton, not loading copy, while the route loads', async () => {
      vi.mocked(fetchMyRoute).mockReturnValue(new Promise(() => {}))
      const { wrapper } = await mountAt('/authoring/routes/main-line', 'main-line')
      const region = busyRegion(wrapper, 'route-loading')
      expect(visibleText(region)).toBe('')
    })

    it('fills the form from the route and names the page and the trail after it', async () => {
      const { wrapper } = await mountAt('/authoring/routes/main-line', 'main-line')
      expect(fetchMyRoute).toHaveBeenCalledWith('main-line')
      expect(wrapper.get('h1').text()).toBe('Edit route')
      expect(breadcrumbTrail(wrapper)).toEqual([
        ['My authoring', '/authoring'],
        ['Edit route', null],
      ])
      expect(document.title).toBe('Edit Main Line · Sparks Effect')
      expect((wrapper.get('[data-testid="route-name"]').element as HTMLInputElement).value).toBe('Main Line')
      expect((wrapper.get('[data-testid="route-description"]').element as HTMLTextAreaElement).value).toBe('The spine')
      expect(wrapper.get('[data-testid="route-points"]').text()).toBe('2 points')
      expect(wrapper.get('[data-testid="save-status"]').text()).toBe('Saved')
      expect(wrapper.find('[data-testid="submit"]').exists()).toBe(false)
      // Opened to look at or rename as often as to redraw, so a click on the
      // map does nothing until it is asked to.
      expect(mapStub(wrapper).props('placementArmed')).toBe(false)
    })

    it('says when no route of mine matches', async () => {
      vi.mocked(fetchMyRoute).mockRejectedValue(new ApiError('not found', 404))
      const { wrapper } = await mountAt('/authoring/routes/nope', 'nope')
      expect(wrapper.get('[data-testid="route-not-found"]').text()).toContain('No route of yours matches "nope".')
      expect(wrapper.find('form').exists()).toBe(false)
    })

    it('reports a load that failed for another reason', async () => {
      vi.mocked(fetchMyRoute).mockRejectedValue(new Error('boom'))
      const { wrapper } = await mountAt('/authoring/routes/main-line', 'main-line')
      expect(wrapper.get('[data-testid="route-error"]').attributes('role')).toBe('alert')
    })

    it('saves a rename with a PUT, toasts, and stays on the editor', async () => {
      const { wrapper, router } = await mountAt('/authoring/routes/main-line', 'main-line')
      await wrapper.get('[data-testid="route-name"]').setValue('Spine')
      expect(wrapper.get('[data-testid="save-status"]').text()).toBe('Unsaved changes')
      vi.mocked(updateRoute).mockResolvedValue({ ...stubRoute, name: 'Spine' })

      await wrapper.get('form').trigger('submit')
      await flushPromises()

      expect(updateRoute).toHaveBeenCalledWith('main-line', expect.objectContaining({ properties: expect.objectContaining({ name: 'Spine' }) }))
      expect(hosts.toasts()).toEqual(['Changes saved'])
      expect(router.currentRoute.value.path).toBe('/authoring/routes/main-line')
      expect(wrapper.get('[data-testid="save-status"]').text()).toBe('Saved')
    })

    it('locks the shape, with the reason, while lines are built on it', async () => {
      vi.mocked(fetchMyRoute).mockResolvedValue(owned({ dependents: { services: 0, user_services: 2, segments: 0 } }))
      const { wrapper } = await mountAt('/authoring/routes/main-line', 'main-line')
      expect(wrapper.get('[data-testid="geometry-locked"]').text()).toBe(
        "Used by 2 lines — the shape can't change while lines are built on it. Name and details can.",
      )
      expect(wrapper.get('[data-testid="route-file"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get('[data-testid="route-geojson-text"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get('[data-testid="import-geojson"]').attributes('disabled')).toBeDefined()
      expect(wrapper.get('[data-testid="route-name"]').attributes('disabled')).toBeUndefined()
    })

    it('leaves the shape editable when the API did not say whether it is in use', async () => {
      vi.mocked(fetchMyRoute).mockResolvedValue(owned({ dependents: undefined }))
      const { wrapper } = await mountAt('/authoring/routes/main-line', 'main-line')
      expect(wrapper.find('[data-testid="geometry-locked"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="route-file"]').attributes('disabled')).toBeUndefined()
    })

    it('words a 409 route_in_use from the API as an alert', async () => {
      vi.mocked(updateRoute).mockRejectedValue(
        new ApiError('PUT failed: 409', 409, 'route_in_use', { services: 1, user_services: 0, segments: 0 }),
      )
      const { wrapper } = await mountAt('/authoring/routes/main-line', 'main-line')
      await wrapper.get('[data-testid="route-name"]').setValue('Spine')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(wrapper.get('[data-testid="submit-error"]').text()).toBe('Used by 1 line. Move it to another route first.')
    })

    it('offers deletion behind More, asks first, and goes to My authoring once done', async () => {
      const { settle } = useConfirmHost()
      const { wrapper, router } = await mountAt('/authoring/routes/main-line', 'main-line')
      const menu = wrapper.get('[data-testid="route-actions"]')
      expect(menu.get('[data-testid="delete-route"]').text()).toBe('Delete route')

      await menu.get('[data-testid="delete-route"]').trigger('click')
      await flushPromises()
      expect(hosts.dialog().text()).toContain("Delete 'Main Line'?")
      settle(true)
      await flushPromises()

      expect(deleteRoute).toHaveBeenCalledWith('main-line')
      expect(router.currentRoute.value.path).toBe('/authoring')
    })

    it('has no serious or critical accessibility violations', async () => {
      const { wrapper } = await mountAt('/authoring/routes/main-line', 'main-line', document.body)
      expect(await seriousA11yViolations(wrapper)).toEqual([])
      wrapper.unmount()
    })
  })
})
