import { apiRequest } from './authoring/client'
import type { ChainResponse } from '../fixtures/isochrone'
import type { Narrow, Schemas } from './spec'

// The list leaves each result out; fetching one by id answers it.
export type PrerenderedIsochroneSummary = Omit<Schemas['PrerenderedResponse'], 'result'>

export type PrerenderedIsochrone = Narrow<Schemas['PrerenderedResponse'], { result: ChainResponse }>

export function listPrerenderedIsochrones(
  scenarioSlug: string,
): Promise<PrerenderedIsochroneSummary[]> {
  return apiRequest<PrerenderedIsochroneSummary[]>(
    `/api/scenarios/${scenarioSlug}/prerendered-isochrones`,
  )
}

export function fetchPrerenderedIsochrone(id: string): Promise<PrerenderedIsochrone> {
  return apiRequest<PrerenderedIsochrone>(`/api/prerendered-isochrones/${id}`)
}
