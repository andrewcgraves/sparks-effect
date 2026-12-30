import type { JobStatus } from '../polling'
import type { Narrow, Schemas } from '../spec'

// A stop as the site writes it. The API fills in the slug and the placement
// when it saves, and answers with ServiceStopPoint, which is a Stop too.
export type Stop = Narrow<Schemas['ServiceRequest']['stops'][number], { seq: number }>

export const STOP_PLACEMENT_FAULT_KINDS = ['off_route', 'chainage_order'] as const

export type StopPlacementFaultKind = typeof STOP_PLACEMENT_FAULT_KINDS[number]

// The detail of a stop_placement refusal. The spec types an error's detail as
// unknown, so this one stays written by hand and is checked field by field
// where it is read (stopPlacementFault in client.ts).
export interface FaultedStop {
  seq: number
  name: string
  slug: string
  chainage_m: number
  offset_m: number
}

export interface StopPlacementFault {
  fault: StopPlacementFaultKind
  route_slug?: string
  threshold_m?: number
  stops: FaultedStop[]
}

export type VehicleParams = Schemas['VehicleParams']

export type FrequencyWindow = Schemas['FrequencyWindow']

export type Service = Narrow<
  Pick<
    Schemas['UserService'],
    'id' | 'slug' | 'route_id' | 'name' | 'subtext' | 'description' | 'stops' | 'vehicle' | 'frequency_windows' | 'updated_at'
  >,
  { stops: Schemas['ServiceStopPoint'][]; frequency_windows: FrequencyWindow[] }
>

// Mirrors UserService.Validate() in sparks-effect-api, which counts runes. A
// form's maxlength counts UTF-16 units instead, so it can only be the stricter.
export const MAX_SUBTEXT_CHARS = 140
export const MAX_DESCRIPTION_CHARS = 4000

// Every field the form edits is always sent, so a save never leaves one to the
// API's default for an omitted field.
export type ServiceInput = Narrow<
  Pick<Schemas['ServiceRequest'], 'route_slug' | 'name' | 'subtext' | 'description' | 'stops' | 'vehicle' | 'frequency_windows'>,
  { stops: Stop[]; frequency_windows: FrequencyWindow[] }
>

// The request's override, whose policy the spec lists; an answer's override
// types it as a free string.
export type BoardingWaitOverride = NonNullable<Schemas['UserScenarioRequest']['boarding_wait']>

export type BoardingWaitPolicy = BoardingWaitOverride['policy']

export const BOARDING_WAIT_POLICIES = ['none', 'half_headway', 'full_headway', 'fixed'] as const satisfies readonly BoardingWaitPolicy[]

export type StopIdentity = Schemas['StopIdentity']

export type InterchangePair = Schemas['InterchangePair']

export type Scenario = Narrow<
  Pick<
    Schemas['UserScenario'],
    'id' | 'slug' | 'name' | 'description' | 'service_ids' | 'interchange_pairs' | 'boarding_wait'
  >,
  { description: string; service_ids: string[]; boarding_wait?: BoardingWaitOverride }
>

// Both are written whole on every PUT: the API replaces interchange_pairs with
// whatever the body carries (absent included), so an input that left them out
// would erase pairs set elsewhere. boarding_wait null is "use the default".
export type ScenarioInput = Narrow<
  Pick<Schemas['UserScenarioRequest'], 'name' | 'description' | 'service_ids' | 'interchange_pairs' | 'boarding_wait'>,
  {
    description: string
    service_ids: string[]
    interchange_pairs: InterchangePair[]
    boarding_wait: BoardingWaitOverride | null
  }
>

export type TravelMode = Schemas['TravelMode']

export const TRAVEL_MODES = ['walk', 'bike', 'drive', 'transit'] as const satisfies readonly TravelMode[]

export type AuthoredIsochroneRequest = Narrow<Schemas['UserIsochroneRequest'], { lat: number; lng: number }>

export type GeoLineString = Narrow<Schemas['GeoLineString'], { type: 'LineString'; coordinates: number[][] }>

export type RouteSegment = Schemas['RouteSegment']

export type Route = Narrow<
  Pick<
    Schemas['Route'],
    'id' | 'scenario_id' | 'slug' | 'name' | 'description' | 'mode' | 'geometry' | 'bidirectional' | 'segments'
  >,
  { geometry: GeoLineString; segments: RouteSegment[] }
>

export type RouteSummary = Pick<Schemas['RouteSummary'], 'slug' | 'name' | 'description' | 'mode'>

export const ROUTE_MODES = ['rail', 'metro', 'tram', 'bus', 'ferry', 'funicular'] as const

export type RouteMode = (typeof ROUTE_MODES)[number]

// What the site writes: a mode always (the builder's picker has no blank), and
// physics, when there are any, as whole segments read back from the route.
export type RouteInput = Narrow<
  Schemas['RouteIngest'],
  { properties: Narrow<Schemas['RouteProperties'], { mode: string; segments?: RouteSegment[] }> }
>

export type RouteDependents = Schemas['RouteDependents']

// `dependents` is optional, though the spec requires it, because the website
// and the API deploy separately: a route read from an API older than SPA-481
// has none, and the pages say "unknown" rather than crash.
export type OwnedRouteSummary = Omit<Schemas['OwnedRouteSummary'], 'dependents'> & { dependents?: RouteDependents }

export type OwnedRoute = Route & { length_m: number; dependents?: RouteDependents }

export type SnapStopInput = Narrow<Schemas['SnapStopInput'], { lat: number; lng: number }>

export type SnapCoord = Schemas['SnapCoord']

export type SnappedStopResult = Schemas['SnappedStopResult']

export type SnapStopsResponse = Schemas['SnapStopsResponse']

export type { JobStatus }

export type JobKind = 'compile_scenario' | 'compile_user_scenario' | 'compile_user_service'

export type GraphEdge = Pick<Schemas['Edge'], 'from_slug' | 'to_slug' | 'seconds'>

export type ServiceGraph = Narrow<Pick<Schemas['ServiceGraph'], 'service_id' | 'edges' | 'wait_secs'>, { edges: GraphEdge[] }>

export type GraphNode = Narrow<Pick<Schemas['GraphNode'], 'slug' | 'lat' | 'lng' | 'names'>, { names: string[] }>

export type StopRef = Schemas['StopRef']

export type StopCluster = Narrow<Schemas['StopCluster'], { names: string[]; members: StopRef[] }>

export type NearMiss = Schemas['NearMiss']

export type MergeReport = Narrow<Schemas['MergeReport'], { clusters?: StopCluster[] }>

// What a compile job ends with. The graph reads (GET .../graph) answer the same
// graph with the routes it rides beside it.
export type TransitGraph = Narrow<
  Pick<Schemas['TransitGraph'], 'services' | 'merge' | 'nodes'>,
  { services: ServiceGraph[] | null; merge: MergeReport; nodes?: GraphNode[] }
> &
  Partial<Narrow<Pick<Schemas['CompiledGraphResponse'], 'routes'>, { routes: Route[] }>>

export type Job = Narrow<Pick<Schemas['Job'], 'id' | 'kind' | 'status' | 'error' | 'result'>, { kind: JobKind; result?: TransitGraph }>
