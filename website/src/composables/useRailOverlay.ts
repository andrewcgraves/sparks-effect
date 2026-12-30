import { addProtocol } from 'maplibre-gl'
import { ref, type Ref } from 'vue'
import type { ExpressionSpecification, FilterSpecification, Map } from 'maplibre-gl'
import type { MapModule } from './mapLifecycle'
import { addLayerUnderLabels } from './layerStack'
import { railTilesUrl } from '../railTilesUrl'
import { readThemeToken } from '../themeTokens'

import {
  RAIL_CONSTRUCTION_LAYER_ID,
  RAIL_EXISTING_LAYER_ID,
  RAIL_HOVER_LAYER_ID,
  RAIL_PROPOSED_LAYER_ID,
  RAIL_SOURCE_ID,
  RAIL_YARD_LAYER_ID,
} from './railLayerIds'

export { RAIL_CONSTRUCTION_LAYER_ID, RAIL_EXISTING_LAYER_ID, RAIL_PROPOSED_LAYER_ID } from './railLayerIds'
export const RAIL_SOURCE_LAYER = 'rail'
// Tracks that lead nowhere between two places: a tangle from far out, and
// drawn once close enough to tell one from the next.
export const RAIL_YARD_SERVICES = ['yard', 'spur', 'siding', 'crossover']
export const RAIL_YARD_MIN_ZOOM = 11.5
export const PMTILES_PROTOCOL = 'pmtiles'
const byZoom = (far: number, mid: number, near: number): ExpressionSpecification =>
  ['interpolate', ['linear'], ['zoom'], 5, far, 9, mid, 14, near]
export const RAIL_EXISTING_WIDTH = byZoom(1, 1.8, 2.6)
export const RAIL_PLANNED_WIDTH = byZoom(1, 1.6, 2.4)
export const RAIL_YARD_WIDTH = 1
export const RAIL_HOVER_WIDTH = byZoom(7, 9, 12)
export const RAIL_HOVER_OPACITY = 0.35
const RAIL_LAYER_IDS = [
  RAIL_HOVER_LAYER_ID,
  RAIL_YARD_LAYER_ID,
  RAIL_EXISTING_LAYER_ID,
  RAIL_CONSTRUCTION_LAYER_ID,
  RAIL_PROPOSED_LAYER_ID,
]
const NO_RAIL: FilterSpecification = ['==', ['get', 'name'], '']

export function hoverFilter(name: string | undefined): FilterSpecification {
  return name ? ['==', ['get', 'name'], name] : NO_RAIL
}

export interface RailOverlayModule extends MapModule {
  available: boolean
  // Some of the railways in view could not be loaded, so what is drawn is not
  // all there is.
  failed: Readonly<Ref<boolean>>
  reload: () => void
}

let protocolRegistration: Promise<void> | null = null

// MapLibre protocols are registered once per page, not per map, and the
// pmtiles package is only pulled in here so the builder's route is the one
// chunk that carries it.
export function registerPmtilesProtocol(url: string): Promise<void> {
  return (protocolRegistration ??= Promise.all([import('pmtiles'), import('../rail/railArchive')]).then(([{ Protocol }, { railArchive }]) => {
    const protocol = new Protocol()
    protocol.add(railArchive(url))
    addProtocol(PMTILES_PROTOCOL, protocol.tile)
  }))
}

function sourceUrl(url: string): string {
  return `${PMTILES_PROTOCOL}://${url}`
}

