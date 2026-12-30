import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { FullscreenControl, Map } from 'maplibre-gl'
import MapView from './MapView.vue'
import { MAP_LOAD_TIMEOUT_MS } from './mapLoad'
import { configureErrorSink, type ErrorReport } from '../errorReporting'
import { seriousA11yViolations } from '../test/axe'
import {
  ISOCHRONE_SOURCE_ID,
  ISOCHRONE_ORIGIN_LAYER_ID,
  ISOCHRONE_LAYER_ID,
  ISOCHRONE_HIGHLIGHT_LAYER_ID,
  ISOCHRONE_HIGHLIGHT_OUTLINE_LAYER_ID,
  isochroneHighlightData,
  flattenEgress,
} from '../composables/useIsochroneLayer'
import {
  PROGRESS_CAP_HIT_LAYER_ID,
  ROUTE_LINE_LAYER_ID,
  ROUTE_SOURCE_ID,
  STATION_DOTS_LAYER_ID,
  STATION_DOT_DEFAULT_COLOR,
  STATION_SOURCE_ID,
  routeBoundsCorners,
} from '../composables/useRouteLayer'
import {
  RAW_STOP_LAYER_ID,
  RAW_STOP_SOURCE_ID,
  SNAPPED_STOP_SOURCE_ID,
  LEADER_SOURCE_ID,
} from '../composables/useStopPreviewLayer'
import { RAIL_SOURCE_ID } from '../composables/railLayerIds'
import type { StopPreviewPair } from '../composables/useStopPreviewLayer'
import {
  ORIGIN_WALK_LAYER_ID,
  ORIGIN_WALK_SOURCE_ID,
} from '../composables/useOriginWalkLayer'
import { THEME_TOKEN_FALLBACKS } from '../themeTokens'
import { ISOCHRONE_BOUNDS_CORNERS, ISOCHRONE_CENTER } from '../fixtures/isochrone'
import { staticIsochroneResponse } from '../test/sampleIsochrone'
import type { ChainResponse, StarterWalk } from '../fixtures/isochrone'
import type { Route, Station } from '../api/scenarios'
import type { MapModule } from '../composables/mapLifecycle'

const mockSetData = vi.fn()

const {
  mockAddSource,
  mockAddLayer,
  mockFitBounds,
  mockFlyTo,
  mockOn,
  mockRemove,
  mockResize,
  mockGetSource,
  mockSetLngLat,
  mockMarkerAddTo,
  mockMarkerRemove,
  mockAddControl,
  mockCanvas,
  mockGetCanvas,
  mockDoubleClickZoomEnable,
  mockDoubleClickZoomDisable,
  mockOnce,
  mockOff,
  mockGetLayer,
  mockQueryRenderedFeatures,
  mockSetPaintProperty,
  mockSetFilter,
  mockPopupSetLngLat,
  mockPopupSetDOMContent,
  mockPopupAddTo,
  mockPopupRemove,
  mockGetZoom,
  mockGetCenter,
  mockSetStyle,
} = vi.hoisted(() => {
  const canvas = { style: { cursor: '' } }
  return {
    mockAddSource: vi.fn(),
    mockAddLayer: vi.fn(),
    mockFitBounds: vi.fn(),
    mockFlyTo: vi.fn(),
    mockOn: vi.fn(),
    mockRemove: vi.fn(),
    mockResize: vi.fn(),
    mockGetSource: vi.fn(),
    mockSetLngLat: vi.fn(),
    mockMarkerAddTo: vi.fn(),
    mockMarkerRemove: vi.fn(),
    mockAddControl: vi.fn(),
    mockCanvas: canvas,
    mockGetCanvas: vi.fn(() => canvas),
    mockDoubleClickZoomEnable: vi.fn(),
    mockDoubleClickZoomDisable: vi.fn(),
    mockOnce: vi.fn(),
    mockOff: vi.fn(),
    mockGetLayer: vi.fn(),
    mockQueryRenderedFeatures: vi.fn(),
    mockSetPaintProperty: vi.fn(),
    mockSetFilter: vi.fn(),
    mockPopupSetLngLat: vi.fn(),
    mockPopupSetDOMContent: vi.fn(),
    mockPopupAddTo: vi.fn(),
    mockPopupRemove: vi.fn(),
    mockGetZoom: vi.fn(() => 7),
    mockGetCenter: vi.fn(() => 'LngLat(-122, 37)'),
    mockSetStyle: vi.fn(),
  }
})

let notifyResize: () => void = () => {}

class ResizeObserverStub {
  constructor(callback: () => void) {
    notifyResize = callback
  }
  observe = vi.fn()
  disconnect = vi.fn()
  unobserve = vi.fn()
}


vi.mock('maplibre-gl', () => ({
  setWorkerUrl: vi.fn(),
  Map: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    this['addSource'] = mockAddSource
    this['addLayer'] = mockAddLayer
    this['fitBounds'] = mockFitBounds
    this['flyTo'] = mockFlyTo
    this['on'] = mockOn
    this['remove'] = mockRemove
    this['resize'] = mockResize
    this['getSource'] = mockGetSource
    this['addControl'] = mockAddControl
    this['getCanvas'] = mockGetCanvas
    this['once'] = mockOnce
    this['off'] = mockOff
    this['getLayer'] = mockGetLayer
    this['queryRenderedFeatures'] = mockQueryRenderedFeatures
    this['setPaintProperty'] = mockSetPaintProperty
    this['setFilter'] = mockSetFilter
    this['getZoom'] = mockGetZoom
    this['getCenter'] = mockGetCenter
    this['touchZoomRotate'] = { disableRotation: vi.fn() }
    this['keyboard'] = { disableRotation: vi.fn() }
    this['setStyle'] = mockSetStyle
    this['doubleClickZoom'] = {
      enable: mockDoubleClickZoomEnable,
      disable: mockDoubleClickZoomDisable,
    }
  }),
  Marker: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    this['setLngLat'] = mockSetLngLat
    this['addTo'] = mockMarkerAddTo
    this['remove'] = mockMarkerRemove
  }),
  Popup: vi.fn().mockImplementation(function (this: Record<string, unknown>) {
    this['setLngLat'] = mockPopupSetLngLat
    this['setDOMContent'] = mockPopupSetDOMContent
    this['addTo'] = mockPopupAddTo
    this['remove'] = mockPopupRemove
  }),
  FullscreenControl: vi.fn(),
}))

const stubRoute: Route = {
  id: 'r1',
  scenario_id: 's1',
  name: 'Main Line',
  mode: 'hsr',
  geometry: { type: 'LineString', coordinates: [[-122.4, 37.7], [-121.9, 37.3]] },
  bidirectional: true,
}

const stubStation: Station = {
  id: 'st1',
  scenario_id: 's1',
  slug: 'sf',
  name: 'San Francisco',
  location: { type: 'Point', coordinates: [-122.4194, 37.7749] },
  platform_height: '0',
}

const routedToStub: StarterWalk = {
  station_slug: 'sf',
  geometry: {
    type: 'LineString',
    coordinates: [
      [-121.9008, 37.4003],
      [-122.0142, 37.5511],
      [-122.4188, 37.7742],
    ],
  },
}

function chainWith(
  stations: ChainResponse['metadata']['reachable_stations'],
  starterWalk?: StarterWalk,
  mode = 'walk',
): ChainResponse {
  return {
    type: 'FeatureCollection',
    features: [],
    metadata: {
      reachable_stations: stations,
      origin_budget_mins: 90,
      compile_job_id: 'compile-1',
      mode,
      wait_model: 'none',
      origin_iso_available: true,
      ...(starterWalk ? { starter_walk: starterWalk } : {}),
    },
  }
}

const walkedToStub = chainWith(
  [
    { station_slug: 'sf', access_mins: 22, remaining_mins: 60 },
    { station_slug: 'gilroy', access_mins: 40, remaining_mins: 20, via_service: 'svc1' },
  ],
  routedToStub,
)

const defaultProps = { isochroneData: null, loading: false, routes: [], stations: [], label: 'Map' }

const stubRouteCorners = routeBoundsCorners([stubRoute]) as [[number, number], [number, number]]

async function triggerMapLoad() {
  const call = mockOn.mock.calls.find((args: unknown[]) => args[0] === 'load')
  const cb = call?.[1]
  if (typeof cb === 'function') await cb()
}

function fireMapEvent(type: string, event: unknown) {
  const call = mockOn.mock.calls.find(
    (args: unknown[]) => args[0] === type && typeof args[1] === 'function',
  )
  const cb = call?.[1] as ((e: unknown) => void) | undefined
  cb?.(event)
}

function fireLayerEvent(type: string, layer: string, event: unknown) {
  const call = mockOn.mock.calls.find((args: unknown[]) => args[0] === type && args[1] === layer)
  const cb = call?.[2] as ((e: unknown) => void) | undefined
  cb?.(event)
}

function clickEventAt(lat: number, lng: number) {
  return { lngLat: { lat, lng }, point: { x: 10, y: 10 } }
}

