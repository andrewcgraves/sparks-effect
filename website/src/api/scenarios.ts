import { apiRequest } from './authoring/client'

import type { GeoLineString } from './authoring/types'
import type { Narrow, Schemas } from './spec'

export type Provenance = 'computed' | 'calibrated' | 'frozen'

// A route as the site draws it on a map, from a curated scenario or an authored
// graph alike.
export type Route = Narrow<
  Pick<Schemas['Route'], 'id' | 'scenario_id' | 'name' | 'mode' | 'geometry' | 'bidirectional'>,
  { scenario_id: string; geometry: GeoLineString }
>

type CuratedRoute = Narrow<
  Pick<Schemas['Route'], 'id' | 'scenario_id' | 'slug' | 'name' | 'mode' | 'geometry' | 'bidirectional' | 'segments'>,
  { scenario_id: string; geometry: GeoLineString }
>

export type Station = Narrow<
  Pick<Schemas['Station'], 'id' | 'scenario_id' | 'slug' | 'name' | 'location' | 'platform_height'>,
  { location: { type: 'Point'; coordinates: [number, number] } }
>

export type VehicleTypeSummary = Schemas['VehicleTypeSummary']

export type FrequencyWindow = Schemas['FrequencyWindow']

export type Service = Narrow<
  Schemas['ServiceSummary'],
  { provenance: Provenance; frequency_windows: FrequencyWindow[] }
>

export type SegmentTime = Schemas['SegmentTime']

export type TravelTimes = Narrow<Schemas['TravelTimes'], { provenance: Provenance; segments: SegmentTime[] }>

export type ScenarioDetail = Narrow<
  Schemas['ScenarioDetail'],
  { routes: CuratedRoute[]; stations: Station[]; services: Service[] }
>

export function fetchScenario(scenarioSlug: string): Promise<ScenarioDetail> {
  return apiRequest<ScenarioDetail>(`/api/scenarios/${scenarioSlug}`)
}

export function fetchScenarioTravelTimes(scenarioSlug: string): Promise<TravelTimes> {
  return apiRequest<TravelTimes>(`/api/scenarios/${scenarioSlug}/travel-times`)
}

export type ScenarioSummary = Pick<Schemas['ScenarioListItem'], 'slug' | 'name' | 'subtext' | 'description'>

// The curated list only: GET /api/scenarios never serves an owned scenario, and
// a published service is a different model with its own index
// (listPublishedServices).
export function listCuratedScenarios(): Promise<ScenarioSummary[]> {
  return apiRequest<ScenarioSummary[]>('/api/scenarios')
}
