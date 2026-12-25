import { describe, expect, it } from 'vitest'
import type { StyleSpecification } from 'maplibre-gl'
import { HILLSHADE_LAYER_ID, TERRAIN_SOURCE_ID, TERRAIN_TILES, terrainStyle } from './terrainStyle'
import vercel from '../vercel.json'
import { catchAllCsp, cspDirectives } from './securityHeaders'

const vector = { source: 'openmaptiles', 'source-layer': 'x' }
const positron = {
  version: 8,
  sources: { openmaptiles: { type: 'vector', url: 'https://tiles.example/planet' } },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#eee' } },
    { id: 'park', type: 'fill', ...vector },
    { id: 'water', type: 'fill', ...vector, paint: { 'fill-color': '#ccc' } },
    { id: 'landcover_wood', type: 'fill', ...vector, minzoom: 10 },
    { id: 'highway_minor', type: 'line', ...vector },
    { id: 'railway', type: 'line', ...vector },
    { id: 'railway_dashline', type: 'line', ...vector },
    { id: 'label_city', type: 'symbol', ...vector },
  ],
} as StyleSpecification

describe('terrainStyle', () => {
  it('shades the hills over the land and under the water, the roads and the names', () => {
    const ids = terrainStyle(positron).layers.map((l) => l.id)
    const at = (id: string) => ids.indexOf(id)
    expect(at(HILLSHADE_LAYER_ID)).toBeGreaterThan(at('landcover_wood'))
    expect(at('water')).toBeGreaterThan(at(HILLSHADE_LAYER_ID))
    expect(at('highway_minor')).toBeGreaterThan(at('water'))
    expect(ids.at(-1)).toBe('label_city')
  })

  it('shows woods from far out, and drops the railways the overlay draws', () => {
    const next = terrainStyle(positron)
    expect(next.layers.find((l) => l.id === 'landcover_wood')?.minzoom).toBeLessThan(6)
    expect(next.layers.filter((l) => l.id.startsWith('railway'))).toEqual([])
  })

  it('leaves the style it was given alone', () => {
    const before = structuredClone(positron)
    terrainStyle(positron)
    expect(positron).toEqual(before)
  })

  it('reads elevation from a host the content security policy names', () => {
    const next = terrainStyle(positron)
    expect(next.sources[TERRAIN_SOURCE_ID]).toMatchObject({ type: 'raster-dem', encoding: 'terrarium', tiles: [TERRAIN_TILES] })
    const csp = cspDirectives(catchAllCsp(vercel.headers)!)
    expect(csp.get('connect-src')).toContain(new URL(TERRAIN_TILES).origin)
  })
})