describe('MapView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('ResizeObserver', ResizeObserverStub)
    notifyResize = () => {}
    mockGetSource.mockReturnValue(null)
    mockSetLngLat.mockReturnValue({ addTo: mockMarkerAddTo })
    mockGetCanvas.mockReturnValue(mockCanvas)
    mockCanvas.style.cursor = ''
    mockGetLayer.mockReturnValue(undefined)
    mockQueryRenderedFeatures.mockReturnValue([])
    mockPopupSetLngLat.mockReturnValue({ setDOMContent: mockPopupSetDOMContent })
    mockPopupSetDOMContent.mockReturnValue({ addTo: mockPopupAddTo })
  })

  it('is a region a screen reader can find by name', () => {
    const wrapper = mount(MapView, { props: defaultProps })
    const region = wrapper.get('[role="region"]')
    expect(region.element).toBe(wrapper.element)
    expect(region.attributes('aria-label')).toBe('Map')
  })

  it('takes the name its page gives it', () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, label: 'Travel zone map' } })
    expect(wrapper.get('[role="region"]').attributes('aria-label')).toBe('Travel zone map')
  })

  it('is a framed card with room for a stacked page by default', () => {
    const wrapper = mount(MapView, { props: defaultProps })
    expect(wrapper.classes()).toEqual(expect.arrayContaining(['border', 'min-h-[70vh]']))
  })

  it('fills its box edge to edge when a phone page asks for it flush', () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, flush: true } })
    expect(wrapper.classes()).not.toEqual(expect.arrayContaining(['border']))
    expect(wrapper.classes()).not.toEqual(expect.arrayContaining(['min-h-[70vh]']))
    expect(wrapper.find('[class*="min-h-[70vh]"]').exists()).toBe(false)
  })

  it('has no serious or critical accessibility violations with a splash zone drawn', async () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, isochroneData: staticIsochroneResponse }, attachTo: document.body })
    await triggerMapLoad()
    expect(await seriousA11yViolations(wrapper)).toEqual([])
    wrapper.unmount()
  })

  it('does not add isochrone source or layer on load when no isochroneData prop is provided', async () => {
    mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    expect(mockAddSource).not.toHaveBeenCalledWith(ISOCHRONE_SOURCE_ID, expect.anything())
    expect(mockAddLayer).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: ISOCHRONE_LAYER_ID }),
    )
  })

  it('adds the isochrone source and layer when isochroneData prop is provided at mount time', async () => {
    mount(MapView, { props: { ...defaultProps, isochroneData: staticIsochroneResponse } })
    await triggerMapLoad()
    expect(mockAddSource).toHaveBeenCalledWith(ISOCHRONE_SOURCE_ID, {
      type: 'geojson',
      data: flattenEgress(staticIsochroneResponse),
    })
    expect(mockAddLayer).toHaveBeenCalledWith(
      expect.objectContaining({ id: ISOCHRONE_LAYER_ID, type: 'fill', source: ISOCHRONE_SOURCE_ID }),
    )
  })

  it('adds the isochrone source when the first plot arrives after the map has loaded', async () => {
    const wrapper = mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    await wrapper.setProps({ isochroneData: staticIsochroneResponse })
    expect(mockAddSource).toHaveBeenCalledWith(ISOCHRONE_SOURCE_ID, {
      type: 'geojson',
      data: flattenEgress(staticIsochroneResponse),
    })
  })

  // Rewriting the one source is what keeps the fill from flashing between
  // plots, so a second plot must not re-add it.
  it('rewrites the existing source when a second plot arrives, without re-adding it', async () => {
    mockGetSource.mockReturnValue({ setData: mockSetData })
    const wrapper = mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    await wrapper.setProps({ isochroneData: staticIsochroneResponse })

    const secondPlot = { ...staticIsochroneResponse, features: [] }
    await wrapper.setProps({ isochroneData: secondPlot })

    expect(mockSetData).toHaveBeenCalledWith(secondPlot)
    const isochroneAdds = mockAddSource.mock.calls.filter(
      (args: unknown[]) => args[0] === ISOCHRONE_SOURCE_ID,
    )
    expect(isochroneAdds).toHaveLength(1)
  })

  it('fits the map to the isochrone frame when isochroneData arrives after load', async () => {
    const wrapper = mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    mockFitBounds.mockClear()

    await wrapper.setProps({ isochroneData: staticIsochroneResponse })

    expect(mockFitBounds).toHaveBeenCalledWith(
      ISOCHRONE_BOUNDS_CORNERS,
      expect.objectContaining({
        padding: expect.objectContaining({ top: 56, bottom: 112, left: 56, right: 56 }),
      }),
    )
  })

  // SPA-462: an embed can be 300px tall, less than the site's fixed padding.
  it('fits a small frame with padding to match it, rather than the site’s', async () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(320)
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
    try {
      const wrapper = mount(MapView, { props: defaultProps })
      await triggerMapLoad()
      mockFitBounds.mockClear()

      await wrapper.setProps({ isochroneData: staticIsochroneResponse })

      expect(mockFitBounds).toHaveBeenCalledWith(
        ISOCHRONE_BOUNDS_CORNERS,
        expect.objectContaining({ padding: { top: 30, bottom: 60, left: 48, right: 48 } }),
      )
    } finally {
      width.mockRestore()
      height.mockRestore()
    }
  })

  // SPA-320. A contour denoising split into pieces comes back as a MultiPolygon,
  // and the bounds walk used to read it a ring at a time and produce NaN corners
  // — which fitBounds rejects by throwing, out through this watcher, leaving the
  // camera wherever the rider had left it while the split contour drew fine.
  it('fits the map to a plot whose contour came back in several pieces', async () => {
    const wrapper = mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    mockFitBounds.mockClear()

    const split = {
      ...staticIsochroneResponse,
      features: [
        {
          type: 'Feature',
          properties: { source: 'origin' },
          geometry: {
            type: 'MultiPolygon',
            coordinates: [
              [[[-118.2, 34.6], [-118.1, 34.6], [-118.1, 34.7], [-118.2, 34.6]]],
              [[[-118.5, 34.4], [-118.4, 34.4], [-118.4, 34.45], [-118.5, 34.4]]],
            ],
          },
        },
      ],
    } as unknown as ChainResponse

    await wrapper.setProps({ isochroneData: split })

    expect(mockFitBounds).toHaveBeenCalledTimes(1)
    const corners = mockFitBounds.mock.calls[0][0] as [[number, number], [number, number]]
    expect(corners.flat().every(Number.isFinite)).toBe(true)
  })

  it('leaves the camera alone rather than throwing when a plot carries no readable corner', async () => {
    const wrapper = mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    mockFitBounds.mockClear()

    const unreadable = {
      ...staticIsochroneResponse,
      features: [
        {
          type: 'Feature',
          properties: { source: 'origin' },
          geometry: { type: 'Polygon', coordinates: [[]] },
        },
      ],
    } as unknown as ChainResponse

    await expect(wrapper.setProps({ isochroneData: unreadable })).resolves.not.toThrow()
    expect(mockFitBounds).not.toHaveBeenCalled()
  })

  it('fits the map to the isochrone frame after an origin snap when isochrone is generated', async () => {
    const wrapper = mount(MapView, {
      props: { ...defaultProps, origin: { lat: 34.05, lng: -118.25 } },
    })
    await triggerMapLoad()
    mockFitBounds.mockClear()
    mockFlyTo.mockClear()

    await wrapper.setProps({ isochroneData: staticIsochroneResponse })

    expect(mockFitBounds).toHaveBeenCalledWith(
      ISOCHRONE_BOUNDS_CORNERS,
      expect.objectContaining({
        padding: expect.objectContaining({ top: 56, bottom: 112, left: 56, right: 56 }),
      }),
    )
  })

  it('adds isochrone source via useIsochroneLayer when prop updates and source does not yet exist', async () => {
    mockGetSource.mockReturnValue(null)
    const wrapper = mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    await wrapper.setProps({ isochroneData: staticIsochroneResponse })
    expect(mockAddSource).toHaveBeenCalledWith(ISOCHRONE_SOURCE_ID, {
      type: 'geojson',
      data: flattenEgress(staticIsochroneResponse),
    })
    expect(mockAddLayer).toHaveBeenCalledWith(
      expect.objectContaining({ id: ISOCHRONE_LAYER_ID }),
    )
  })

  it('does not register source or layer before the load event fires', () => {
    mount(MapView, { props: defaultProps })
    expect(mockAddSource).not.toHaveBeenCalled()
    expect(mockAddLayer).not.toHaveBeenCalled()
  })

  it('covers the frame with a busy skeleton until the map has loaded', async () => {
    const wrapper = mount(MapView, { props: defaultProps })
    expect(wrapper.get('[data-testid="map-skeleton"]').attributes('aria-busy')).toBe('true')
    await triggerMapLoad()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="map-skeleton"]').exists()).toBe(false)
  })

  // SPA-492: a map without hardware acceleration redraws in seconds a frame.
  describe('drawing load', () => {
    afterEach(() => {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    })

    it('draws at no more than twice the CSS pixels on a 3× screen', () => {
      vi.stubGlobal('devicePixelRatio', 3)
      mount(MapView, { props: defaultProps })
      expect(vi.mocked(Map)).toHaveBeenCalledWith(expect.objectContaining({ pixelRatio: 2 }))
    })

    it('draws at the screen density below 2×', () => {
      vi.stubGlobal('devicePixelRatio', 1.5)
      mount(MapView, { props: defaultProps })
      expect(vi.mocked(Map)).toHaveBeenCalledWith(expect.objectContaining({ pixelRatio: 1.5 }))
    })

    it('resizes the map once for several size changes within one frame', async () => {
      const frames: FrameRequestCallback[] = []
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390)
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
      mount(MapView, { props: defaultProps })
      await triggerMapLoad()
      mockResize.mockClear()

      notifyResize()
      notifyResize()
      notifyResize()
      expect(mockResize).not.toHaveBeenCalled()

      frames.splice(0).forEach((cb) => cb(0))
      expect(mockResize).toHaveBeenCalledTimes(1)

      notifyResize()
      frames.splice(0).forEach((cb) => cb(0))
      expect(mockResize).toHaveBeenCalledTimes(2)
    })
  })

  // SPA-488: without WebGL2 maplibre throws from the Map constructor, and a
  // style it cannot fetch only ever says so as an `error` event. Either way the
  // skeleton used to shimmer forever with nothing said about why.
  describe('a map that cannot start', () => {
    let reports: ErrorReport[]

    beforeEach(() => {
      reports = []
      configureErrorSink((report) => reports.push(report))
    })

    afterEach(() => {
      configureErrorSink(() => {})
      vi.useRealTimers()
    })

    it('says the browser cannot draw it when the Map constructor throws', async () => {
      vi.mocked(Map).mockImplementationOnce(function () {
        throw new Error('WebGL2 is required to display this map')
      })
      const wrapper = mount(MapView, { props: defaultProps })
      await wrapper.vm.$nextTick()

      expect(wrapper.find('[data-testid="map-skeleton"]').exists()).toBe(false)
      expect(wrapper.get('[role="status"]').text()).toContain("This browser can't draw the map.")
      expect(reports).toHaveLength(1)
      expect(reports[0].context).toMatchObject({ map_failure: 'no-webgl' })
      expect(mockOn).not.toHaveBeenCalled()
      expect(wrapper.find('[aria-label="Travel zone color key"]').exists()).toBe(false)
    })

    it('says the map could not load when an error arrives before load', async () => {
      const wrapper = mount(MapView, { props: defaultProps })
      fireMapEvent('error', { error: new Error('Failed to fetch style') })
      await wrapper.vm.$nextTick()

      expect(wrapper.find('[data-testid="map-skeleton"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="map-failed"]').text()).toContain("The map couldn't load.")
      expect(reports).toHaveLength(1)
      expect(reports[0].context).toMatchObject({ map_failure: 'style' })
    })

    it('reports a run of errors before load once', async () => {
      const wrapper = mount(MapView, { props: defaultProps })
      fireMapEvent('error', { error: new Error('Failed to fetch style') })
      fireMapEvent('error', { error: new Error('Failed to fetch tile') })
      await wrapper.vm.$nextTick()

      expect(reports).toHaveLength(1)
    })

    it('says the map could not load when it has not loaded within the timeout', async () => {
      vi.useFakeTimers()
      const wrapper = mount(MapView, { props: defaultProps })
      vi.advanceTimersByTime(MAP_LOAD_TIMEOUT_MS - 1)
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="map-failed"]').exists()).toBe(false)

      vi.advanceTimersByTime(1)
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="map-failed"]').text()).toContain("The map couldn't load.")
      expect(reports[0].context).toMatchObject({ map_failure: 'timeout' })
    })

    it('waits for a background tab to be looked at before timing it out', async () => {
      vi.useFakeTimers()
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      const wrapper = mount(MapView, { props: defaultProps })
      vi.advanceTimersByTime(MAP_LOAD_TIMEOUT_MS * 3)
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="map-failed"]').exists()).toBe(false)

      visibility.mockReturnValue('visible')
      vi.advanceTimersByTime(MAP_LOAD_TIMEOUT_MS)
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="map-failed"]').exists()).toBe(true)
      visibility.mockRestore()
    })

    it('does not time out a map that has loaded', async () => {
      vi.useFakeTimers()
      const wrapper = mount(MapView, { props: defaultProps })
      await triggerMapLoad()
      vi.advanceTimersByTime(MAP_LOAD_TIMEOUT_MS)
      await wrapper.vm.$nextTick()

      expect(wrapper.find('[data-testid="map-failed"]').exists()).toBe(false)
      expect(reports).toEqual([])
    })

    it('keeps drawing through errors after load, and reports each source that failed once', async () => {
      const wrapper = mount(MapView, { props: defaultProps })
      await triggerMapLoad()
      for (let tile = 0; tile < 20; tile++) {
        fireMapEvent('error', { error: new Error(`tile ${tile}`), sourceId: 'openmaptiles' })
        fireMapEvent('error', { error: new Error(`railway tile ${tile}`), sourceId: RAIL_SOURCE_ID })
      }
      fireMapEvent('error', { error: new Error('glyphs') })
      await wrapper.vm.$nextTick()

      expect(wrapper.find('[data-testid="map-failed"]').exists()).toBe(false)
      expect(reports.map(({ error, context }) => [(error as Error).message, context])).toEqual([
        ['tile 0', { data_failure: 'map', map_source: 'openmaptiles' }],
        ['railway tile 0', { data_failure: 'railway', map_source: RAIL_SOURCE_ID }],
        ['glyphs', { data_failure: 'map', map_source: 'style' }],
      ])
    })

    it('draws the map after all if a slow one loads after giving up on it', async () => {
      vi.useFakeTimers()
      const wrapper = mount(MapView, { props: defaultProps })
      vi.advanceTimersByTime(MAP_LOAD_TIMEOUT_MS)
      await triggerMapLoad()
      await wrapper.vm.$nextTick()

      expect(wrapper.find('[data-testid="map-failed"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="map-skeleton"]').exists()).toBe(false)
    })

    it('adds what the page can still do without the map', async () => {
      vi.mocked(Map).mockImplementationOnce(function () {
        throw new Error('WebGL2 is required to display this map')
      })
      const wrapper = mount(MapView, {
        props: { ...defaultProps, withoutMap: 'You can still plot a travel zone and read the results.' },
      })
      await wrapper.vm.$nextTick()

      expect(wrapper.get('[data-testid="map-failed"]').text()).toBe(
        "This browser can't draw the map. You can still plot a travel zone and read the results.",
      )
    })

    it('has no serious or critical accessibility violations while saying so', async () => {
      vi.mocked(Map).mockImplementationOnce(function () {
        throw new Error('WebGL2 is required to display this map')
      })
      const wrapper = mount(MapView, { props: defaultProps, attachTo: document.body })
      await wrapper.vm.$nextTick()
      expect(await seriousA11yViolations(wrapper)).toEqual([])
      wrapper.unmount()
    })
  })

  it('shows the loading overlay when loading prop is true', () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, loading: true } })
    expect(wrapper.find('[data-testid="map-loading"]').exists()).toBe(true)
  })

  // SPA-467: the overlay is the one place the wait is told, so it says what
  // the page hands it — where the visitor is in the queue — and a screen reader
  // hears the whole sentence again only when the sentence changes.
  it('shows the wait message it is handed in the loading overlay', () => {
    const wrapper = mount(MapView, {
      props: { ...defaultProps, loading: true, loadingMessage: 'Waiting — 2 ahead of you' },
    })
    expect(wrapper.get('[data-testid="map-loading"]').text()).toBe('Waiting — 2 ahead of you')
  })

  it('says Waiting… when no message is handed to it', () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, loading: true } })
    expect(wrapper.get('[data-testid="map-loading"]').text()).toBe('Waiting…')
  })

  it('announces the wait message politely and as a whole', () => {
    const wrapper = mount(MapView, {
      props: { ...defaultProps, loading: true, loadingMessage: 'Plotting…' },
    })
    const overlay = wrapper.get('[data-testid="map-loading"]')
    expect(overlay.attributes('aria-live')).toBe('polite')
    expect(overlay.attributes('aria-atomic')).toBe('true')
    // A fixed label would be read in place of the message it is meant to carry.
    expect(overlay.attributes('aria-label')).toBeUndefined()
  })

  it('hides the loading overlay when loading prop is false', () => {
    const wrapper = mount(MapView, { props: defaultProps })
    expect(wrapper.find('[data-testid="map-loading"]').exists()).toBe(false)
  })

  it('adds route and station layers when routes prop is non-empty at map load time', async () => {
    mount(MapView, { props: { ...defaultProps, routes: [stubRoute], stations: [stubStation] } })
    await triggerMapLoad()
    expect(mockAddSource).toHaveBeenCalledWith(
      ROUTE_SOURCE_ID,
      expect.objectContaining({ type: 'geojson' }),
    )
    expect(mockAddLayer).toHaveBeenCalledWith(
      expect.objectContaining({ id: ROUTE_LINE_LAYER_ID, type: 'line', source: ROUTE_SOURCE_ID }),
    )
    expect(mockAddSource).toHaveBeenCalledWith(
      STATION_SOURCE_ID,
      expect.objectContaining({ type: 'geojson' }),
    )
    expect(mockAddLayer).toHaveBeenCalledWith(
      expect.objectContaining({ id: STATION_DOTS_LAYER_ID, type: 'circle', source: STATION_SOURCE_ID }),
    )
  })

  // SPA-212: a station the rider can already reach should stand out on the
  // zoomed-out map, in the same orange as the egress isochrone fill.
  it('highlights reachable stations in the egress isochrone color when the isochrone is present at load', async () => {
    mount(MapView, {
      props: {
        ...defaultProps,
        routes: [stubRoute],
        stations: [stubStation],
        isochroneData: chainWith([{ station_slug: 'sf', access_mins: 5, remaining_mins: 10 }]),
      },
    })
    await triggerMapLoad()
    const call = mockAddLayer.mock.calls.find(
      (c: unknown[]) => (c[0] as { id: string }).id === STATION_DOTS_LAYER_ID,
    )
    expect(call?.[0].paint['circle-color']).toEqual([
      'match',
      ['get', 'slug'],
      ['sf'],
      THEME_TOKEN_FALLBACKS['--color-data-egress'],
      STATION_DOT_DEFAULT_COLOR,
    ])
  })

  it('paints station dots the default color when the station is not in reach', async () => {
    mount(MapView, {
      props: {
        ...defaultProps,
        routes: [stubRoute],
        stations: [stubStation],
      },
    })
    await triggerMapLoad()
    const call = mockAddLayer.mock.calls.find(
      (c: unknown[]) => (c[0] as { id: string }).id === STATION_DOTS_LAYER_ID,
    )
    expect(call?.[0].paint['circle-color']).toBe(STATION_DOT_DEFAULT_COLOR)
  })

  it('re-highlights station dots once the isochrone arrives after the stations are already drawn', async () => {
    const wrapper = mount(MapView, {
      props: { ...defaultProps, routes: [stubRoute], stations: [stubStation] },
    })
    await triggerMapLoad()
    expect(mockSetPaintProperty).not.toHaveBeenCalled()

    await wrapper.setProps({
      isochroneData: chainWith([{ station_slug: 'sf', access_mins: 5, remaining_mins: 10 }]),
    })
    expect(mockSetPaintProperty).toHaveBeenCalledWith(STATION_DOTS_LAYER_ID, 'circle-color', [
      'match',
      ['get', 'slug'],
      ['sf'],
      THEME_TOKEN_FALLBACKS['--color-data-egress'],
      STATION_DOT_DEFAULT_COLOR,
    ])
  })

  it('does not add route layer when routes prop is empty at map load time', async () => {
    mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    expect(mockAddSource).not.toHaveBeenCalledWith(ROUTE_SOURCE_ID, expect.anything())
    expect(mockAddLayer).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: ROUTE_LINE_LAYER_ID }),
    )
  })

  it('adds route layer when routes prop arrives after map loads', async () => {
    const wrapper = mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    expect(mockAddSource).not.toHaveBeenCalledWith(ROUTE_SOURCE_ID, expect.anything())

    await wrapper.setProps({ routes: [stubRoute], stations: [stubStation] })
    expect(mockAddSource).toHaveBeenCalledWith(
      ROUTE_SOURCE_ID,
      expect.objectContaining({ type: 'geojson' }),
    )
    expect(mockAddLayer).toHaveBeenCalledWith(
      expect.objectContaining({ id: ROUTE_LINE_LAYER_ID }),
    )
  })

  // SPA-407: the service editor's picker and the route builder hand over a
  // different route while the map is up, so the source is redrawn in place
  // rather than added again.
  it('redraws the route source, without adding it again, when the routes prop changes', async () => {
    mockGetSource.mockReturnValue({ setData: mockSetData })
    const wrapper = mount(MapView, { props: { ...defaultProps, routes: [stubRoute], stations: [stubStation] } })
    await triggerMapLoad()
    mockSetData.mockClear()
    const addSourceCallCount = mockAddSource.mock.calls.filter(
      (c: unknown[]) => c[0] === ROUTE_SOURCE_ID,
    ).length
    expect(addSourceCallCount).toBe(1)

    const branch: Route = { ...stubRoute, id: 'r2', name: 'Branch', geometry: { type: 'LineString', coordinates: [[-121, 37], [-120, 36]] } }
    await wrapper.setProps({ routes: [stubRoute, branch] })

    const addSourceCallCountAfter = mockAddSource.mock.calls.filter(
      (c: unknown[]) => c[0] === ROUTE_SOURCE_ID,
    ).length
    expect(addSourceCallCountAfter).toBe(1)
    const redrawn = mockSetData.mock.calls
      .map((c) => c[0] as { features?: { properties: { id: string } }[] })
      .find((data) => data.features?.some((f) => f.properties.id === 'r2'))
    expect(redrawn?.features?.map((f) => f.properties.id)).toEqual(['r1', 'r2'])
  })

  it('does not redraw the route source when the same routes are handed over again', async () => {
    mockGetSource.mockReturnValue({ setData: mockSetData })
    const wrapper = mount(MapView, { props: { ...defaultProps, routes: [stubRoute], stations: [stubStation] } })
    await triggerMapLoad()
    mockSetData.mockClear()

    await wrapper.setProps({ routes: [{ ...stubRoute }] })

    const routeRedraws = mockSetData.mock.calls.filter((c) => {
      const data = c[0] as { features?: { geometry: { type: string }; properties: { id?: string } }[] }
      return data.features?.some((f) => f.properties.id === 'r1' && f.geometry.type === 'LineString')
    })
    expect(routeRedraws).toHaveLength(0)
  })

  it('still renders isochrone layer when routes prop is empty', async () => {
    mount(MapView, { props: { ...defaultProps, isochroneData: staticIsochroneResponse } })
    await triggerMapLoad()
    expect(mockAddSource).toHaveBeenCalledWith(ISOCHRONE_SOURCE_ID, expect.anything())
    expect(mockAddLayer).toHaveBeenCalledWith(
      expect.objectContaining({ id: ISOCHRONE_LAYER_ID }),
    )
  })

  // SPA-213: routes/stations load with the scenario, well before the rider
  // submits the isochrone form, so the fill must stack under a route line
  // that is already on the map rather than relying on attach order.
  it('stacks the isochrone fill below an already-drawn route line', async () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, routes: [stubRoute], stations: [stubStation] } })
    await triggerMapLoad()
    mockGetLayer.mockImplementation((id: string) => (id === ROUTE_LINE_LAYER_ID ? { id } : undefined))

    await wrapper.setProps({ isochroneData: staticIsochroneResponse })

    expect(mockAddLayer).toHaveBeenCalledWith(
      expect.objectContaining({ id: ISOCHRONE_LAYER_ID }),
      ROUTE_LINE_LAYER_ID,
    )
  })

  // SPA-224: the origin polygon has its own layer under the egress fills, so
  // which of them paints on top is this order and not the order the worker
  // happened to emit its features in.
  it('stacks the origin fill under the egress fills, and both under the highlight pair', async () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, routes: [stubRoute], stations: [stubStation] } })
    await triggerMapLoad()
    mockGetLayer.mockImplementation((id: string) => (id === ROUTE_LINE_LAYER_ID ? { id } : undefined))
    mockAddLayer.mockClear()

    await wrapper.setProps({ isochroneData: staticIsochroneResponse })

    expect(mockAddLayer.mock.calls.map(([layer]) => layer.id)).toEqual([
      ISOCHRONE_ORIGIN_LAYER_ID,
      ISOCHRONE_LAYER_ID,
      ISOCHRONE_HIGHLIGHT_LAYER_ID,
      ISOCHRONE_HIGHLIGHT_OUTLINE_LAYER_ID,
    ])
    for (const call of mockAddLayer.mock.calls) expect(call[1]).toBe(ROUTE_LINE_LAYER_ID)
  })

  it('draws the walking line as the worker routed it', async () => {
    mount(MapView, {
      props: {
        ...defaultProps,
        origin: { lat: 37.4, lng: -121.9 },
        isochroneData: walkedToStub,
        stations: [stubStation],
      },
    })
    await triggerMapLoad()
    expect(mockAddSource).toHaveBeenCalledWith(
      ORIGIN_WALK_SOURCE_ID,
      expect.objectContaining({ type: 'geojson' }),
    )
    expect(mockAddLayer).toHaveBeenCalledWith(
      expect.objectContaining({ id: ORIGIN_WALK_LAYER_ID, type: 'line' }),
    )
    const [, source] = mockAddSource.mock.calls.find(
      (args: unknown[]) => args[0] === ORIGIN_WALK_SOURCE_ID,
    ) as [string, { data: { features: { geometry: { coordinates: number[][] } }[] } }]
    // The routed shape, not a segment from the origin prop to the station row.
    expect(source.data.features[0].geometry.coordinates).toEqual(routedToStub.geometry.coordinates)
  })

  it('draws the access line for a transit-mode plot the same way as a walking one', async () => {
    mount(MapView, {
      props: {
        ...defaultProps,
        origin: { lat: 37.4, lng: -121.9 },
        isochroneData: chainWith(
          [
            { station_slug: 'sf', access_mins: 22, remaining_mins: 60 },
            { station_slug: 'gilroy', access_mins: 40, remaining_mins: 20, via_service: 'svc1' },
          ],
          routedToStub,
          'transit',
        ),
        stations: [stubStation],
      },
    })
    await triggerMapLoad()
    expect(mockAddSource).toHaveBeenCalledWith(
      ORIGIN_WALK_SOURCE_ID,
      expect.objectContaining({ type: 'geojson' }),
    )
  })

  it('draws no walking line when the plot carries no walking leg', async () => {
    mount(MapView, {
      props: {
        ...defaultProps,
        origin: { lat: 37.4, lng: -121.9 },
        isochroneData: chainWith([
          { station_slug: 'sf', access_mins: 22, remaining_mins: 60, via_service: 'svc1' },
        ]),
        stations: [stubStation],
      },
    })
    await triggerMapLoad()
    expect(mockAddSource).not.toHaveBeenCalledWith(ORIGIN_WALK_SOURCE_ID, expect.anything())
  })

  // Typing in the coordinate fields reports a new origin on every keystroke,
  // long before the next plot is asked for. The line belongs to the plot on
  // screen, so it must not follow the marker away from it.
  it('leaves the walking line where the plot put it when the origin moves', async () => {
    mockGetSource.mockReturnValue({ setData: mockSetData })
    const wrapper = mount(MapView, {
      props: {
        ...defaultProps,
        origin: { lat: 37.4, lng: -121.9 },
        isochroneData: walkedToStub,
        stations: [stubStation],
      },
    })
    await triggerMapLoad()
    mockSetData.mockClear()

    await wrapper.setProps({ origin: { lat: 38.9, lng: -120.1 } })

    expect(mockSetData).not.toHaveBeenCalled()
  })

  it('redraws the walking line as the next plot routed it', async () => {
    mockGetSource.mockReturnValue({ setData: mockSetData })
    const wrapper = mount(MapView, {
      props: {
        ...defaultProps,
        origin: { lat: 37.4, lng: -121.9 },
        isochroneData: walkedToStub,
        stations: [stubStation],
      },
    })
    await triggerMapLoad()
    mockSetData.mockClear()

    const nextWalk: StarterWalk = {
      station_slug: 'sf',
      geometry: {
        type: 'LineString',
        coordinates: [
          [-120.1004, 38.8998],
          [-121.2001, 38.1002],
          [-122.4188, 37.7742],
        ],
      },
    }
    await wrapper.setProps({
      origin: { lat: 38.9, lng: -120.1 },
      isochroneData: chainWith([{ station_slug: 'sf', access_mins: 9, remaining_mins: 70 }], nextWalk),
    })

    type DrawnLine = { features: { geometry: { type: string; coordinates: number[][] } }[] }
    const drawn = mockSetData.mock.calls
      .map((args: unknown[]) => args[0] as DrawnLine)
      .find((data) => data.features[0]?.geometry.type === 'LineString')
    expect(drawn?.features[0].geometry.coordinates).toEqual(nextWalk.geometry.coordinates)
  })

  // Editing a scenario moves the station rows. The walk was routed and timed
  // against the graph node as it stood when the plot was computed, so the line
  // must not chase the row to its new position.
  it('leaves the walking line alone when the station rows move', async () => {
    mockGetSource.mockReturnValue({ setData: mockSetData })
    const wrapper = mount(MapView, {
      props: {
        ...defaultProps,
        origin: { lat: 37.4, lng: -121.9 },
        isochroneData: walkedToStub,
        stations: [stubStation],
      },
    })
    await triggerMapLoad()
    mockSetData.mockClear()

    await wrapper.setProps({
      stations: [
        { ...stubStation, location: { type: 'Point', coordinates: [-122.5, 37.9] } } as Station,
      ],
    })

    type DrawnLine = { features: { geometry: { type: string; coordinates: number[][] } }[] }
    const redrawnWalk = mockSetData.mock.calls
      .map((args: unknown[]) => args[0] as DrawnLine)
      .find((data) => data.features[0]?.geometry.type === 'LineString')
    expect(redrawnWalk).toBeUndefined()
  })

  it('removes the map on unmount', () => {
    const wrapper = mount(MapView, { props: defaultProps })
    wrapper.unmount()
    expect(mockRemove).toHaveBeenCalledOnce()
  })

  it('initializes map centered on all isochrone segments', async () => {
    const { Map } = await import('maplibre-gl')
    mount(MapView, { props: defaultProps })
    const options = (Map as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(options.center[0]).toBeCloseTo(ISOCHRONE_CENTER[0], 5)
    expect(options.center[1]).toBeCloseTo(ISOCHRONE_CENTER[1], 5)
  })

  it('initializes map with a keyless OpenFreeMap style by default', async () => {
    mount(MapView, { props: defaultProps })
    expect(mockSetStyle.mock.calls.at(-1)![0]).toBe('https://tiles.openfreemap.org/styles/positron')
  })

  it('credits OpenStreetMap and no provider on the map itself', async () => {
    const { Map } = await import('maplibre-gl')
    mount(MapView, { props: defaultProps })
    const options = (Map as ReturnType<typeof vi.fn>).mock.calls[0][0]
    const credits: string[] = options.attributionControl.customAttribution
    expect(credits).toHaveLength(1)
    expect(credits[0]).toContain('href="https://www.openstreetmap.org/copyright"')
    expect(credits[0]).toContain('>OpenStreetMap</a> contributors')
  })

  it.each([
    ['leaves a plain scroll or one-finger drag to the page when the map sits in a scrolling page', false, true],
    ['takes every gesture directly when a phone page gives it the screen', true, false],
  ])('%s', async (_, flush, cooperative) => {
    const { Map } = await import('maplibre-gl')
    mount(MapView, { props: { ...defaultProps, flush } })
    const options = (Map as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(options.cooperativeGestures).toBe(cooperative)
  })

  it('fits bounds to all isochrone segments after load', async () => {
    mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    expect(mockResize).toHaveBeenCalled()
    expect(mockFitBounds).toHaveBeenCalledWith(
      ISOCHRONE_BOUNDS_CORNERS,
      expect.objectContaining({
        duration: 0,
        maxZoom: 11,
        padding: expect.objectContaining({ top: 56, bottom: 112, left: 56, right: 56 }),
      }),
    )
  })

  it('leaves the map where the reader took it while it was still loading', async () => {
    const wrapper = mount(MapView, { props: defaultProps })
    const container = wrapper.element.querySelector('div') ?? wrapper.element
    for (const el of [container, wrapper.element, ...wrapper.element.querySelectorAll('div')]) {
      Object.defineProperty(el, 'clientWidth', { value: 800, configurable: true })
      Object.defineProperty(el, 'clientHeight', { value: 600, configurable: true })
    }
    notifyResize()
    await new Promise((done) => requestAnimationFrame(done))
    expect(mockFitBounds).toHaveBeenCalledTimes(1)
    mockGetCenter.mockReturnValueOnce('LngLat(-118, 34)')
    await triggerMapLoad()
    expect(mockFitBounds).toHaveBeenCalledTimes(1)
  })

  it('initializes map centered on the route bounds when routes are provided at mount time', async () => {
    const { Map } = await import('maplibre-gl')
    mount(MapView, { props: { ...defaultProps, routes: [stubRoute] } })
    const options = (Map as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(options.center[0]).toBeCloseTo(-122.15, 5)
    expect(options.center[1]).toBeCloseTo(37.5, 5)
  })

  it('fits bounds to the route geometry after load when routes are provided', async () => {
    mount(MapView, { props: { ...defaultProps, routes: [stubRoute] } })
    await triggerMapLoad()
    expect(mockFitBounds).toHaveBeenCalledWith(
      stubRouteCorners,
      expect.objectContaining({
        duration: 0,
        maxZoom: 11,
        padding: expect.objectContaining({ top: 56, bottom: 112, left: 56, right: 56 }),
      }),
    )
  })

  it('refits the map to route bounds when routes arrive after load', async () => {
    const wrapper = mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    mockFitBounds.mockClear()

    await wrapper.setProps({ routes: [stubRoute] })

    expect(mockFitBounds).toHaveBeenCalledWith(
      stubRouteCorners,
      expect.objectContaining({
        padding: expect.objectContaining({ top: 56, bottom: 112, left: 56, right: 56 }),
      }),
    )
  })

  it('does not refit the map when routes change again after the initial route fit', async () => {
    const wrapper = mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    await wrapper.setProps({ routes: [stubRoute] })
    mockFitBounds.mockClear()

    const otherRoute: Route = {
      ...stubRoute,
      id: 'r2',
      geometry: { type: 'LineString', coordinates: [[-118.25, 34.05], [-117.9, 33.8]] },
    }
    await wrapper.setProps({ routes: [stubRoute, otherRoute] })

    expect(mockFitBounds).not.toHaveBeenCalled()
  })

  it('offers no recenter button before the map has loaded', () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, routes: [stubRoute] } })
    expect(wrapper.find('[data-testid="map-recenter"]').exists()).toBe(false)
  })

  it('offers no recenter button when there is no route to recenter on', async () => {
    const wrapper = mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    expect(wrapper.find('[data-testid="map-recenter"]').exists()).toBe(false)
  })

  // SPA-494: on the flush phone map the controls grow to 40px for a thumb, so
  // the recenter button matches them and sits one 40px button lower.
  it('sizes the recenter button for a thumb on the flush phone map', async () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, routes: [stubRoute], flush: true } })
    await triggerMapLoad()
    expect(wrapper.get('[data-testid="map-recenter"]').classes()).toEqual(expect.arrayContaining(['size-10', 'top-[60px]']))
  })

  it('keeps the recenter button at MapLibre\'s 29px size off the phone layout', async () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, routes: [stubRoute] } })
    await triggerMapLoad()
    expect(wrapper.get('[data-testid="map-recenter"]').classes()).toEqual(expect.arrayContaining(['size-[29px]', 'top-[49px]']))
  })

  it('animates the map back to the route frame when recenter is pressed', async () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, routes: [stubRoute] } })
    await triggerMapLoad()
    mockFitBounds.mockClear()

    const button = wrapper.get('[data-testid="map-recenter"]')
    expect(button.attributes('aria-label')).toBe('Recenter map on the route')
    await button.trigger('click')

    expect(mockFitBounds).toHaveBeenCalledOnce()
    expect(mockFitBounds).toHaveBeenCalledWith(
      stubRouteCorners,
      expect.objectContaining({
        duration: 800,
        maxZoom: 11,
        padding: expect.objectContaining({ top: 56, bottom: 112, left: 56, right: 56 }),
      }),
    )
  })

  it('recenters on the route rather than the plot when a plot is drawn', async () => {
    const wrapper = mount(MapView, {
      props: { ...defaultProps, routes: [stubRoute], isochroneData: staticIsochroneResponse },
    })
    await triggerMapLoad()
    mockFitBounds.mockClear()

    await wrapper.get('[data-testid="map-recenter"]').trigger('click')

    expect(mockFitBounds).toHaveBeenCalledWith(stubRouteCorners, expect.anything())
  })

  it('prefers the isochrone frame over route bounds when isochroneData is also provided', async () => {
    mount(MapView, {
      props: { ...defaultProps, routes: [stubRoute], isochroneData: staticIsochroneResponse },
    })
    await triggerMapLoad()
    expect(mockFitBounds).toHaveBeenCalledWith(
      ISOCHRONE_BOUNDS_CORNERS,
      expect.objectContaining({
        padding: expect.objectContaining({ top: 56, bottom: 112, left: 56, right: 56 }),
      }),
    )
    expect(mockFitBounds).not.toHaveBeenCalledWith(
      stubRouteCorners,
      expect.anything(),
    )
  })

  it('prefers snapping to origin over route bounds when origin is also provided', async () => {
    mount(MapView, {
      props: { ...defaultProps, routes: [stubRoute], origin: { lat: 34.05, lng: -118.25 } },
    })
    await triggerMapLoad()
    expect(mockFlyTo).toHaveBeenCalledWith(
      expect.objectContaining({ center: [-118.25, 34.05], zoom: 9 }),
    )
    expect(mockFitBounds).not.toHaveBeenCalled()
  })

  it('falls back to the static isochrone bounds fit when no routes are provided', async () => {
    mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    expect(mockFitBounds).toHaveBeenCalledWith(
      ISOCHRONE_BOUNDS_CORNERS,
      expect.objectContaining({ duration: 0, maxZoom: 11 }),
    )
  })

  it('ISOCHRONE_BOUNDS_CORNERS covers the sample CA HSR corridor', () => {
    const [[minLng, minLat], [maxLng, maxLat]] = ISOCHRONE_BOUNDS_CORNERS
    expect(minLat).toBeGreaterThan(36.5)
    expect(maxLat).toBeLessThan(38.5)
    expect(minLng).toBeGreaterThan(-123)
    expect(maxLng).toBeLessThan(-121)
  })

  it('renders one color key row for the splash zone', () => {
    const wrapper = mount(MapView, { props: defaultProps })
    const legend = wrapper.get('[aria-label="Travel zone color key"]')
    expect(legend.text()).toContain('Reachable in time')
    expect(legend.findAll('[data-testid^="legend-swatch-"]')).toHaveLength(1)
    expect(legend.text()).not.toContain('From station')
    expect(legend.text()).not.toContain('Travel time ran out here')
  })

  it('lists its swatches without a heading above them', () => {
    const wrapper = mount(MapView, { props: defaultProps })
    const legend = wrapper.get('[aria-label="Travel zone color key"]')
    expect(legend.text()).not.toContain('Splash zone key')
    expect(legend.find('.t-label').exists()).toBe(false)
  })

  it('names the unfinished stub in the key only when the plot drew one', () => {
    const wrapper = mount(MapView, {
      props: {
        ...defaultProps,
        isochroneData: {
          ...staticIsochroneResponse,
          metadata: {
            ...staticIsochroneResponse.metadata,
            trip_progress: [
              {
                from: 'gilroy',
                to: 'merced',
                route_id: 'r1',
                from_chainage_m: 0,
                to_chainage_m: 1000,
                fraction: 0.38,
                remaining_secs: 699,
                ride_secs: 1839,
              },
            ],
          },
        },
      },
    })
    const legend = wrapper.get('[aria-label="Travel zone color key"]')
    expect(legend.text()).toContain('Travel time ran out here')

    // Ink dashes stopping on a bare ink dot, as the stub is drawn on the map.
    const unfinished = wrapper.get('[data-testid="legend-swatch-unfinished"]')
    expect(unfinished.get('line').attributes('stroke')).toBe(THEME_TOKEN_FALLBACKS['--color-ink'])
    expect(unfinished.get('line').attributes('stroke-dasharray')).toBeDefined()
    expect(unfinished.get('circle').attributes('fill')).toBe(THEME_TOKEN_FALLBACKS['--color-ink'])
    expect(unfinished.get('circle').attributes('stroke')).toBeUndefined()
    expect(unfinished.html()).not.toContain(THEME_TOKEN_FALLBACKS['--color-data-egress'])
  })

  // SPA-342: an unlabelled line from the origin to one station read as the
  // route the rider was being sent down.
  it('names the starter walk in the key as the first leg, in the origin colour', () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, isochroneData: walkedToStub } })
    const legend = wrapper.get('[aria-label="Travel zone color key"]')
    expect(legend.text()).toContain('First leg — nearest station')

    // Origin-blue dashes from the origin pin's coral to a ringed station dot, so
    // it cannot be mistaken for the unfinished stub's ink dashes and bare cap.
    const starter = wrapper.get('[data-testid="legend-swatch-starter"]')
    expect(starter.get('line').attributes('stroke')).toBe(THEME_TOKEN_FALLBACKS['--color-data-origin'])
    const [from, to] = starter.findAll('circle')
    expect(from.attributes('fill')).toBe(THEME_TOKEN_FALLBACKS['--color-coral'])
    expect(to.attributes('stroke')).toBe(THEME_TOKEN_FALLBACKS['--color-ink'])
  })

  it('leaves the starter walk out of the key when there is no walk to draw', () => {
    const noWalk = mount(MapView, { props: { ...defaultProps, isochroneData: chainWith(walkedToStub.metadata.reachable_stations) } })
    expect(noWalk.get('[aria-label="Travel zone color key"]').text()).not.toContain('First leg')

    // A walk naming a station the plot does not list is not drawn either.
    const contradicted = mount(MapView, {
      props: {
        ...defaultProps,
        isochroneData: chainWith(walkedToStub.metadata.reachable_stations, { ...routedToStub, station_slug: 'nowhere' }),
      },
    })
    expect(contradicted.get('[aria-label="Travel zone color key"]').text()).not.toContain('First leg')
  })

  it('hides the isochrone legend when hideIsochroneLegend is set', () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, hideIsochroneLegend: true } })
    expect(wrapper.find('[aria-label="Travel zone color key"]').exists()).toBe(false)
  })

  it('adds a fullscreen control so the map can be expanded', () => {
    mount(MapView, { props: defaultProps })
    expect(FullscreenControl).toHaveBeenCalledOnce()
    expect(mockAddControl).toHaveBeenCalledWith(expect.any(FullscreenControl))
  })

  it('places an origin marker when the origin prop is provided', () => {
    mount(MapView, { props: { ...defaultProps, origin: { lat: 37.33, lng: -121.89 } } })
    expect(mockSetLngLat).toHaveBeenCalledWith([-121.89, 37.33])
    expect(mockMarkerAddTo).toHaveBeenCalled()
  })

  it('does not place a marker when origin prop is absent', () => {
    mount(MapView, { props: defaultProps })
    expect(mockSetLngLat).not.toHaveBeenCalled()
    expect(mockMarkerAddTo).not.toHaveBeenCalled()
  })

  it('updates the marker when the origin prop changes', async () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, origin: { lat: 37.33, lng: -121.89 } } })
    vi.clearAllMocks()
    mockSetLngLat.mockReturnValue({ addTo: mockMarkerAddTo })

    await wrapper.setProps({ origin: { lat: 38.0, lng: -122.5 } })

    expect(mockSetLngLat).toHaveBeenCalledWith([-122.5, 38.0])
    expect(mockMarkerAddTo).toHaveBeenCalled()
  })

  it('removes the marker when origin prop changes to null', async () => {
    const wrapper = mount(MapView, { props: { ...defaultProps, origin: { lat: 37.33, lng: -121.89 } } })

    await wrapper.setProps({ origin: null })

    expect(mockMarkerRemove).toHaveBeenCalled()
  })

  it('flies the map to the origin when origin is set after map load', async () => {
    const wrapper = mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    mockFlyTo.mockClear()

    await wrapper.setProps({ origin: { lat: 34.05, lng: -118.25 } })

    expect(mockFlyTo).toHaveBeenCalledWith(
      expect.objectContaining({
        center: [-118.25, 34.05],
        zoom: 9,
      }),
    )
  })

  it('flies the map to the origin on load when origin is already set', async () => {
    mount(MapView, { props: { ...defaultProps, origin: { lat: 34.05, lng: -118.25 } } })
    await triggerMapLoad()

    expect(mockFlyTo).toHaveBeenCalledWith(
      expect.objectContaining({
        center: [-118.25, 34.05],
        zoom: 9,
      }),
    )
  })

  it('does not fly when origin is cleared to null', async () => {
    const wrapper = mount(MapView, {
      props: { ...defaultProps, origin: { lat: 37.33, lng: -121.89 } },
    })
    await triggerMapLoad()
    mockFlyTo.mockClear()

    await wrapper.setProps({ origin: null })

    expect(mockFlyTo).not.toHaveBeenCalled()
  })

  it('flies again when origin coordinates change', async () => {
    const wrapper = mount(MapView, {
      props: { ...defaultProps, origin: { lat: 37.33, lng: -121.89 } },
    })
    await triggerMapLoad()
    mockFlyTo.mockClear()

    await wrapper.setProps({ origin: { lat: 38.0, lng: -122.5 } })

    expect(mockFlyTo).toHaveBeenCalledWith(
      expect.objectContaining({
        center: [-122.5, 38.0],
        zoom: 9,
      }),
    )
  })

  // SPA-501: choosing a saved splash zone draws it and moves the pin to its
  // starting point in the same moment; snapping in on the pin would undo the
  // frame that shows the whole splash zone.
  it('keeps the splash zone framed when the pin moves to its starting point', async () => {
    const wrapper = mount(MapView, { props: defaultProps })
    await triggerMapLoad()
    mockFitBounds.mockClear()
    mockFlyTo.mockClear()

    const [lng, lat] = ISOCHRONE_CENTER
    await wrapper.setProps({ isochroneData: staticIsochroneResponse, origin: { lat, lng } })

    expect(mockFitBounds).toHaveBeenCalledWith(ISOCHRONE_BOUNDS_CORNERS, expect.anything())
    expect(mockFlyTo).not.toHaveBeenCalled()
  })

  it('still flies to a pin moved outside the drawn splash zone', async () => {
    const wrapper = mount(MapView, {
      props: { ...defaultProps, isochroneData: staticIsochroneResponse },
    })
    await triggerMapLoad()
    mockFlyTo.mockClear()

    const [, [maxLng, maxLat]] = ISOCHRONE_BOUNDS_CORNERS
    await wrapper.setProps({ origin: { lat: maxLat + 1, lng: maxLng + 1 } })

    expect(mockFlyTo).toHaveBeenCalledWith(
      expect.objectContaining({ center: [maxLng + 1, maxLat + 1], zoom: 9 }),
    )
  })

  it('does not fly to origin before the map load event', () => {
    mount(MapView, { props: { ...defaultProps, origin: { lat: 34.05, lng: -118.25 } } })
    expect(mockFlyTo).not.toHaveBeenCalled()
  })

  describe('stopPreviewPairs', () => {
    const stubPairs: StopPreviewPair[] = [
      { id: 'a', raw: { lat: 37.77, lng: -122.41 }, snapped: { lat: 37.771, lng: -122.409 }, offRoute: false },
    ]

    it('does not add stop-preview sources when the prop is absent', async () => {
      mount(MapView, { props: defaultProps })
      await triggerMapLoad()
      expect(mockAddSource).not.toHaveBeenCalledWith(RAW_STOP_SOURCE_ID, expect.anything())
    })

    it('adds stop-preview sources and renders the initial pairs when provided at load', async () => {
      mockGetSource.mockReturnValue({ setData: mockSetData })
      mount(MapView, { props: { ...defaultProps, stopPreviewPairs: stubPairs } })
      await triggerMapLoad()

      expect(mockAddSource).toHaveBeenCalledWith(RAW_STOP_SOURCE_ID, expect.objectContaining({ type: 'geojson' }))
      expect(mockAddSource).toHaveBeenCalledWith(SNAPPED_STOP_SOURCE_ID, expect.objectContaining({ type: 'geojson' }))
      expect(mockAddSource).toHaveBeenCalledWith(LEADER_SOURCE_ID, expect.objectContaining({ type: 'geojson' }))
      expect(mockSetData).toHaveBeenCalled()
    })

    it('updates the stop-preview layer when the prop changes after load', async () => {
      mockGetSource.mockReturnValue({ setData: mockSetData })
      const wrapper = mount(MapView, { props: { ...defaultProps, stopPreviewPairs: stubPairs } })
      await triggerMapLoad()
      mockSetData.mockClear()

      const nextPairs: StopPreviewPair[] = [
        ...stubPairs,
        { id: 'b', raw: { lat: 38, lng: -123 }, snapped: null },
      ]
      await wrapper.setProps({ stopPreviewPairs: nextPairs })

      expect(mockSetData).toHaveBeenCalled()
      const rawCall = mockSetData.mock.calls.find((_, i) => i === 0)
      expect(rawCall).toBeDefined()
    })
  })

  describe('placement arming', () => {
    it('emits map-click with the clicked coordinates while armed', async () => {
      const wrapper = mount(MapView, { props: { ...defaultProps, placementArmed: true } })
      await triggerMapLoad()

      fireMapEvent('click', clickEventAt(37.77, -122.41))

      expect(wrapper.emitted('map-click')).toEqual([[{ lat: 37.77, lng: -122.41 }]])
    })

    it('keeps emitting across consecutive clicks, so arming is sticky', async () => {
      const wrapper = mount(MapView, { props: { ...defaultProps, placementArmed: true } })
      await triggerMapLoad()

      fireMapEvent('click', clickEventAt(37.77, -122.41))
      fireMapEvent('click', clickEventAt(37.33, -121.88))

      expect(wrapper.emitted('map-click')).toHaveLength(2)
    })

    it('does not emit map-click when the map is not armed', async () => {
      const wrapper = mount(MapView, { props: defaultProps })
      await triggerMapLoad()

      fireMapEvent('click', clickEventAt(37.77, -122.41))

      expect(wrapper.emitted('map-click')).toBeUndefined()
    })

    it('shows a crosshair cursor and disables double-click zoom while armed', async () => {
      mount(MapView, { props: { ...defaultProps, placementArmed: true } })
      await triggerMapLoad()

      expect(mockCanvas.style.cursor).toBe('crosshair')
      expect(mockDoubleClickZoomDisable).toHaveBeenCalled()
    })

    it('restores the cursor and re-enables double-click zoom when disarmed', async () => {
      const wrapper = mount(MapView, { props: { ...defaultProps, placementArmed: true } })
      await triggerMapLoad()

      await wrapper.setProps({ placementArmed: false })

      expect(mockCanvas.style.cursor).toBe('')
      expect(mockDoubleClickZoomEnable).toHaveBeenCalled()
    })

    it('leaves the cursor and double-click zoom alone when never armed', async () => {
      mount(MapView, { props: defaultProps })
      await triggerMapLoad()

      expect(mockCanvas.style.cursor).toBe('')
      expect(mockDoubleClickZoomDisable).not.toHaveBeenCalled()
    })

    it('renders a persistent on-map cue while armed', async () => {
      const wrapper = mount(MapView, { props: { ...defaultProps, placementArmed: true, placementCue: 'Click the map to add a stop — Esc when done' } })
      await triggerMapLoad()

      expect(wrapper.get('[data-testid="map-placement-cue"]').text()).toBe('Click the map to add a stop — Esc when done')

      await wrapper.setProps({ placementArmed: false })
      expect(wrapper.find('[data-testid="map-placement-cue"]').exists()).toBe(false)
    })

    it('renders whatever cue the caller passes, so each armed mode can say its own thing', async () => {
      const wrapper = mount(MapView, { props: { ...defaultProps, placementArmed: true, placementCue: 'Click the map to set the starting point — Esc to cancel' } })
      await triggerMapLoad()

      expect(wrapper.get('[data-testid="map-placement-cue"]').text()).toBe('Click the map to set the starting point — Esc to cancel')
    })

    it('hides the isochrone legend while armed, since the cue takes the same corner', async () => {
      const wrapper = mount(MapView, { props: { ...defaultProps, placementArmed: true, placementCue: 'Click the map to set the starting point — Esc to cancel' } })
      await triggerMapLoad()

      expect(wrapper.find('[aria-label="Travel zone color key"]').exists()).toBe(false)

      await wrapper.setProps({ placementArmed: false })
      expect(wrapper.find('[aria-label="Travel zone color key"]').exists()).toBe(true)
    })

    it('does not place a stop when an armed click lands on an existing pin', async () => {
      mockGetSource.mockReturnValue({ setData: mockSetData })
      mockGetLayer.mockReturnValue({ id: RAW_STOP_LAYER_ID })
      mockQueryRenderedFeatures.mockReturnValue([{ properties: { id: '0' } }])
      const wrapper = mount(MapView, {
        props: {
          ...defaultProps,
          placementArmed: true,
          stopPreviewPairs: [{ id: '0', raw: { lat: 37.77, lng: -122.41 }, snapped: null }],
        },
      })
      await triggerMapLoad()

      fireMapEvent('click', clickEventAt(37.77, -122.41))

      expect(wrapper.emitted('map-click')).toBeUndefined()
    })

    it('does not fly when the origin coming back is the point just clicked', async () => {
      const wrapper = mount(MapView, { props: { ...defaultProps, placementArmed: true, placementCue: 'cue' } })
      await triggerMapLoad()
      mockFlyTo.mockClear()

      fireMapEvent('click', clickEventAt(37.77, -122.41))
      await wrapper.setProps({ origin: { lat: 37.77, lng: -122.41 }, placementArmed: false })

      expect(mockFlyTo).not.toHaveBeenCalled()
    })

    it('still flies when an origin arrives from somewhere other than the last click', async () => {
      const wrapper = mount(MapView, { props: { ...defaultProps, placementArmed: true, placementCue: 'cue' } })
      await triggerMapLoad()
      fireMapEvent('click', clickEventAt(37.77, -122.41))
      await wrapper.setProps({ origin: { lat: 37.77, lng: -122.41 }, placementArmed: false })
      mockFlyTo.mockClear()

      await wrapper.setProps({ origin: { lat: 34.05, lng: -118.25 } })

      expect(mockFlyTo).toHaveBeenCalledWith(
        expect.objectContaining({ center: [-118.25, 34.05], zoom: 9 }),
      )
    })

    it('does not re-fit or fly the map when a stop is placed', async () => {
      mount(MapView, { props: { ...defaultProps, placementArmed: true } })
      await triggerMapLoad()
      mockFitBounds.mockClear()
      mockFlyTo.mockClear()

      fireMapEvent('click', clickEventAt(37.77, -122.41))

      expect(mockFitBounds).not.toHaveBeenCalled()
      expect(mockFlyTo).not.toHaveBeenCalled()
    })
  })

  describe('dragging stop pins', () => {
    const stubPairs: StopPreviewPair[] = [
      { id: '0', raw: { lat: 37.77, lng: -122.41 }, snapped: null },
    ]

    async function mountWithPins(extraProps: Record<string, unknown> = {}) {
      mockGetSource.mockReturnValue({ setData: mockSetData })
      const wrapper = mount(MapView, {
        props: { ...defaultProps, stopPreviewPairs: stubPairs, ...extraProps },
      })
      await triggerMapLoad()
      return wrapper
    }

    function pressPin(id: string, lat: number, lng: number) {
      fireLayerEvent('mousedown', RAW_STOP_LAYER_ID, {
        features: [{ properties: { id } }],
        lngLat: { lat, lng },
        preventDefault: vi.fn(),
      })
    }

    function releaseAt(lat: number, lng: number) {
      const call = mockOnce.mock.calls.find((args: unknown[]) => args[0] === 'mouseup')
      const cb = call?.[1] as ((e: unknown) => void) | undefined
      cb?.({ lngLat: { lat, lng } })
    }

    it('does not wire dragging when no stop pins are drawn', async () => {
      mount(MapView, { props: defaultProps })
      await triggerMapLoad()

      expect(mockOn.mock.calls.some((args: unknown[]) => args[1] === RAW_STOP_LAYER_ID)).toBe(false)
    })

    it('emits stop-drag while a pin is being dragged', async () => {
      const wrapper = await mountWithPins()

      pressPin('0', 37.77, -122.41)
      fireMapEvent('mousemove', { lngLat: { lat: 37.8, lng: -122.4 } })

      expect(wrapper.emitted('stop-drag')).toEqual([['0', { lat: 37.8, lng: -122.4 }]])
    })

    it('emits stop-drag-end once when the pin is dropped', async () => {
      const wrapper = await mountWithPins()

      pressPin('0', 37.77, -122.41)
      fireMapEvent('mousemove', { lngLat: { lat: 37.8, lng: -122.4 } })
      releaseAt(37.85, -122.35)

      expect(wrapper.emitted('stop-drag-end')).toEqual([['0', { lat: 37.85, lng: -122.35 }]])
    })

    it('drags with click-to-place armed, and returns the cursor to the crosshair', async () => {
      const wrapper = await mountWithPins({ placementArmed: true })

      pressPin('0', 37.77, -122.41)
      expect(mockCanvas.style.cursor).toBe('grabbing')

      fireMapEvent('mousemove', { lngLat: { lat: 37.8, lng: -122.4 } })
      releaseAt(37.85, -122.35)

      expect(wrapper.emitted('stop-drag-end')).toHaveLength(1)
      expect(mockCanvas.style.cursor).toBe('crosshair')
    })
  })

  describe('stops picked from the list', () => {
    it('flies to a stop it is asked to centre on, zooming in to tell it apart', async () => {
      const wrapper = mount(MapView, { props: defaultProps })
      await triggerMapLoad()
      mockFlyTo.mockClear()

      await wrapper.setProps({ centerOn: { lat: 36.74, lng: -119.79 } })

      expect(mockFlyTo).toHaveBeenCalledWith({ center: [-119.79, 36.74], zoom: 12 })
    })

    it('keeps the zoom when the map is already closer in than that', async () => {
      const wrapper = mount(MapView, { props: defaultProps })
      await triggerMapLoad()
      mockGetZoom.mockReturnValueOnce(15)

      await wrapper.setProps({ centerOn: { lat: 36.74, lng: -119.79 } })

      expect(mockFlyTo).toHaveBeenLastCalledWith({ center: [-119.79, 36.74], zoom: 15 })
    })

    it('flies to a stop asked for before the map had loaded, once it has', async () => {
      const wrapper = mount(MapView, { props: defaultProps })
      await wrapper.setProps({ centerOn: { lat: 36.74, lng: -119.79 } })
      expect(mockFlyTo).not.toHaveBeenCalled()

      await triggerMapLoad()

      expect(mockFlyTo).toHaveBeenLastCalledWith({ center: [-119.79, 36.74], zoom: 12 })
    })

    it('flies again when asked for the same stop a second time', async () => {
      const wrapper = mount(MapView, { props: defaultProps })
      await triggerMapLoad()
      mockFlyTo.mockClear()

      await wrapper.setProps({ centerOn: { lat: 36.74, lng: -119.79 } })
      await wrapper.setProps({ centerOn: { lat: 36.74, lng: -119.79 } })

      expect(mockFlyTo).toHaveBeenCalledTimes(2)
    })

    it('reports the stop pin under the pointer, and when it leaves', async () => {
      mockGetSource.mockReturnValue({ setData: mockSetData })
      const wrapper = mount(MapView, {
        props: { ...defaultProps, stopPreviewPairs: [{ id: '0', raw: { lat: 37.77, lng: -122.41 }, snapped: null }] },
      })
      await triggerMapLoad()

      fireLayerEvent('mouseenter', RAW_STOP_LAYER_ID, { features: [{ properties: { id: '0' } }] })
      fireLayerEvent('mouseleave', RAW_STOP_LAYER_ID, {})

      expect(wrapper.emitted('stop-hover')).toEqual([['0'], [null]])
    })
  })

  describe('station highlight', () => {
    function stationEvent(station: Station) {
      return {
        features: [
          {
            geometry: station.location,
            properties: { id: station.id, name: station.name, slug: station.slug },
          },
        ],
      }
    }

    it('shows the station name in a popup on hover', async () => {
      mount(MapView, { props: { ...defaultProps, routes: [stubRoute], stations: [stubStation] } })
      await triggerMapLoad()

      fireLayerEvent('mouseenter', STATION_DOTS_LAYER_ID, stationEvent(stubStation))

      expect((mockPopupSetDOMContent.mock.calls[0]?.[0] as HTMLElement).textContent).toBe('San Francisco')
      expect(mockPopupAddTo).toHaveBeenCalled()
    })

    it('explains the unfinished-leg cap on hover from the stations list', async () => {
      const merced: Station = {
        ...stubStation,
        id: 'st-merced',
        slug: 'merced',
        name: 'Merced',
        location: { type: 'Point', coordinates: [-120.5, 37.3] },
      }
      mount(MapView, {
        props: { ...defaultProps, routes: [stubRoute], stations: [stubStation, merced] },
      })
      await triggerMapLoad()

      fireLayerEvent('mouseenter', PROGRESS_CAP_HIT_LAYER_ID, {
        features: [
          {
            geometry: { type: 'Point', coordinates: [-120.5, 37.3] },
            properties: { from: 'gilroy', to: 'merced', fraction: 0.38, remaining_secs: 699, ride_secs: 1839 },
          },
        ],
      })

      const node = mockPopupSetDOMContent.mock.calls[0]?.[0] as HTMLElement
      expect(node.textContent).toBe('38% of the way to Merced — 19m short')
      expect(mockPopupAddTo).toHaveBeenCalled()
    })

    it('does not raise a station hover when the pointer is on the unfinished-leg cap', async () => {
      const wrapper = mount(MapView, {
        props: { ...defaultProps, routes: [stubRoute], stations: [stubStation] },
      })
      await triggerMapLoad()

      fireLayerEvent('mouseenter', PROGRESS_CAP_HIT_LAYER_ID, {
        features: [
          {
            geometry: { type: 'Point', coordinates: [-120.5, 37.3] },
            properties: { to: 'merced', fraction: 0.38, ride_secs: 1839 },
          },
        ],
      })

      expect(wrapper.emitted('station-hover')).toBeUndefined()
    })

    it('does not bind station hover until the route layer has attached', async () => {
      const wrapper = mount(MapView, { props: defaultProps })
      await triggerMapLoad()

      expect(mockOn.mock.calls.some((args: unknown[]) => args[0] === 'mouseenter' && args[1] === STATION_DOTS_LAYER_ID)).toBe(false)

      await wrapper.setProps({ routes: [stubRoute], stations: [stubStation] })

      expect(mockOn).toHaveBeenCalledWith('mouseenter', STATION_DOTS_LAYER_ID, expect.any(Function))
      expect(mockOn).toHaveBeenCalledWith('mouseenter', PROGRESS_CAP_HIT_LAYER_ID, expect.any(Function))
    })

    it('says in the popup how long the plot took to get to the station', async () => {
      mount(MapView, {
        props: {
          ...defaultProps,
          routes: [stubRoute],
          stations: [stubStation],
          isochroneData: chainWith([{ station_slug: stubStation.slug, access_mins: 22, remaining_mins: 45 }]),
        },
      })
      await triggerMapLoad()

      fireLayerEvent('mouseenter', STATION_DOTS_LAYER_ID, stationEvent(stubStation))

      const node = mockPopupSetDOMContent.mock.calls[0]?.[0] as HTMLElement
      expect(node.textContent).toContain('San Francisco')
      expect(node.textContent).toContain('45m to get here')
      expect(node.textContent).not.toContain('left')
    })

    it('reads the time to get there from arrival, so the wait for an onward train is not counted', async () => {
      mount(MapView, {
        props: {
          ...defaultProps,
          routes: [stubRoute],
          stations: [stubStation],
          isochroneData: chainWith([
            { station_slug: stubStation.slug, access_mins: 0, remaining_mins: 70, remaining_secs: 4200 },
            {
              station_slug: 'gilroy',
              access_mins: 0,
              remaining_mins: 40,
              remaining_secs: 2400,
              board_slug: stubStation.slug,
              board_wait_secs: 600,
              predecessor_slug: stubStation.slug,
            },
          ]),
        },
      })
      await triggerMapLoad()

      fireLayerEvent('mouseenter', STATION_DOTS_LAYER_ID, stationEvent(stubStation))

      const node = mockPopupSetDOMContent.mock.calls[0]?.[0] as HTMLElement
      expect(node.textContent).toContain('20m to get here')
    })

    it('names the station alone when the plot did not reach it', async () => {
      mount(MapView, {
        props: {
          ...defaultProps,
          routes: [stubRoute],
          stations: [stubStation],
          isochroneData: chainWith([{ station_slug: 'gilroy', access_mins: 22, remaining_mins: 45 }]),
        },
      })
      await triggerMapLoad()

      fireLayerEvent('mouseenter', STATION_DOTS_LAYER_ID, stationEvent(stubStation))

      const node = mockPopupSetDOMContent.mock.calls[0]?.[0] as HTMLElement
      expect(node.textContent).toBe('San Francisco')
    })

    it('promotes the active station\'s polygon above the rest via the dedicated highlight layer', async () => {
      mockGetLayer.mockImplementation((id: string) =>
        [ISOCHRONE_LAYER_ID, ISOCHRONE_ORIGIN_LAYER_ID, ISOCHRONE_HIGHLIGHT_LAYER_ID, ISOCHRONE_HIGHLIGHT_OUTLINE_LAYER_ID].includes(id) ? { id } : undefined,
      )
      const wrapper = mount(MapView, {
        props: {
          ...defaultProps,
          routes: [stubRoute],
          stations: [stubStation],
          isochroneData: staticIsochroneResponse,
        },
      })
      mockGetSource.mockReturnValue({ setData: mockSetData })
      await triggerMapLoad()
      mockSetPaintProperty.mockClear()
      mockSetData.mockClear()

      await wrapper.setProps({ activeStation: stubStation.slug })

      // Leaves the resting fills as they are (SPA-526) and hands the dedicated
      // top layers just this station's polygon, which is what paints it above
      // the merged splash zone.
      expect(mockSetPaintProperty).not.toHaveBeenCalled()
      expect(mockSetData).toHaveBeenCalledWith(isochroneHighlightData(staticIsochroneResponse, stubStation.slug))
    })

    // SPA-224: a reachable station the plot drew no polygon for used to fade
    // every isochrone and promote nothing, leaving the blue origin fill alone
    // on screen.
    it('leaves the fills alone when the hovered station has no polygon in the plot', async () => {
      mockGetLayer.mockImplementation((id: string) => ({ id }))
      const orphan: Station = { ...stubStation, id: 'st9', slug: 'fresno', name: 'Fresno' }
      const wrapper = mount(MapView, {
        props: {
          ...defaultProps,
          routes: [stubRoute],
          stations: [stubStation, orphan],
          isochroneData: staticIsochroneResponse,
        },
      })
      mockGetSource.mockReturnValue({ setData: mockSetData })
      await triggerMapLoad()
      mockSetPaintProperty.mockClear()
      mockSetData.mockClear()

      fireLayerEvent('mouseenter', STATION_DOTS_LAYER_ID, stationEvent(orphan))
      await wrapper.setProps({ activeStation: orphan.slug })

      expect(mockSetPaintProperty).not.toHaveBeenCalled()
      const promoted = mockSetData.mock.calls.filter(([data]) =>
        data?.features?.length > 0 && data.features.every((f: { properties?: { source?: string } }) => f.properties?.source === 'egress'))
      expect(promoted).toEqual([])
      // The dot was still hovered, so the rider still gets its name.
      expect((mockPopupSetDOMContent.mock.calls[0]?.[0] as HTMLElement).textContent).toBe('Fresno')
    })

    // The map is one of two surfaces that can highlight a station, so it
    // reports the hover and reads back whatever the page decided. That is what
    // lets a row hovered in the Time remaining card light the same polygon.
    it('raises a hovered station rather than highlighting it on its own', async () => {
      const wrapper = mount(MapView, {
        props: { ...defaultProps, routes: [stubRoute], stations: [stubStation] },
      })
      await triggerMapLoad()

      fireLayerEvent('mouseenter', STATION_DOTS_LAYER_ID, stationEvent(stubStation))
      expect(wrapper.emitted('station-hover')?.at(-1)).toEqual([stubStation.slug])

      fireLayerEvent('mouseleave', STATION_DOTS_LAYER_ID, {})
      expect(wrapper.emitted('station-hover')?.at(-1)).toEqual([null])
    })

    it('shows a pointer cursor on hover, and the placement crosshair (not a bare cursor) once armed', async () => {
      mount(MapView, {
        props: { ...defaultProps, routes: [stubRoute], stations: [stubStation], placementArmed: true },
      })
      await triggerMapLoad()

      fireLayerEvent('mouseenter', STATION_DOTS_LAYER_ID, stationEvent(stubStation))
      expect(mockCanvas.style.cursor).toBe('pointer')

      fireLayerEvent('mouseleave', STATION_DOTS_LAYER_ID, {})
      expect(mockCanvas.style.cursor).toBe('crosshair')
    })
  })

  // SPA-90: the route builder draws its own shape through terra-draw, so it
  // hands the map a module of its own and says what to frame instead of
  // routes.
  describe('a page\'s own modules', () => {
    function fakeModule(log: string[]): MapModule {
      return {
        deps: () => null,
        isReady: (styleLoaded) => styleLoaded,
        attach: () => log.push('attach'),
        sync: () => log.push('sync'),
        detach: () => log.push('detach'),
      }
    }

    it('attaches them once the style is up, and detaches them with the map', async () => {
      const log: string[] = []
      const wrapper = mount(MapView, { props: { ...defaultProps, modules: [fakeModule(log)] } })
      expect(log).toEqual([])
      await triggerMapLoad()
      expect(log).toEqual(['attach'])
      wrapper.unmount()
      expect(log).toEqual(['attach', 'detach'])
      expect(mockRemove).toHaveBeenCalled()
    })

    it('frames what the page asks for when it has no routes to frame', async () => {
      mount(MapView, { props: { ...defaultProps, fitTo: stubRouteCorners } })
      await triggerMapLoad()
      expect(mockFitBounds).toHaveBeenCalledWith(stubRouteCorners, expect.objectContaining({ duration: 0, maxZoom: 11 }))
      expect(mockFitBounds).not.toHaveBeenCalledWith(ISOCHRONE_BOUNDS_CORNERS, expect.anything())
    })
  })
})

