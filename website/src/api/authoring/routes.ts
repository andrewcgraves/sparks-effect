import { apiRequest } from './client'
import type {
  OwnedRoute,
  OwnedRouteSummary,
  Route,
  RouteInput,
  RouteSummary,
  SnapStopInput,
  SnapStopsResponse,
} from './types'

export async function listRoutes(): Promise<RouteSummary[]> {
  return apiRequest<RouteSummary[]>('/api/routes')
}

export async function fetchRoute(slug: string): Promise<Route> {
  return apiRequest<Route>(`/api/routes/${slug}`)
}

export async function fetchMyRoutes(): Promise<OwnedRouteSummary[]> {
  return apiRequest<OwnedRouteSummary[]>('/api/me/routes')
}

export async function fetchMyRoute(slug: string): Promise<OwnedRoute> {
  return apiRequest<OwnedRoute>(`/api/me/routes/${slug}`)
}

// A create or update answers `segments: null` for a route with no physics,
// where the reads answer [] (the spec's Route.segments is nullable for this).
// The site's Route reads them as a list, so the null stops here.
type WrittenRoute = Omit<Route, 'segments'> & { segments: Route['segments'] | null }

function asRoute(written: WrittenRoute): Route {
  return { ...written, segments: written.segments ?? [] }
}

export async function createRoute(input: RouteInput): Promise<Route> {
  return asRoute(
    await apiRequest<WrittenRoute>('/api/me/routes', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  )
}

export async function updateRoute(slug: string, input: RouteInput): Promise<Route> {
  return asRoute(
    await apiRequest<WrittenRoute>(`/api/me/routes/${slug}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  )
}

export async function deleteRoute(slug: string): Promise<void> {
  await apiRequest<void>(`/api/me/routes/${slug}`, { method: 'DELETE' })
}

export async function snapStops(routeSlug: string, stops: SnapStopInput[]): Promise<SnapStopsResponse> {
  return apiRequest<SnapStopsResponse>(`/api/routes/${routeSlug}/snap-stops`, {
    method: 'POST',
    body: JSON.stringify({ stops }),
  })
}
