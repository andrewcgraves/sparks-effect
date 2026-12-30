import { Marker, type GeoJSONSource, type Map } from 'maplibre-gl'
import type { Feature, LineString } from 'geojson'
import type { MapModule } from './mapLifecycle'
import { addLayerUnderLabels } from './layerStack'
import { ROUTE_SKETCH_CASING_LAYER_ID, ROUTE_SKETCH_FREE_LAYER_ID, ROUTE_SKETCH_LINE_LAYER_ID } from './railLayerIds'
import { DRAWN_ROUTE_WIDTH, type RouteSpan } from './useRouteEditor'
import { chainageAlong } from '../chainage'
import type { LngLat } from '../rail/railGraph'
import { readThemeToken } from '../themeTokens'

export const ROUTE_SKETCH_SOURCE_ID = 'route-sketch'
export const REVEAL_MS = 650

export interface RouteSketchInputs {
  points: () => LngLat[]
  spans: () => RouteSpan[]
  // Terra-draw draws the line itself while its points can be dragged, so that
  // it moves with the pointer.
  editing: () => boolean
}

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function upTo(points: LngLat[], from: number, share: number): LngLat[] {
  if (share >= 1 || from >= points.length - 1) return points
  const tail = points.slice(from)
  const chainage = chainageAlong(tail)
  const reach = chainage[chainage.length - 1] * share
  const next = Math.max(1, chainage.findIndex((c) => c >= reach))
  const run = chainage[next] - chainage[next - 1]
  const t = run > 0 ? (reach - chainage[next - 1]) / run : 1
  const [a, b] = [tail[next - 1], tail[next]]
  return [...points.slice(0, from), ...tail.slice(0, next), [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]]
}

function endMarker(kind: 'start' | 'end'): HTMLElement {
  const el = document.createElement('div')
  el.className = `route-end route-end-${kind}`
  el.setAttribute('aria-hidden', 'true')
  return el
}

// The route as the author sees it: a cased line, a dot at each end, and new
// track running out from the last click to the next.
export function routeSketchModule(inputs: RouteSketchInputs): MapModule {
  let map: Map | null = null
  let start: Marker | null = null
  let end: Marker | null = null
  let shown: LngLat[] = []
  let frame = 0

  function setLine(points: LngLat[], whole: LngLat[]): void {
    const line = (coordinates: LngLat[], kind: string): Feature<LineString> => ({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates },
      properties: { kind },
    })
    const features = points.length >= 2 ? [line(points, 'route')] : []
    if (points === whole) {
      for (const span of inputs.spans()) {
        if (span.provenance === 'free') features.push(line(whole.slice(span.from, span.to + 1), 'free'))
      }
    }
    map?.getSource<GeoJSONSource>(ROUTE_SKETCH_SOURCE_ID)?.setData({ type: 'FeatureCollection', features })
  }

  function place(marker: Marker | null, kind: 'start' | 'end', at: LngLat | undefined): Marker | null {
    if (!at || !map) {
      marker?.remove()
      return null
    }
    if (marker) return marker.setLngLat(at)
    return new Marker({ element: endMarker(kind) }).setLngLat(at).addTo(map)
  }

  function draw(): void {
    if (!map) return
    cancelAnimationFrame(frame)
    const points = inputs.points()
    const grew = shown.length > 0 && points.length > shown.length && shown.every((p, i) => p[0] === points[i][0] && p[1] === points[i][1])
    const from = Math.max(0, shown.length - 1)
    shown = points
    start = place(start, 'start', points[0])
    const editing = inputs.editing()
    map.setPaintProperty(ROUTE_SKETCH_LINE_LAYER_ID, 'line-opacity', editing ? 0 : 1)
    map.setPaintProperty(ROUTE_SKETCH_CASING_LAYER_ID, 'line-opacity', editing ? 0 : 1)
    const finish = () => {
      setLine(points, points)
      end = place(end, 'end', points.length >= 2 ? points[points.length - 1] : undefined)
    }
    if (!grew || editing || reducedMotion()) return finish()
    const began = performance.now()
    const step = (now: number) => {
      // A frame is stamped when it was due, which can be before this began.
      const t = Math.min(1, Math.max(0, now - began) / REVEAL_MS)
      if (t >= 1) return finish()
      const partial = upTo(points, from, 1 - (1 - t) ** 3)
      setLine(partial, points)
      end = place(end, 'end', partial[partial.length - 1])
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
  }

  return {
    deps: () => [inputs.points(), inputs.spans(), inputs.editing()],
    isReady: (styleLoaded) => styleLoaded,
    attach: (target) => {
      map = target
      const accent = readThemeToken('--color-coral')
      target.addSource(ROUTE_SKETCH_SOURCE_ID, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      const line = {
        type: 'line' as const,
        source: ROUTE_SKETCH_SOURCE_ID,
        layout: { 'line-join': 'round' as const, 'line-cap': 'round' as const },
      }
      addLayerUnderLabels(target, {
        ...line,
        id: ROUTE_SKETCH_CASING_LAYER_ID,
        paint: { 'line-color': '#ffffff', 'line-width': DRAWN_ROUTE_WIDTH + 5 },
      })
      addLayerUnderLabels(target, {
        ...line,
        id: ROUTE_SKETCH_LINE_LAYER_ID,
        filter: ['==', ['get', 'kind'], 'route'],
        paint: { 'line-color': accent, 'line-width': DRAWN_ROUTE_WIDTH },
      })
      // White dashes over the line where it follows nothing.
      addLayerUnderLabels(target, {
        ...line,
        id: ROUTE_SKETCH_FREE_LAYER_ID,
        layout: { 'line-cap': 'butt' },
        filter: ['==', ['get', 'kind'], 'free'],
        paint: { 'line-color': '#ffffff', 'line-width': DRAWN_ROUTE_WIDTH - 2, 'line-dasharray': [2, 2] },
      })
      draw()
    },
    sync: draw,
    detach: () => {
      cancelAnimationFrame(frame)
      start?.remove()
      end?.remove()
      start = end = null
      shown = []
      map = null
    },
  }
}
