import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import type { Map } from 'maplibre-gl'
import type { GeoJSONStoreFeatures, HexColor, TerraDraw, TerraDrawLineStringMode, TerraDrawMouseEvent } from 'terra-draw'
import type { Position } from 'geojson'
import type { MapModule } from './mapLifecycle'
import { latestAttempt } from './latestAttempt'
import { layerAboveInStack } from './layerStack'
import { RAIL_EXISTING_LAYER_ID, ROUTE_EDITOR_LAYER_IDS, ROUTE_EDITOR_PREFIX } from './railLayerIds'
import type { RailOverlayModule } from './useRailOverlay'
import { chainageAlong } from '../chainage'
import { reportDataFailure } from '../errorReporting'
import { RailGraph } from '../rail/railGraph'
import type { Bbox, LngLat, RailHit, RailState, RailTileSource, RailWalk } from '../rail/railGraph'
import { seenRailAt } from '../rail/seenRail'
import { metresPerPixel } from '../rail/tileMath'
import { TRUNK_MAX_M, TRUNK_MIN_M, TrunkRouter } from '../rail/trunkRoute'
import { railTilesUrl } from '../railTilesUrl'
import { dropRepeatedPoints } from '../routeGeometry'
import { THEME_TOKEN_FALLBACKS, readThemeToken, type ThemeTokenName } from '../themeTokens'

export type EditorMode = 'easy' | 'advanced'

export interface RailSpan {
  wayId: number
  name?: string
  state: RailState
}

export type SpanProvenance = RailSpan | 'free'

export interface RouteSpan {
  from: number
  to: number
  provenance: SpanProvenance
  // The railways it follows, the longest stretch first.
  names?: string[]
}

export interface HoveredRail {
  name?: string
  state: RailState
  x: number
  y: number
}

interface Snapped {
  clicked: LngLat
  hit: RailHit | null
  walk: RailWalk | null
}

export type SnapNote =
  | { kind: 'snapped'; label: string }
  | { kind: 'free'; unjoined?: boolean }
  // Not taken, because the railways it might be on would not load.
  | { kind: 'unloaded'; click: TerraDrawMouseEvent }

export interface RouteEditorOptions {
  coordinates: Ref<LngLat[]>
  setCoordinates: (points: LngLat[]) => void
  readOnly: () => boolean
  tilesUrl?: string | null
  // The railways as drawn. Without it they are taken to have loaded.
  overlay?: Pick<RailOverlayModule, 'failed' | 'reload'>
}

export { ROUTE_EDITOR_LAYER_IDS, ROUTE_EDITOR_PREFIX } from './railLayerIds'
export const LINE_MODE = 'linestring'
export const POINT_MODE = 'point'
const HANDLE_GAP_PX = 14
const DRAWN_WAIT_MS = 15_000
export const SELECT_MODE = 'select'
export const STATIC_MODE = 'static'

export const SNAP_RADIUS_PX = 30
export const GRAPH_MIN_ZOOM = 12
export const GRAPH_MARGIN = 0.2
export const GRAPH_DEBOUNCE_MS = 250
export const WALK_MIN_BUDGET_M = 500
export const WALK_BUDGET_FACTOR = 3
export const SNAP_CANDIDATES = 3
const SEEN_CANDIDATES = 12
// How far either side of the straight run between two clicks to look for the
// railway joining them on full-detail tiles, tried in turn. A longer span has
// too many of those tiles to a wide search, and TrunkRouter does that part.
export const FOLLOW_MARGINS_M = [4_000, 15_000]
const WIDE_MARGIN_MAX_M = 40_000
const EXACT_MAX_M = 120_000
// Close enough to the straight run to be taken without looking for a shorter
// way: a search kept to a narrow strip can come back the long way round.
const DIRECT_FACTOR = 1.5
// A click placed on a line seen zoomed out is this many screen pixels from the
// track it stands for, at most, once the tiles' own rounding is counted.
const SEEN_SLACK_PX = 6
const SEEN_MIN_M = 60

export function followMarginsM(spanM: number): number[] {
  if (spanM > EXACT_MAX_M) return []
  return spanM > WIDE_MARGIN_MAX_M ? FOLLOW_MARGINS_M.slice(0, 1) : FOLLOW_MARGINS_M
}
export const COORDINATE_PRECISION = 9
export const UNDO_LIMIT = 50
// Over the route map's line width, and in the accent of the primary action:
// the route being drawn is the strongest stroke on the map, over every
// railway it follows.
export const DRAWN_ROUTE_WIDTH = 5
// MapLibre's zoom counts 512 px tiles, whatever the vector tiles' extent is.
const SCREEN_TILE_PX = 512
const MAX_LAT = 85

interface UndoEntry {
  points: LngLat[]
  spans: RouteSpan[]
}

