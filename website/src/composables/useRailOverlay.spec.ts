import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Map } from 'maplibre-gl'

const { mockAddProtocol, mockAddArchive, mockTile } = vi.hoisted(() => ({
  mockAddProtocol: vi.fn(),
  mockAddArchive: vi.fn(),
  mockTile: vi.fn(),
}))

vi.mock('maplibre-gl', () => ({ addProtocol: mockAddProtocol }))
vi.mock('pmtiles', async (importOriginal) => ({
  ...await importOriginal<typeof import('pmtiles')>(),
  Protocol: class {
    tile = mockTile
    add = mockAddArchive
  },
}))

import {
  PMTILES_PROTOCOL,
  RAIL_CONSTRUCTION_LAYER_ID,
  RAIL_EXISTING_LAYER_ID,
  RAIL_YARD_MIN_ZOOM,
  hoverFilter,
  RAIL_PROPOSED_LAYER_ID,
  RAIL_SOURCE_LAYER,
  railOverlayModule,
} from './useRailOverlay'
import { THEME_TOKEN_FALLBACKS } from '../themeTokens'
import { RAIL_HOVER_LAYER_ID, RAIL_SOURCE_ID, RAIL_YARD_LAYER_ID } from './railLayerIds'

const URL = 'https://rail.example.net/rail-latest.pmtiles'

function makeMap() {
  const handlers: Record<string, ((event: object) => void)[]> = {}
  let source: object | undefined
  const layers: { id: string; filter?: unknown; paint?: Record<string, unknown>; minzoom?: number; 'source-layer'?: string }[] = []
  return {
    layers,
    on: (type: string, handler: (event: object) => void) => { (handlers[type] ??= []).push(handler) },
    off: (type: string, handler: (event: object) => void) => { handlers[type] = (handlers[type] ?? []).filter((h) => h !== handler) },
    fire: (type: string, event: object = {}) => handlers[type]?.forEach((handler) => handler(event)),
    getSource: (id: string) => (id === RAIL_SOURCE_ID ? source : undefined),
    addSource: vi.fn((_id: string, spec: object) => { source = spec }),
    // As MapLibre does, which will not take a source from under a layer.
    removeSource: vi.fn(() => {
      if (layers.length > 0) throw new Error('a layer is still using it')
      source = undefined
    }),
    removeLayer: vi.fn((id: string) => { layers.splice(layers.findIndex((l) => l.id === id), 1) }),
    addLayer: vi.fn((spec: (typeof layers)[number]) => layers.push(spec)),
    getLayer: vi.fn((id: string) => layers.find((l) => l.id === id)),
    getLayersOrder: () => ['background', ...layers.map((l) => l.id)],
    setFilter: vi.fn(),
  }
}

type MockMap = ReturnType<typeof makeMap>

function attach(module: ReturnType<typeof railOverlayModule>, map: MockMap) {
  module.attach(map as unknown as Map)
}

