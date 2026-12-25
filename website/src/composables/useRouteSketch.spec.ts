import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { LngLat } from '../rail/railGraph'

const { markers } = vi.hoisted(() => ({ markers: [] as { at: unknown; removed: boolean; el: HTMLElement }[] }))
vi.mock('maplibre-gl', () => ({
  Marker: class {
    at: unknown
    removed = false
    el: HTMLElement
    constructor({ element }: { element: HTMLElement }) {
      this.el = element
      markers.push(this)
    }
    setLngLat(at: unknown) {
      this.at = at
      return this
    }
    addTo() {
      return this
    }
    remove() {
      this.removed = true
    }
  },
}))

import { routeSketchModule, upTo } from './useRouteSketch'
import type { RouteSpan } from './useRouteEditor'

const A: LngLat = [-122, 37]
const B: LngLat = [-122, 37.1]
const C: LngLat = [-122, 37.3]

describe('upTo', () => {
  it('runs a share of the way along the new part and keeps the old', () => {
    const half = upTo([A, B, C], 1, 0.5)
    expect(half.slice(0, 2)).toEqual([A, B])
    expect(half[2][1]).toBeCloseTo(37.2, 5)
    expect(upTo([A, B, C], 0, 1)).toEqual([A, B, C])
  })
})

describe('routeSketchModule', () => {
  const state = { points: [] as LngLat[], spans: [] as RouteSpan[], editing: false }
  const setData = vi.fn()
  const map = {
    addSource: vi.fn(),
    addLayer: vi.fn(),
    getLayer: () => undefined,
    getLayersOrder: () => ['background', 'label_city'],
    getSource: () => ({ setData }),
    setPaintProperty: vi.fn(),
  }
  const module = routeSketchModule({ points: () => state.points, spans: () => state.spans, editing: () => state.editing })
  const drawn = () => setData.mock.calls.at(-1)![0].features.map((f: { properties: { kind: string }; geometry: { coordinates: LngLat[] } }) => [f.properties.kind, f.geometry.coordinates])

  beforeEach(() => {
    Object.assign(state, { points: [], spans: [], editing: false })
    markers.length = 0
    vi.clearAllMocks()
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    module.attach(map as unknown as MapLibreMap)
  })

  afterEach(() => {
    module.detach()
    vi.unstubAllGlobals()
  })

  it('goes under the names of towns', () => {
    for (const [, before] of map.addLayer.mock.calls) expect(before).toBe('label_city')
  })

  it('marks both ends and dashes the stretches that follow no railway', () => {
    state.points = [A, B, C]
    state.spans = [{ from: 0, to: 1, provenance: { wayId: 1, state: 'existing' } }, { from: 1, to: 2, provenance: 'free' }]
    module.sync(map as unknown as MapLibreMap)
    expect(drawn()).toEqual([['route', [A, B, C]], ['free', [B, C]]])
    expect(markers.filter((m) => !m.removed).map((m) => m.at)).toEqual([A, C])
  })

  it('never runs backwards when a frame is stamped before the reveal began', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('requestAnimationFrame', (step: FrameRequestCallback) => frames.push(step))
    state.points = [A]
    module.sync(map as unknown as MapLibreMap)
    state.points = [A, B, C]
    module.sync(map as unknown as MapLibreMap)
    frames[0](performance.now() - 5_000)
    expect(markers.filter((m) => !m.removed).map((m) => m.at)).toEqual([A, A])
  })

  it('stands aside while terra-draw draws the line being dragged', () => {
    state.points = [A, B]
    state.editing = true
    module.sync(map as unknown as MapLibreMap)
    expect(map.setPaintProperty).toHaveBeenCalledWith('route-sketch-line', 'line-opacity', 0)
  })

  it('takes the marks away with the route', () => {
    state.points = [A, B]
    module.sync(map as unknown as MapLibreMap)
    state.points = []
    module.sync(map as unknown as MapLibreMap)
    expect(markers.every((m) => m.removed)).toBe(true)
    expect(drawn()).toEqual([])
  })
})