export function snapLabel(hit: Pick<RailHit, 'name' | 'state'>): string {
  if (hit.name) return `Snapped to ${hit.name}`
  switch (hit.state) {
    case 'construction':
      return 'Snapped to a railway under construction'
    case 'proposed':
      return 'Snapped to a proposed railway'
    default:
      return 'Snapped to a railway'
  }
}

export function viewportBbox(map: Pick<Map, 'getBounds'>, margin: number): Bbox {
  const bounds = map.getBounds()
  const w = bounds.getWest()
  const s = bounds.getSouth()
  const e = bounds.getEast()
  const n = bounds.getNorth()
  const dx = (e - w) * margin
  const dy = (n - s) * margin
  return [
    Math.max(-180, w - dx),
    Math.max(-MAX_LAT, s - dy),
    Math.min(180, e + dx),
    Math.min(MAX_LAT, n + dy),
  ]
}

function boxAround([lng, lat]: LngLat, radiusM: number): Bbox {
  const dLat = radiusM / 111_000
  const dLng = dLat / Math.cos((lat * Math.PI) / 180)
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat]
}

function samePoint(a: LngLat, b: LngLat): boolean {
  return a[0] === b[0] && a[1] === b[1]
}

function sameCoordinates(a: LngLat[], b: LngLat[]): boolean {
  return a.length === b.length && a.every((p, i) => samePoint(p, b[i]))
}

function roundTo(value: number, factor: number): number {
  return Math.round(value * factor) / factor
}

// terra-draw refuses, without a word, any feature with a coordinate finer
// than the adapter's precision (addFeatures only returns valid: false), and
// a point the rail graph hands out is a tile vertex interpolated to full
// float precision, so every point is cut to that precision before it is kept.
export function toDrawPrecision(points: number[][]): LngLat[] {
  const factor = 10 ** COORDINATE_PRECISION
  return points.map(([lng, lat]) => [roundTo(lng, factor), roundTo(lat, factor)])
}

// The adapter appends its layers once, when terra-draw starts, so anything
// added after that (the rail overlay once its tiles protocol is in, a late
// basemap label) would paint over the route. Moving each of ours to the top
// in turn keeps their own order; already on top is a no-op, which also ends
// the styledata that moveLayer itself raises.
export function raiseEditorLayers(map: Pick<Map, 'getLayersOrder' | 'moveLayer'>): void {
  const order = map.getLayersOrder()
  const ours = order.filter((id) => id.startsWith(`${ROUTE_EDITOR_PREFIX}-`))
  const tail = order.slice(order.length - ours.length)
  if (tail.every((id, i) => id === ours[i])) return
  for (const id of ours) map.moveLayer(id)
}

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