describe('railOverlayModule', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('is inert, and says so, without a tiles URL', async () => {
    const map = makeMap()
    const module = railOverlayModule(null)
    expect(module.available).toBe(false)
    expect(module.isReady(true)).toBe(false)
    attach(module, map)
    await vi.dynamicImportSettled()
    expect(map.addSource).not.toHaveBeenCalled()
    expect(mockAddProtocol).not.toHaveBeenCalled()
  })

  it('registers the pmtiles protocol and draws every railway from the rail layer once the style is up', async () => {
    const map = makeMap()
    const module = railOverlayModule(URL)
    expect(module.available).toBe(true)
    expect(module.isReady(false)).toBe(false)
    expect(module.isReady(true)).toBe(true)

    attach(module, map)
    await vi.dynamicImportSettled()

    expect(mockAddProtocol).toHaveBeenCalledWith(PMTILES_PROTOCOL, mockTile)
    // One the protocol made for itself would never get over a failed read.
    expect(mockAddArchive.mock.calls[0][0].source.getKey()).toBe(URL)
    expect(map.addSource).toHaveBeenCalledWith(RAIL_SOURCE_ID, { type: 'vector', url: `${PMTILES_PROTOCOL}://${URL}` })
    const layer = (id: string) => map.layers.find((l) => l.id === id)!
    expect(map.layers.map((l) => l.id).sort()).toEqual(
      [RAIL_CONSTRUCTION_LAYER_ID, RAIL_EXISTING_LAYER_ID, RAIL_HOVER_LAYER_ID, RAIL_PROPOSED_LAYER_ID, RAIL_YARD_LAYER_ID].sort(),
    )
    for (const l of map.layers) expect(l['source-layer']).toBe(RAIL_SOURCE_LAYER)
    const [existing, construction, proposed] = [RAIL_EXISTING_LAYER_ID, RAIL_CONSTRUCTION_LAYER_ID, RAIL_PROPOSED_LAYER_ID].map(layer)
    // A railway that vanished as the map zoomed out read as a fault, so every
    // one a route can follow is there at every zoom; only yards wait.
    for (const l of [existing, construction, proposed]) expect(l.minzoom).toBeUndefined()
    expect(layer(RAIL_YARD_LAYER_ID).minzoom).toBe(RAIL_YARD_MIN_ZOOM)
    expect(existing.paint?.['line-dasharray']).toBeUndefined()
    for (const l of [existing, construction, proposed]) {
      expect(l.paint?.['line-color']).toBe(THEME_TOKEN_FALLBACKS['--color-ink-muted'])
    }
    expect(construction.filter).toEqual(['==', ['get', 'railway'], 'construction'])
    expect(proposed.filter).toEqual(['==', ['get', 'railway'], 'proposed'])
    // Long dashes for construction, short for proposed: the two are told
    // apart by pattern, as OpenRailwayMap does.
    const longDash = construction.paint?.['line-dasharray'] as number[]
    const shortDash = proposed.paint?.['line-dasharray'] as number[]
    expect(longDash[0]).toBeGreaterThan(shortDash[0])
  })

  it('lights up the whole of the railway under the pointer, and nothing when it has no name', async () => {
    const map = makeMap()
    let hovered: string | undefined = 'Peninsula Subdivision'
    const module = railOverlayModule(URL, () => hovered)
    attach(module, map)
    module.sync(map as unknown as Map)
    expect(map.setFilter).not.toHaveBeenCalled()
    await vi.dynamicImportSettled()
    module.sync(map as unknown as Map)
    expect(map.setFilter).toHaveBeenLastCalledWith(RAIL_HOVER_LAYER_ID, ['==', ['get', 'name'], 'Peninsula Subdivision'])
    hovered = undefined
    module.sync(map as unknown as Map)
    expect(map.setFilter).toHaveBeenLastCalledWith(RAIL_HOVER_LAYER_ID, hoverFilter(undefined))
  })

  // The registration is remembered for the life of the module, so this test
  // starts the module afresh to count from zero.
  it('registers the protocol once however many maps attach', async () => {
    vi.resetModules()
    const { railOverlayModule: freshModule } = await import('./useRailOverlay')
    const first = makeMap()
    const second = makeMap()
    attach(freshModule(URL), first)
    attach(freshModule(URL), second)
    await vi.dynamicImportSettled()
    expect(mockAddProtocol).toHaveBeenCalledTimes(1)
    expect(first.addSource).toHaveBeenCalledTimes(1)
    expect(second.addSource).toHaveBeenCalledTimes(1)
  })

  describe('when railways fail to load', () => {
    async function attached() {
      const map = makeMap()
      const module = railOverlayModule(URL)
      attach(module, map)
      await vi.dynamicImportSettled()
      return { map, module }
    }

    it('says so for its own source and no other', async () => {
      const { map, module } = await attached()
      map.fire('error', { error: new Error('basemap tile'), sourceId: 'openmaptiles' })
      map.fire('error', { error: new Error('glyphs') })
      expect(module.failed.value).toBe(false)
      map.fire('error', { error: new Error('railway tile'), sourceId: RAIL_SOURCE_ID })
      expect(module.failed.value).toBe(true)
    })

    it('starts again with a new source when told to, and on the next move', async () => {
      const { map, module } = await attached()
      const drawn = map.layers.map((l) => l.id)
      map.fire('moveend')
      expect(map.removeSource).not.toHaveBeenCalled()
      for (const again of [() => module.reload(), () => map.fire('moveend')]) {
        map.addSource.mockClear()
        map.removeSource.mockClear()
        map.fire('error', { sourceId: RAIL_SOURCE_ID })
        again()
        expect(module.failed.value).toBe(false)
        expect(map.removeSource).toHaveBeenCalledTimes(1)
        expect(map.addSource.mock.calls).toEqual([[RAIL_SOURCE_ID, { type: 'vector', url: `${PMTILES_PROTOCOL}://${URL}` }]])
        expect(map.layers.map((l) => l.id)).toEqual(drawn)
      }
    })

    it('keeps the railway under the pointer lit when it starts again', async () => {
      const map = makeMap()
      const module = railOverlayModule(URL, () => 'Peninsula Subdivision')
      attach(module, map)
      await vi.dynamicImportSettled()
      module.reload()
      expect(map.layers.find((l) => l.id === RAIL_HOVER_LAYER_ID)?.filter).toEqual(hoverFilter('Peninsula Subdivision'))
    })

    it('leaves the map alone when told to before the railways were added', async () => {
      const map = makeMap()
      const module = railOverlayModule(URL)
      attach(module, map)
      module.reload()
      expect(map.addSource).not.toHaveBeenCalled()
      await vi.dynamicImportSettled()
      expect(map.addSource).toHaveBeenCalledTimes(1)
    })

    it('forgets it on detach, and hears no more from that map', async () => {
      const { map, module } = await attached()
      map.fire('error', { sourceId: RAIL_SOURCE_ID })
      module.detach()
      expect(module.failed.value).toBe(false)
      map.fire('error', { sourceId: RAIL_SOURCE_ID })
      expect(module.failed.value).toBe(false)
    })
  })

  it('adds nothing to a map it was detached from while the protocol was still loading', async () => {
    const map = makeMap()
    const module = railOverlayModule(URL)
    attach(module, map)
    module.detach()
    await vi.dynamicImportSettled()
    expect(map.addSource).not.toHaveBeenCalled()
  })
})
