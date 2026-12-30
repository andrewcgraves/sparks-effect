import { onScopeDispose, watch, type Ref } from 'vue'
import { placeNameAt } from '../api/geocoding'
import type { LngLat } from '../rail/railGraph'

export const NAME_SETTLE_MS = 900

export interface SuggestedNameInputs {
  name: Ref<string>
  points: () => LngLat[]
  // A new route only: a saved one has the name its author gave it.
  enabled: () => boolean
  // What to fall back on where the ends have no town: the railway followed.
  railway: () => string | undefined
}

export function routeNameFor(from: string | null, to: string | null, railway: string | undefined): string {
  if (from && to) return from === to ? `${from} line` : `${from} to ${to}`
  return railway ?? ''
}

// Fills the name in from the towns at each end, and keeps it up with the route
// until the author types one of their own. Every lookup spends geocoder
// credits, so an end is looked up once, and only after the route has settled.
export function useSuggestedRouteName({ name, points, enabled, railway }: SuggestedNameInputs): void {
  const places = new Map<string, Promise<string | null>>()
  let suggested = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  let latest = 0

  function placeAt([lng, lat]: LngLat): Promise<string | null> {
    const key = `${lng.toFixed(3)},${lat.toFixed(3)}`
    let place = places.get(key)
    if (!place) {
      place = placeNameAt(lat, lng)
      places.set(key, place)
    }
    return place
  }

  const ours = () => enabled() && (name.value === '' || name.value === suggested)

  async function suggest(): Promise<void> {
    const mine = ++latest
    const shape = points()
    if (!ours()) return
    const [from, to] = await Promise.all([placeAt(shape[0]), placeAt(shape[shape.length - 1])])
    if (mine !== latest || !ours()) return
    suggested = routeNameFor(from, to, railway())
    name.value = suggested
  }

  watch(points, (shape) => {
    clearTimeout(timer)
    latest++
    if (!ours()) return
    if (shape.length < 2) {
      suggested = name.value = ''
      return
    }
    timer = setTimeout(() => void suggest(), NAME_SETTLE_MS)
  })

  onScopeDispose(() => {
    clearTimeout(timer)
    latest++
  })
}