function hexToken(name: ThemeTokenName): HexColor {
  const value = readThemeToken(name)
  return (/^#[0-9a-f]{3,8}$/i.test(value) ? value : THEME_TOKEN_FALLBACKS[name]) as HexColor
}

export function useRouteEditor(options: RouteEditorOptions) {
  const tilesUrl = options.tilesUrl === undefined ? railTilesUrl() : options.tilesUrl
  const railAvailable = tilesUrl !== null
  const mode = ref<EditorMode>(railAvailable ? 'easy' : 'advanced')
  const drawing = ref(false)
  const loading = ref(railAvailable)
  const zoomedOut = ref(false)
  const following = ref(false)
  const lastSnap = ref<SnapNote | null>(null)
  const spans = ref<RouteSpan[]>([])
  const hovered = shallowRef<HoveredRail | null>(null)
  const pointsCrowded = ref(false)
  let drawnSinceMove = false
  const viewFailed = ref(false)
  const viewAttempt = latestAttempt()
  const loadFailed = computed<'click' | 'view' | null>(() => {
    if (lastSnap.value?.kind === 'unloaded') return 'click'
    return viewFailed.value || options.overlay?.failed.value ? 'view' : null
  })
  const freeSpanCount = computed(() => spans.value.filter((span) => span.provenance === 'free').length)
  // One entry per author action, taken before it lands: an easy-mode click
  // that walks a whole span is one step back, not one per point it added.
  const history = shallowRef<UndoEntry[]>([])
  const canUndo = computed(() => history.value.length > 0 && !options.readOnly())

  let map: Map | null = null
  let draw: TerraDraw | null = null
  let routeId: string | number | null = null
  let pointId: string | number | null = null
  let points: LngLat[] = []
  let shiftHeld = false
  // Bumped on every attach and detach: the terra-draw import and every tile
  // load are async, and one that lands after the map has gone must do nothing.
  let generation = 0
  let source: RailTileSource | null = null
  let trunk: TrunkRouter | null = null
  let graph: RailGraph | null = null
  let graphLoad: Promise<RailGraph> | null = null
  let loadsInFlight = 0
  let pendingLoad: ReturnType<typeof setTimeout> | null = null
  // True while this module rewrites the feature itself, so terra-draw's own
  // finish events for those rewrites are not read back as the author's edits.
  let applying = false

  function snapRadiusM(lat: number): number {
    return SNAP_RADIUS_PX * metresPerPixel(lat, map?.getZoom() ?? GRAPH_MIN_ZOOM, SCREEN_TILE_PX)
  }

  function closeEnough(): boolean {
    return map !== null && map.getZoom() >= GRAPH_MIN_ZOOM
  }

  type Pointer = Pick<TerraDrawMouseEvent, 'lng' | 'lat' | 'heldKeys' | 'containerX' | 'containerY'>

  function graphHit(event: Pointer): RailHit | null {
    if (!graph || !closeEnough()) return null
    if (mode.value === 'advanced' && (shiftHeld || event.heldKeys.includes('Shift'))) return null
    return graph.nearestPoint([event.lng, event.lat], snapRadiusM(event.lat))
  }

  function seenHit(event: Pointer): RailHit | null {
    if (!map || mode.value !== 'easy') return null
    return seenRailAt(map, { lng: event.lng, lat: event.lat, x: event.containerX, y: event.containerY }, SNAP_RADIUS_PX)
  }

  // terra-draw's snapping callback: the hover guide follows the railway, and
  // the click lands where the guide is.
  function toCustom(event: TerraDrawMouseEvent): Position | undefined {
    const hit = graphHit(event) ?? seenHit(event)
    hovered.value = hit && { name: hit.name, state: hit.state, x: event.containerX, y: event.containerY }
    return hit?.point
  }

  // The click is taken here and refused to terra-draw: its line-string mode
  // can only start a line of its own, and rewriting a line it is drawing
  // resets its drawing state (afterFeatureUpdated, terra-draw 1.37), so the
  // route is a committed feature this module appends to instead.
  function captureClick(event: TerraDrawMouseEvent): boolean {
    // One click at a time: the next is drawn from wherever this one ends up.
    if (!drawing.value || following.value) return false
    if (lastSnap.value?.kind === 'unloaded') lastSnap.value = null
    const hit = graphHit(event)
    if (!hit) {
      const seen = seenHit(event)
      if (seen) {
        void placeSeen(event, seen)
        return false
      }
      if (mode.value === 'easy' && !surelyNoRailway(event)) {
        if (railwaysShown()) void lookAgain(event)
        return false
      }
    }
    const candidates = snapCandidates(event, hit)
    const choice = chooseSnap(event, hit, candidates)
    const previous = points[points.length - 1]
    if (previous && canFollow(previous, choice, candidates)) {
      void follow(event, hit, candidates)
      return false
    }
    commitClick(choice)
    return false
  }

  // Railways still arriving, or too far out for them with none drawn: a click
  // on one would read as "no railway here" and be drawn straight, so in easy
  // mode it is not taken yet.
  function railwaysShown(): boolean {
    if (!source) return false
    if (map?.getLayer(RAIL_EXISTING_LAYER_ID)) return true
    if (!closeEnough()) {
      zoomedOut.value = true
      return false
    }
    return !loading.value
  }

  // Finding nothing at a click is an answer only once everything that would
  // show a railway there has loaded.
  function surelyNoRailway({ lng, lat }: TerraDrawMouseEvent): boolean {
    if (closeEnough()) return graph !== null && graph.has(boxAround([lng, lat], snapRadiusM(lat)))
    return drawnSinceMove && !options.overlay?.failed.value
  }

  // Loads what surelyNoRailway found missing and takes the click again. When
  // it will not load the click is refused: drawn straight, it would be saved
  // as a straight line where there may well be track.
  async function lookAgain(click: TerraDrawMouseEvent): Promise<void> {
    if (!map) return
    const mine = generation
    const moved = movedSinceNow()
    let loaded = true
    following.value = true
    try {
      if (closeEnough()) await loadGraph(boxAround([click.lng, click.lat], snapRadiusM(click.lat)))
      else await overlayDrawn(map)
    } catch (error) {
      loaded = false
      reportRailFailure(error, mine)
    } finally {
      if (mine === generation) following.value = false
    }
    const now = moved() ? null : clickNow(click)
    if (!now) return
    // What did arrive may hold the railway that was clicked.
    if (loaded || graphHit(now) || seenHit(now)) captureClick(now)
    else refuse(now)
  }

  function overlayDrawn(target: Map): Promise<void> {
    if (options.overlay?.failed.value) reloadOverlay()
    return new Promise((drawn, gaveUp) => {
      const stop = () => {
        clearTimeout(timer)
        stopWatching()
        target.off('idle', onDrawn)
      }
      const giveUp = (why: string) => {
        stop()
        gaveUp(new Error(why))
      }
      const onDrawn = () => {
        stop()
        drawnSinceMove = true
        drawn()
      }
      const timer = setTimeout(() => giveUp(`The railways were not drawn within ${DRAWN_WAIT_MS} ms`), DRAWN_WAIT_MS)
      // A source that fails changes nothing on the map, so MapLibre may draw no
      // further frame and never be idle again.
      const stopWatching = watch(
        () => options.overlay?.failed.value,
        (failed) => { if (failed) giveUp('The railways on the map would not load') },
        { flush: 'sync' },
      )
      target.once('idle', onDrawn)
    })
  }

  function reloadOverlay(): void {
    // The idle that came before the reload says nothing about what it brings.
    drawnSinceMove = false
    options.overlay?.reload()
  }

  // An undo, a clear or an import while a click's tiles were out has moved the
  // end it was drawn from, so it has nothing to join on to.
  function movedSinceNow(): () => boolean {
    const mine = generation
    const before = points
    return () => mine !== generation || points !== before || options.readOnly()
  }

  // The click where the map now has it. Zoomed out a railway is found only
  // where it is drawn, so one the map has left behind cannot be looked for.
  function clickNow(click: TerraDrawMouseEvent): TerraDrawMouseEvent | null {
    if (!map) return null
    const { lng, lat } = click
    const [w, s, e, n] = viewportBbox(map, 0)
    if (!closeEnough() && (lng < w || lng > e || lat < s || lat > n)) return null
    const { x, y } = map.project([lng, lat])
    return { ...click, containerX: x, containerY: y }
  }

  function reportRailFailure(error: unknown, mine: number): void {
    if (mine === generation) reportDataFailure('railway', error)
  }

  function refuse(click: TerraDrawMouseEvent): void {
    lastSnap.value = { kind: 'unloaded', click }
    // Railways still on their way would have the page say so instead of this.
    loading.value = false
  }

  function retry(): void {
    const refused = lastSnap.value?.kind === 'unloaded' ? clickNow(lastSnap.value.click) : null
    if (options.overlay?.failed.value) reloadOverlay()
    // The click goes first: it needs a tile or two, and the view many.
    if (refused) captureClick(refused)
    if (viewFailed.value) scheduleGraphLoad(0)
  }

  function canFollow(from: LngLat, { clicked, walk }: Snapped, candidates: RailHit[]): boolean {
    if (!graph || !source || candidates.length === 0 || samePoint(from, clicked)) return false
    const spanM = chainageAlong([from, clicked])[1]
    if (walk && (spanM < TRUNK_MIN_M || walk.lengthM <= spanM * DIRECT_FACTOR)) return false
    if (spanM > TRUNK_MAX_M) return false
    if (spanM >= TRUNK_MIN_M) return true
    return followMarginsM(spanM).some((margin) => !graph!.hasAlong(from, clicked, margin))
  }

  // A click on a railway the map draws but whose full-detail tiles are not in:
  // they are fetched round the click, and it goes on the track itself.
  async function placeSeen(event: TerraDrawMouseEvent, seen: RailHit): Promise<void> {
    if (!map || !source) return
    const mine = generation
    const moved = movedSinceNow()
    const slackM = Math.max(SEEN_MIN_M, SEEN_SLACK_PX * metresPerPixel(seen.point[1], map.getZoom(), SCREEN_TILE_PX))
    following.value = true
    let candidates: RailHit[]
    try {
      const near = await loadGraph(boxAround(seen.point, slackM))
      const hits = near.nearestPoints(seen.point, slackM, SEEN_CANDIDATES).filter((h) => h.network === seen.network)
      candidates = [...hits.filter((h) => h.wayId === seen.wayId), ...hits.filter((h) => h.wayId !== seen.wayId)].slice(0, SNAP_CANDIDATES)
    } catch (error) {
      reportRailFailure(error, mine)
      if (!moved()) refuse(event)
      return
    } finally {
      if (mine === generation) following.value = false
    }
    if (moved()) return
    // Loaded, and not there: the line as drawn is close enough to carry on from.
    if (candidates.length === 0) candidates = [seen]
    const choice = chooseSnap(event, candidates[0], candidates)
    const previous = points[points.length - 1]
    if (previous && canFollow(previous, choice, candidates)) await follow(event, candidates[0], candidates)
    else commitClick(choice)
  }

  // Only the tiles the map has shown are loaded, so two clicks with a pan or a
  // zoom between them can sit on one railway with a gap in the middle. The
  // tiles between them are fetched before the span is given up as straight.
  async function follow(event: TerraDrawMouseEvent, hit: RailHit | null, candidates: RailHit[]): Promise<void> {
    if (!graph || !source) return
    const mine = generation
    const from = points[points.length - 1]
    const moved = movedSinceNow()
    let choice = chooseSnap(event, hit, candidates)
    const spanM = chainageAlong([from, choice.clicked])[1]
    const direct = () => choice.walk !== null && (spanM < TRUNK_MIN_M || choice.walk.lengthM <= spanM * DIRECT_FACTOR)
    following.value = true
    try {
      for (const margin of followMarginsM(spanM)) {
        if (direct()) break
        const loaded = await graph.extendAlong(source, from, choice.clicked, margin)
        if (moved()) return
        if (loaded) choice = chooseSnap(event, hit, candidates)
      }
      if (!direct()) {
        trunk ??= new TrunkRouter(source)
        for (const candidate of candidates) {
          const clicked = toDrawPrecision([candidate.point])[0]
          const walk = await trunk.route(from, clicked, candidate.network)
          if (moved()) return
          if (walk && (!choice.walk || walk.lengthM < choice.walk.lengthM)) choice = { clicked, hit: candidate, walk }
          if (walk) break
        }
      }
    } catch (error) {
      reportRailFailure(error, mine)
      // Even with a walk in hand: it is the long way round, and the shorter one
      // may be on the tiles that would not load.
      if (!moved()) refuse(event)
      return
    } finally {
      if (mine === generation) following.value = false
    }
    commitClick(choice)
  }

  function walkBudgetM(from: LngLat, to: LngLat): number {
    // Three times the straight run, and never under half a kilometre: a
    // railway bending round a hill is still the one the author meant, and
    // a walk that cannot be done in that leaves a straight span, flagged.
    return Math.max(WALK_MIN_BUDGET_M, WALK_BUDGET_FACTOR * chainageAlong([from, to])[1])
  }

  // The nearest railway is not always the one the route can reach: beside
  // double track, or a siding, the click often lands nearer the other track,
  // so the nearest few ways are kept to be tried in turn.
  function snapCandidates(event: Pick<TerraDrawMouseEvent, 'lng' | 'lat'>, hit: RailHit | null): RailHit[] {
    if (mode.value !== 'easy' || !graph || !hit) return []
    return graph.nearestPoints([event.lng, event.lat], snapRadiusM(event.lat), SNAP_CANDIDATES)
  }

  function chooseSnap(event: Pick<TerraDrawMouseEvent, 'lng' | 'lat'>, hit: RailHit | null, candidates: RailHit[]): Snapped {
    const clickedAt = (h: RailHit | null): LngLat => toDrawPrecision([h ? h.point : [event.lng, event.lat]])[0]
    const previous = points[points.length - 1]
    if (!graph || !previous) return { clicked: clickedAt(hit), hit, walk: null }
    // The first the route can walk to wins. The guide still shows the nearest.
    for (const candidate of candidates) {
      const clicked = clickedAt(candidate)
      const walk = graph.trace(previous, clicked, walkBudgetM(previous, clicked))
      if (walk) return { clicked, hit: candidate, walk }
    }
    return { clicked: clickedAt(hit), hit, walk: null }
  }

  function commitClick({ clicked, hit, walk }: Snapped): void {
    const previous = points[points.length - 1]
    if (previous && samePoint(previous, clicked)) return
    record()
    if (!previous) {
      points = [clicked]
      lastSnap.value = hit ? { kind: 'snapped', label: snapLabel(hit) } : { kind: 'free' }
      render()
      pushToDraft()
      return
    }
    const from = points.length - 1
    points = dropRepeatedPoints([...points, ...(walk && hit ? toDrawPrecision(walk.points.slice(1)) : [clicked])])
    const span: RouteSpan = { from, to: points.length - 1, provenance: 'free' }
    if (walk && hit) {
      span.provenance = { wayId: hit.wayId, name: hit.name, state: hit.state }
      const names = walk.names.length > 0 ? walk.names : hit.name ? [hit.name] : []
      if (names.length > 0) span.names = names
    }
    spans.value = [...spans.value, span]
    const snapped = hit && (span.provenance !== 'free' || mode.value === 'advanced')
    lastSnap.value = snapped ? { kind: 'snapped', label: snapLabel(hit) } : { kind: 'free', ...(hit && { unjoined: true }) }
    render()
    pushToDraft()
  }

  function lineFeature(id: string | number): GeoJSONStoreFeatures {
    return {
      id,
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: points },
      properties: { mode: LINE_MODE },
    }
  }

  function render(): void {
    if (!draw) return
    applying = true
    try {
      if (pointId !== null && draw.hasFeature(pointId)) draw.removeFeatures([pointId])
      pointId = null
      if (points.length >= 2) {
        if (routeId !== null && draw.hasFeature(routeId)) {
          draw.updateFeatureGeometry(routeId, { type: 'LineString', coordinates: points })
        } else {
          routeId = draw.getFeatureId()
          draw.addFeatures([lineFeature(routeId)])
          if (draw.getMode() === SELECT_MODE) draw.selectFeature(routeId)
        }
        return
      }
      if (routeId !== null && draw.hasFeature(routeId)) draw.removeFeatures([routeId])
      routeId = null
      // A route of one point is not yet a line terra-draw will hold, so the
      // first click is shown as a point until the second makes a line of it.
      if (points.length === 1) {
        pointId = draw.getFeatureId()
        draw.addFeatures([{
          id: pointId,
          type: 'Feature',
          geometry: { type: 'Point', coordinates: points[0] },
          properties: { mode: POINT_MODE },
        }])
      }
    } finally {
      applying = false
    }
  }

  function pushToDraft(): void {
    options.setCoordinates(points)
  }

  function record(): void {
    if (options.readOnly()) return
    history.value = [...history.value, { points, spans: spans.value }].slice(-UNDO_LIMIT)
  }

  // Put back what the last action replaced. Its write-back to the draft comes
  // round again through syncFromDraft as the editor's own shape, so it is not
  // recorded as an action of its own.
  function undo(): void {
    if (!canUndo.value) return
    const entry = history.value[history.value.length - 1]
    history.value = history.value.slice(0, -1)
    points = entry.points
    spans.value = entry.spans
    lastSnap.value = null
    render()
    pushToDraft()
  }

  function adopt(coordinates: number[][]): void {
    points = dropRepeatedPoints(toDrawPrecision(coordinates))
    spans.value = []
    lastSnap.value = null
    render()
  }

  function syncFromDraft(): void {
    const external = options.coordinates.value
    if (sameCoordinates(toDrawPrecision(external), points)) return
    record()
    adopt(external)
  }

  // An edit made with terra-draw's own handles: a point dragged, a midpoint
  // pulled out, a point deleted. The provenance recorded per click cannot
  // follow indices that moved, so it is dropped rather than left wrong.
  function syncFromDraw(): void {
    if (!draw || routeId === null) return
    const feature = draw.getSnapshotFeature(routeId)
    if (!feature || feature.geometry.type !== 'LineString') return
    const edited = dropRepeatedPoints(toDrawPrecision(feature.geometry.coordinates))
    if (sameCoordinates(edited, points)) return
    // terra-draw finishes a drag once, at its end, so a drag is one step.
    record()
    points = edited
    spans.value = []
    lastSnap.value = null
    pushToDraft()
  }

  function onFinish(id: string | number): void {
    if (applying || id !== routeId) return
    syncFromDraw()
  }

  // A traced railway has a point at every bend. Zoomed out, their handles pile
  // into a solid bar nobody can grab one of, and dragging the map there would
  // move the route instead.
  function handlesOverlap(): boolean {
    if (!map || points.length < 3) return false
    const chainages = chainageAlong(points)
    const gapsM = chainages.slice(1).map((m, i) => m - chainages[i]).sort((a, b) => a - b)
    return gapsM[gapsM.length >> 1] / metresPerPixel(points[0][1], map.getZoom(), SCREEN_TILE_PX) < HANDLE_GAP_PX
  }

  function applyMode(): void {
    if (!draw) return
    draw.updateModeOptions<typeof TerraDrawLineStringMode>(LINE_MODE, { editable: mode.value === 'advanced' })
    if (options.readOnly()) {
      drawing.value = false
      enterMode(STATIC_MODE)
      return
    }
    if (drawing.value) {
      enterMode(LINE_MODE)
      return
    }
    hovered.value = null
    pointsCrowded.value = handlesOverlap()
    if (mode.value === 'advanced' && !pointsCrowded.value) {
      if (enterMode(SELECT_MODE) && routeId !== null && draw.hasFeature(routeId)) draw.selectFeature(routeId)
    } else {
      enterMode(STATIC_MODE)
    }
  }

  // terra-draw's setMode stops and restarts a mode even when it is the one
  // running, which drops the hover guide and the selection, and applyMode
  // runs on every draft change, so each click and drag would do that.
  function enterMode(name: string): boolean {
    if (!draw || draw.getMode() === name) return false
    draw.setMode(name)
    return true
  }

  function setMode(next: EditorMode): void {
    if (next === 'easy' && !railAvailable) return
    mode.value = next
  }

  function start(): void {
    if (options.readOnly()) return
    drawing.value = true
    applyMode()
  }

  function finish(): void {
    drawing.value = false
    applyMode()
  }

  // `coveredLeft` is how much of the map a panel hides, so the place lands in
  // the middle of what can be seen.
  function showPlace(center: LngLat, zoom: number, coveredLeft = 0): void {
    map?.flyTo({ center, zoom, offset: [coveredLeft / 2, 0], duration: 1400 })
  }

  function showRoute(padding: { top: number; bottom: number; left: number; right: number }): void {
    if (!map || points.length < 2) return
    const lngs = points.map((p) => p[0])
    const lats = points.map((p) => p[1])
    const corner = (of: (...values: number[]) => number): LngLat => [lngs.reduce((a, b) => of(a, b)), lats.reduce((a, b) => of(a, b))]
    // The page may have just given the map more or less room, which the map
    // itself hears about later.
    map.resize()
    map.fitBounds([corner(Math.min), corner(Math.max)], { padding, duration: 900, maxZoom: 13 })
  }

  function clear(): void {
    if (options.readOnly()) return
    if (points.length > 0) record()
    points = []
    spans.value = []
    lastSnap.value = null
    render()
    pushToDraft()
  }

  function onKey(event: KeyboardEvent): void {
    // The adapter only hears keys while the canvas has focus, and Shift is
    // pressed with the pointer on the map and the focus wherever it was.
    shiftHeld = event.shiftKey
  }

  // Ctrl+Z in a text field is that field's own undo, not the route's.
  function onUndoKey(event: KeyboardEvent): void {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
    if (event.key.toLowerCase() !== 'z' || isTextEntry(event.target)) return
    event.preventDefault()
    undo()
  }

  // A keyup that lands while another window has focus never arrives.
  function onBlur(): void {
    shiftHeld = false
  }

  function scheduleGraphLoad(delayMs: number): void {
    if (!map || !source || map.getZoom() < GRAPH_MIN_ZOOM) return
    if (pendingLoad) clearTimeout(pendingLoad)
    // Loading from the moment the map settles, not from the fetch: the author
    // is already clicking, and the wait they see is the whole of it.
    loading.value = true
    pendingLoad = setTimeout(() => {
      pendingLoad = null
      void loadViewport()
    }, delayMs)
  }

  function onStyleData(): void {
    if (map && draw) raiseEditorLayers(map)
  }

  // Idle before the railways are on the map says nothing about them.
  function onIdle(): void {
    if (!map?.getLayer(RAIL_EXISTING_LAYER_ID)) return
    drawnSinceMove = true
    settleLoading()
  }

  // Far out a click lands on a railway as drawn, so there is nothing to click
  // until they are; closer in the graph is enough.
  function settleLoading(): void {
    if (loadsInFlight > 0 || pendingLoad !== null || !source) return
    if (closeEnough() || drawnSinceMove || map?.getLayer(RAIL_EXISTING_LAYER_ID)) loading.value = false
  }

  // The map slides out from under the pointer, and the railway with it.
  function onMoveStart(): void {
    hovered.value = null
  }

  function onMoveEnd(): void {
    drawnSinceMove = false
    viewAttempt.supersede()
    viewFailed.value = false
    if (lastSnap.value?.kind === 'unloaded' && !clickNow(lastSnap.value.click)) lastSnap.value = null
    zoomedOut.value = map !== null && map.getZoom() < GRAPH_MIN_ZOOM
    applyMode()
    scheduleGraphLoad(GRAPH_DEBOUNCE_MS)
  }

  // Tiles are fetched for the viewport and a margin round it, only once the
  // map is close enough for z14 tiles to be few: below that zoom a click
  // cannot pick one railway from the next anyway. Every tile is kept for the
  // session, so panning back costs nothing.
  async function loadViewport(): Promise<void> {
    if (!map || !source) return
    const mine = generation
    const attempt = viewAttempt.begin()
    viewFailed.value = false
    loadsInFlight++
    try {
      await loadGraph(viewportBbox(map, GRAPH_MARGIN))
    } catch (error) {
      // Snapping is left as it was. The next move tries again, or the author.
      reportRailFailure(error, mine)
      if (viewAttempt.isCurrent(attempt)) viewFailed.value = true
    } finally {
      loadsInFlight--
      if (mine === generation) settleLoading()
    }
  }

  async function loadGraph(bbox: Bbox): Promise<RailGraph> {
    const mine = generation
    const load = graphLoad
    if (load) {
      const loaded = await load
      await loaded.extend(source!, bbox)
      return loaded
    }
    try {
      const first = RailGraph.load(source!, bbox)
      graphLoad = first
      const loaded = await first
      if (mine === generation) graph = loaded
      return loaded
    } catch (error) {
      // A first load that failed is forgotten, or every later extend would
      // await its rejection and the graph would never come.
      if (mine === generation && graph === null) graphLoad = null
      throw error
    }
  }

  async function setUp(target: Map, mine: number): Promise<void> {
    const [terraDraw, adapter] = await Promise.all([import('terra-draw'), import('terra-draw-maplibre-gl-adapter')])
    if (mine !== generation) return
    const ink = hexToken('--color-ink')
    const accent = hexToken('--color-coral')
    const white: HexColor = '#ffffff'
    const snapping = { toCustom }
    draw = new terraDraw.TerraDraw({
      adapter: new adapter.TerraDrawMapLibreGLAdapter({
        map: target,
        prefixId: ROUTE_EDITOR_PREFIX,
        coordinatePrecision: COORDINATE_PRECISION,
        renderBelowLayerId: layerAboveInStack(target, ROUTE_EDITOR_LAYER_IDS[ROUTE_EDITOR_LAYER_IDS.length - 1]),
      }),
      modes: [
        new terraDraw.TerraDrawLineStringMode({
          snapping,
          keyEvents: null,
          editable: mode.value === 'advanced',
          pointerEvents: {
            leftClick: captureClick,
            rightClick: false,
            contextMenu: false,
            onDragStart: true,
            onDrag: true,
            onDragEnd: true,
          },
          styles: {
            lineStringColor: accent,
            lineStringWidth: DRAWN_ROUTE_WIDTH,
            // routeSketchModule draws the route; this one is here to be
            // selected and dragged.
            lineStringOpacity: 0,
            snappingPointColor: ink,
            snappingPointWidth: 6,
            snappingPointOutlineColor: white,
            snappingPointOutlineWidth: 2,
            coordinatePointColor: white,
            coordinatePointWidth: 5,
            coordinatePointOutlineColor: ink,
            coordinatePointOutlineWidth: 2,
          },
        }),
        new terraDraw.TerraDrawPointMode({
          styles: { pointColor: white, pointWidth: 5, pointOutlineColor: ink, pointOutlineWidth: 2, pointOpacity: 0, pointOutlineOpacity: 0 },
        }),
        new terraDraw.TerraDrawSelectMode({
          keyEvents: null,
          allowManualDeselection: false,
          flags: {
            [LINE_MODE]: {
              feature: {
                draggable: false,
                coordinates: { midpoints: true, draggable: true, deletable: true, snappable: snapping },
              },
            },
          },
          styles: {
            selectedLineStringColor: accent,
            selectedLineStringWidth: DRAWN_ROUTE_WIDTH,
            selectionPointColor: white,
            selectionPointWidth: 5,
            selectionPointOutlineColor: ink,
            selectionPointOutlineWidth: 2,
            midPointColor: white,
            midPointWidth: 4,
            midPointOutlineColor: ink,
            midPointOutlineWidth: 1.5,
          },
        }),
      ],
    })
    draw.on('finish', onFinish)
    draw.start()
    raiseEditorLayers(target)
    adopt(options.coordinates.value)
    applyMode()
    if (!tilesUrl) return
    // From here a click would find no railways, though they are on their way.
    loading.value = true
    const { pmtilesSource } = await import('../rail/pmtilesSource')
    if (mine !== generation) return
    source = pmtilesSource(tilesUrl)
    scheduleGraphLoad(0)
    settleLoading()
  }

  const module: MapModule = {
    deps: () => [options.coordinates.value, options.readOnly()],
    isReady: (styleLoaded) => styleLoaded,
    attach: (target) => {
      map = target
      zoomedOut.value = target.getZoom() < GRAPH_MIN_ZOOM
      loading.value = railAvailable
      target.on('movestart', onMoveStart)
      target.on('moveend', onMoveEnd)
      target.on('idle', onIdle)
      target.on('styledata', onStyleData)
      window.addEventListener('keydown', onKey)
      window.addEventListener('keydown', onUndoKey)
      window.addEventListener('keyup', onKey)
      window.addEventListener('blur', onBlur)
      void setUp(target, ++generation)
    },
    sync: () => {
      syncFromDraft()
      applyMode()
    },
    detach: () => {
      generation++
      if (pendingLoad) clearTimeout(pendingLoad)
      pendingLoad = null
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keydown', onUndoKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', onBlur)
      map?.off('movestart', onMoveStart)
      map?.off('moveend', onMoveEnd)
      map?.off('idle', onIdle)
      map?.off('styledata', onStyleData)
      draw?.off('finish', onFinish)
      // stop() takes the adapter's layers and sources off the map.
      draw?.stop()
      draw = null
      map = null
      routeId = null
      pointId = null
      source = null
      graph = null
      graphLoad = null
      trunk = null
      hovered.value = null
      drawing.value = false
      loading.value = false
      zoomedOut.value = false
      following.value = false
      viewAttempt.supersede()
      viewFailed.value = false
    },
  }

  watch(mode, applyMode)
  // The map may never be idle after a source fails, which is what would
  // otherwise end the wait for it.
  watch(() => options.overlay?.failed.value, settleLoading)

  return {
    module,
    mode,
    setMode,
    railAvailable,
    drawing,
    loading,
    zoomedOut,
    following,
    lastSnap,
    loadFailed,
    retry,
    hovered,
    pointsCrowded,
    spans,
    freeSpanCount,
    start,
    finish,
    clear,
    showPlace,
    showRoute,
    canUndo,
    undo,
  }
}
