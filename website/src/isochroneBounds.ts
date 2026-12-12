import type { ChainResponse } from './api/chain'

// Walks the nesting rather than assuming its depth: a contour comes back as a
// Polygon when it is one piece and a MultiPolygon when denoising splits it into
// several, and reading a MultiPolygon a ring at a time yields NaN corners —
// which fitBounds rejects by throwing, leaving the camera exactly where it was
// (SPA-320).
function eachPosition(
  coordinates: unknown,
  visit: (lng: number, lat: number) => void,
): void {
  if (!Array.isArray(coordinates)) return
  if (typeof coordinates[0] === 'number') {
    const [lng, lat] = coordinates as number[]
    if (Number.isFinite(lng) && Number.isFinite(lat)) visit(lng, lat)
    return
  }
  for (const nested of coordinates) eachPosition(nested, visit)
}

export function boundsFromFeatures(
  features: ChainResponse['features'],
  padding = 0.04,
): [number, number, number, number] {
  let minLng = Infinity
  let minLat = Infinity
  let maxLng = -Infinity
  let maxLat = -Infinity

  for (const feature of features) {
    eachPosition(feature.geometry?.coordinates, (lng, lat) => {
      minLng = Math.min(minLng, lng)
      minLat = Math.min(minLat, lat)
      maxLng = Math.max(maxLng, lng)
      maxLat = Math.max(maxLat, lat)
    })
  }

  return [minLng - padding, minLat - padding, maxLng + padding, maxLat + padding]
}

export function isochroneBoundsCorners(
  features: ChainResponse['features'],
  padding = 0.04,
): [[number, number], [number, number]] {
  const [minLng, minLat, maxLng, maxLat] = boundsFromFeatures(features, padding)
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ]
}

// The padded bounds of src/fixtures/sample-isochrone-response.json, written out
// so the map chunk need not carry the response to compute them (SPA-493).
// isochroneBounds.spec.ts recomputes them from it.
export const ISOCHRONE_BOUNDS_CORNERS: [[number, number], [number, number]] = [
  [-122.447608, 36.93524],
  [-121.48912, 37.837807],
]

export const ISOCHRONE_CENTER: [number, number] = [
  (ISOCHRONE_BOUNDS_CORNERS[0][0] + ISOCHRONE_BOUNDS_CORNERS[1][0]) / 2,
  (ISOCHRONE_BOUNDS_CORNERS[0][1] + ISOCHRONE_BOUNDS_CORNERS[1][1]) / 2,
]
