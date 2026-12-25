import type { Map, MapGeoJSONFeature } from 'maplibre-gl'
import { RAIL_CLICK_LAYER_IDS } from '../composables/railLayerIds'
import { railNetwork, railState } from './railGraph'
import type { LngLat, RailHit } from './railGraph'
import { lngLatToPixel, metresPerPixel, pixelToLngLat } from './tileMath'

const SCREEN_TILE_PX = 512
// Zoomed out, a city's trams and metro sit within a pointer's reach of its main
// line, and across a region it is the main line that is meant.
const LOCAL_MAX_ZOOM = 11
const LOCAL_HANDICAP_PX = 12

// The railway nearest the pointer among those drawn on the map. Zoomed out
// there is no graph of what is on screen, and none is needed to point at a
// line the author can see; the click is placed on full-detail track after.
export function seenRailAt(
  map: Pick<Map, 'getLayer' | 'queryRenderedFeatures' | 'getZoom'>,
  at: { lng: number; lat: number; x: number; y: number },
  radiusPx: number,
): RailHit | null {
  const layers = RAIL_CLICK_LAYER_IDS.filter((id) => map.getLayer(id))
  if (layers.length === 0) return null
  const zoom = map.getZoom()
  const pointer = lngLatToPixel([at.lng, at.lat], zoom, SCREEN_TILE_PX)
  let best: { px: number; rank: number; point: [number, number]; feature: MapGeoJSONFeature } | null = null
  const box: [[number, number], [number, number]] = [[at.x - radiusPx, at.y - radiusPx], [at.x + radiusPx, at.y + radiusPx]]
  for (const feature of map.queryRenderedFeatures(box, { layers })) {
    const lines = feature.geometry.type === 'LineString'
      ? [feature.geometry.coordinates]
      : feature.geometry.type === 'MultiLineString' ? feature.geometry.coordinates : []
    const handicap = zoom < LOCAL_MAX_ZOOM && railNetwork(feature.properties) !== 'main' ? LOCAL_HANDICAP_PX : 0
    for (const line of lines) {
      let from = lngLatToPixel(line[0] as LngLat, zoom, SCREEN_TILE_PX)
      for (let i = 1; i < line.length; i++) {
        const to = lngLatToPixel(line[i] as LngLat, zoom, SCREEN_TILE_PX)
        const point = nearestOnSegment(pointer, from, to)
        const px = Math.hypot(point[0] - pointer[0], point[1] - pointer[1])
        const rank = px + handicap
        if (px <= radiusPx && (!best || rank < best.rank)) best = { px, rank, point, feature }
        from = to
      }
    }
  }
  if (!best) return null
  const { name } = best.feature.properties
  return {
    point: pixelToLngLat(best.point, zoom, SCREEN_TILE_PX),
    offsetM: best.px * metresPerPixel(at.lat, zoom, SCREEN_TILE_PX),
    wayId: Number(best.feature.id ?? 0),
    name: typeof name === 'string' ? name : undefined,
    state: railState(best.feature.properties),
    network: railNetwork(best.feature.properties),
  }
}

function nearestOnSegment(p: [number, number], a: [number, number], b: [number, number]): [number, number] {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const lengthSq = dx * dx + dy * dy
  const t = lengthSq > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq)) : 0
  return [a[0] + t * dx, a[1] + t * dy]
}