function addRailLayers(map: Map, url: string, hovered: string | undefined): void {
  // Railways that are there read solid, in ink; planned ones are the same ink
  // broken into dashes, long for construction and short for proposed, as
  // OpenRailwayMap has them. Every state can be followed, so none is faint.
  const ink = readThemeToken('--color-ink-muted')
  map.addSource(RAIL_SOURCE_ID, { type: 'vector', url: sourceUrl(url) })
  const line = { type: 'line' as const, source: RAIL_SOURCE_ID, 'source-layer': RAIL_SOURCE_LAYER }
  const round = { 'line-join': 'round' as const, 'line-cap': 'round' as const }
  const isYard: ExpressionSpecification = ['in', ['get', 'service'], ['literal', RAIL_YARD_SERVICES]]
  const isPlanned: ExpressionSpecification = ['in', ['get', 'railway'], ['literal', ['construction', 'proposed']]]
  addLayerUnderLabels(map, {
    ...line,
    id: RAIL_HOVER_LAYER_ID,
    filter: hoverFilter(hovered),
    layout: round,
    paint: { 'line-color': readThemeToken('--color-coral'), 'line-width': RAIL_HOVER_WIDTH, 'line-opacity': RAIL_HOVER_OPACITY },
  })
  addLayerUnderLabels(map, {
    ...line,
    id: RAIL_YARD_LAYER_ID,
    minzoom: RAIL_YARD_MIN_ZOOM,
    filter: isYard,
    layout: round,
    paint: { 'line-color': ink, 'line-width': RAIL_YARD_WIDTH, 'line-opacity': 0.6 },
  })
  addLayerUnderLabels(map, {
    ...line,
    id: RAIL_EXISTING_LAYER_ID,
    filter: ['all', ['!', isPlanned], ['!', isYard]],
    layout: round,
    paint: { 'line-color': ink, 'line-width': RAIL_EXISTING_WIDTH },
  })
  // Butt caps on the dashed states: a round cap adds half a width to each
  // dash, and the short proposed pattern would close up into a solid line.
  addLayerUnderLabels(map, {
    ...line,
    id: RAIL_CONSTRUCTION_LAYER_ID,
    filter: ['==', ['get', 'railway'], 'construction'],
    layout: { 'line-join': 'round', 'line-cap': 'butt' },
    paint: { 'line-color': ink, 'line-width': RAIL_PLANNED_WIDTH, 'line-dasharray': [4, 2] },
  })
  addLayerUnderLabels(map, {
    ...line,
    id: RAIL_PROPOSED_LAYER_ID,
    filter: ['==', ['get', 'railway'], 'proposed'],
    layout: { 'line-join': 'round', 'line-cap': 'butt' },
    paint: { 'line-color': ink, 'line-width': RAIL_PLANNED_WIDTH, 'line-dasharray': [1.5, 1.5] },
  })
}

function removeRailLayers(map: Map): void {
  for (const id of RAIL_LAYER_IDS) map.removeLayer(id)
  map.removeSource(RAIL_SOURCE_ID)
}

export function railOverlayModule(
  url: string | null = railTilesUrl(),
  hoveredName: () => string | undefined = () => undefined,
): RailOverlayModule {
  // Bumped on every attach and detach, so a protocol registration that lands
  // after the map has gone adds nothing to it.
  let generation = 0
  let map: Map | null = null
  const failed = ref(false)

  // The source and each of its tiles say so here with the source's id. The map
  // view reports it.
  function onError(event: { error?: unknown; sourceId?: string }): void {
    if (event.sourceId === RAIL_SOURCE_ID) failed.value = true
  }

  function onMoveEnd(): void {
    if (failed.value) reload()
  }

  // setUrl is no use for a tile that failed: MapLibre marks it as loading and
  // then waits for a request nobody sent, with no error and no idle. A new
  // source starts with new tiles.
  function reload(): void {
    failed.value = false
    if (url === null || !map?.getSource(RAIL_SOURCE_ID)) return
    removeRailLayers(map)
    addRailLayers(map, url, hoveredName())
  }

  return {
    available: url !== null,
    failed,
    reload,
    deps: hoveredName,
    isReady: (styleLoaded) => styleLoaded && url !== null,
    attach: (target) => {
      if (url === null) return
      const mine = ++generation
      map = target
      target.on('error', onError)
      target.on('moveend', onMoveEnd)
      void registerPmtilesProtocol(url).then(() => {
        if (mine === generation) addRailLayers(target, url, hoveredName())
      })
    },
    sync: (target) => {
      if (target.getLayer(RAIL_HOVER_LAYER_ID)) target.setFilter(RAIL_HOVER_LAYER_ID, hoverFilter(hoveredName()))
    },
    detach: () => {
      generation++
      map?.off('error', onError)
      map?.off('moveend', onMoveEnd)
      map = null
      failed.value = false
    },
  }
}