describe('MapView credit additions', () => {
  const credited = { slots: { attribution: '<a href="/x" data-testid="added">site</a>' } }

  function withCreditControl(): void {
    const build = vi.mocked(Map).getMockImplementation()!
    vi.mocked(Map).mockImplementationOnce(function (this: Map, options) {
      Reflect.apply(build, this, [options])
      const credit = document.createElement('details')
      credit.className = 'maplibregl-ctrl maplibregl-ctrl-attrib'
      credit.append(Object.assign(document.createElement('div'), { className: 'maplibregl-ctrl-attrib-inner' }))
      ;(options.container as HTMLElement).append(credit)
      return this
    })
  }

  it('keeps the credit unfolded when the page adds to it', () => {
    vi.mocked(Map).mockClear()
    mount(MapView, { props: defaultProps, ...credited })
    expect(vi.mocked(Map)).toHaveBeenCalledWith(
      expect.objectContaining({ attributionControl: expect.objectContaining({ compact: false }) }),
    )
  })

  it('leaves the credit to fold as usual when the page adds nothing', () => {
    vi.mocked(Map).mockClear()
    mount(MapView, { props: defaultProps })
    const options = vi.mocked(Map).mock.calls[0]![0]
    expect(options.attributionControl).not.toHaveProperty('compact')
  })

  it("puts the page's addition inside the map's credit, after MapLibre's own list", async () => {
    withCreditControl()
    const wrapper = mount(MapView, { props: defaultProps, ...credited, attachTo: document.body })
    await wrapper.vm.$nextTick()
    const credit = document.querySelector('.maplibregl-ctrl-attrib')!
    const added = credit.querySelector('[data-testid="map-credit-addition"]')!
    expect(added.querySelector('[data-testid="added"]')).not.toBeNull()
    expect(credit.querySelector('.maplibregl-ctrl-attrib-inner')!.nextElementSibling).toBe(added)
    wrapper.unmount()
  })

  it('gives the addition a bubble of its own when there is no map credit to join', () => {
    const wrapper = mount(MapView, { props: defaultProps, ...credited })
    expect(wrapper.get('[data-testid="map-credit-addition"] [data-testid="added"]').text()).toBe('site')
  })
})
