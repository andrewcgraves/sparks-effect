import { chainageAlong } from '../chainage'
import { RailGraph } from './railGraph'
import type { LngLat, RailNetwork, RailTileSource, RailWalk } from './railGraph'

// Between two far-apart clicks the full-detail tiles run to thousands, so a
// long span is found on coarser ones, which hold the same railways at about
// 5 m to a pixel (10 m past 250 km). San Francisco to Los Angeles is a second
// or so. Yards and spurs are left out: they lead nowhere between two places,
// and are most of what there is to search.
export const TRUNK_MIN_M = 10_000
export const TRUNK_MAX_M = 1_200_000
const TRUNK_ZOOM = 11
const FAR_TRUNK_ZOOM = 10
const FAR_M = 250_000
const MARGIN_SHARE = 0.3
const MIN_MARGIN_M = 15_000
const WALK_BUDGET_FACTOR = 3
const ON_TRUNK_M = 120
const ENDS_TRIED = 3
const NOT_TRUNK: ReadonlySet<string> = new Set(['yard', 'spur'])

export class TrunkRouter {
  private readonly graphs = new Map<number, RailGraph>()
  private readonly source: RailTileSource

  constructor(source: RailTileSource) {
    this.source = source
  }

  async route(from: LngLat, to: LngLat, network: RailNetwork): Promise<RailWalk | null> {
    const spanM = chainageAlong([from, to])[1]
    if (spanM < TRUNK_MIN_M || spanM > TRUNK_MAX_M) return null
    const zoom = spanM > FAR_M ? FAR_TRUNK_ZOOM : TRUNK_ZOOM
    let graph = this.graphs.get(zoom)
    if (!graph) {
      graph = RailGraph.empty(zoom, NOT_TRUNK)
      this.graphs.set(zoom, graph)
    }
    await graph.extendAlong(this.source, from, to, Math.max(MIN_MARGIN_M, spanM * MARGIN_SHARE))
    // The two ends were placed on full-detail track, so they sit a few metres
    // off the coarse one, and beside double track not always nearest to the
    // rail that goes through.
    let best: RailWalk | null = null
    const near = (at: LngLat) => graph.nearestPoints(at, ON_TRUNK_M, Infinity).filter((h) => h.network === network).slice(0, ENDS_TRIED)
    const ends = near(to)
    for (const a of near(from)) {
      for (const b of ends) {
        const walk = graph.trace(a.point, b.point, Math.min(best?.lengthM ?? Infinity, spanM * WALK_BUDGET_FACTOR))
        if (walk && (!best || walk.lengthM < best.lengthM)) best = walk
      }
    }
    return best && { ...best, points: [from, ...best.points.slice(1, -1), to] }
  }
}
