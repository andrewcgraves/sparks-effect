import { enqueueIsochrone, type IsochroneProgressListener } from './routingJobs'
import type { ChainResponse } from '../fixtures/isochrone'
import type { Narrow, Schemas } from './spec'

export type IsochroneRequest = Narrow<Schemas['IsochroneRequest'], { lat: number; lng: number }>

export function fetchIsochrone(
  request: IsochroneRequest,
  onProgress?: IsochroneProgressListener,
): Promise<ChainResponse> {
  return enqueueIsochrone('/api/isochrone', request, onProgress)
}
