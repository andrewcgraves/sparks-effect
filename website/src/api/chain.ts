import type { FeatureCollection, LineString, MultiPolygon, Polygon } from 'geojson'

export interface JourneyLeg {
  from: string
  to: string
  service_id?: string
  secs: number
  dwell_s?: number
}

export interface ReachableStation {
  station_slug: string
  access_mins: number
  remaining_mins: number
  via_service?: string
  access_secs?: number
  remaining_secs?: number
  predecessor_slug?: string
  board_slug?: string
  board_wait_secs?: number
  legs?: JourneyLeg[]
  access_rode_transit?: boolean
  access_walk_secs?: number
  access_wait_secs?: number
  access_ride_secs?: number
}

export interface StarterWalk {
  station_slug: string
  geometry: LineString
}

export interface TripProgress {
  from: string
  to: string
  service_id?: string
  route_id: string
  from_chainage_m: number
  to_chainage_m: number
  fraction: number
  remaining_secs: number
  ride_secs: number
}

export interface ChainMetadata {
  reachable_stations: ReachableStation[]
  origin_budget_mins: number
  compile_job_id: string
  mode: string
  wait_model: string
  origin_iso_available: boolean
  origin_iso_clamped?: boolean
  starter_walk?: StarterWalk
  trip_progress?: TripProgress[]
}

export interface IsochroneFeatureProperties {
  source: 'origin' | 'egress'
  station_slug?: string
  remaining_mins?: number
  color?: string
  contour?: number
  fill?: string
  'fill-opacity'?: number
  fillColor?: string
  fillOpacity?: number
  metric?: string
  opacity?: number
}

export interface ChainResponse extends FeatureCollection<Polygon | MultiPolygon, IsochroneFeatureProperties> {
  metadata: ChainMetadata
}
