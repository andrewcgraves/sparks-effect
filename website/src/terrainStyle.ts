import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl'

// The basemap a route is drawn on. Positron, which the travel zone maps use,
// is a quiet grey on purpose, so that a zone's colour is all there is to see.
// A route is drawn against the ground: which side of the bay, which pass
// through the hills. So this is the same Positron with its colours put back
// and hill shading under it.
//
// Terrain Tiles on AWS, an open dataset with no key. A CSP source and a credit
// on /attribution go with it.
export const TERRAIN_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
export const TERRAIN_SOURCE_ID = 'terrain-dem'
export const HILLSHADE_LAYER_ID = 'terrain-hillshade'

const LAND = '#f5f3ee'
const WATER = '#b5d3e2'
const WATER_LABEL = '#4c7f99'
const PARK = '#dce8d3'
const WOOD = '#c9dcbe'
const TOWN = '#e9e4dc'
const ROAD = '#ffffff'
const ROAD_EDGE = '#d9d2c7'
const MOTORWAY_EDGE = '#d8c4b0'
const PARK_LABEL = '#5d7d55'
const LABEL = '#3b3b40'

const FILLS: Record<string, string> = {
  water: WATER,
  park: PARK,
  landcover_wood: WOOD,
  landuse_residential: TOWN,
  road_area_pier: LAND,
}

const LINES: Record<string, string> = {
  waterway: WATER,
  road_pier: LAND,
  highway_minor: ROAD,
  highway_major_casing: ROAD_EDGE,
  highway_motorway_casing: MOTORWAY_EDGE,
  highway_motorway_bridge_casing: MOTORWAY_EDGE,
  tunnel_motorway_casing: MOTORWAY_EDGE,
}

// The basemap draws railways of its own from zoom 13, a second line beside the
// ones a click follows.
const BASEMAP_RAILWAYS = /^railway/

function recolour(layer: LayerSpecification): LayerSpecification {
  if (layer.type === 'background') return { ...layer, paint: { ...layer.paint, 'background-color': LAND } }
  if (layer.type === 'fill' && layer.id === 'landcover_wood') {
    const fade: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], 5, 0.55, 9, 0.8, 13, 0.7]
    return { ...layer, minzoom: 4, paint: { ...layer.paint, 'fill-color': WOOD, 'fill-opacity': fade } }
  }
  if (layer.type === 'fill' && FILLS[layer.id]) {
    return { ...layer, paint: { ...layer.paint, 'fill-color': FILLS[layer.id] } }
  }
  if (layer.type === 'line' && LINES[layer.id]) {
    return { ...layer, paint: { ...layer.paint, 'line-color': LINES[layer.id] } }
  }
  if (layer.type === 'symbol' && /^(water_name|waterway)/.test(layer.id)) {
    return { ...layer, paint: { ...layer.paint, 'text-color': WATER_LABEL, 'text-halo-color': 'rgba(255,255,255,0.6)' } }
  }
  if (layer.type === 'symbol' && /^label_/.test(layer.id)) {
    return { ...layer, paint: { ...layer.paint, 'text-color': LABEL, 'text-halo-color': 'rgba(255,255,255,0.9)', 'text-halo-width': 1.4 } }
  }
  return layer
}

function hillshade(): LayerSpecification {
  return {
    id: HILLSHADE_LAYER_ID,
    type: 'hillshade',
    source: TERRAIN_SOURCE_ID,
    paint: {
      'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 5, 0.55, 9, 0.42, 13, 0.25],
      'hillshade-shadow-color': '#6f6a55',
      'hillshade-highlight-color': '#ffffff',
      'hillshade-accent-color': '#8f8a72',
    },
  }
}

// Peaks and parks, which Positron leaves unnamed. The basemap's own tiles
// carry both.
function groundLabels(source: string): LayerSpecification[] {
  const font = ['Noto Sans Italic']
  const halo = { 'text-halo-color': 'rgba(255,255,255,0.8)', 'text-halo-width': 1.2 }
  return [
    {
      id: 'terrain-park-label',
      type: 'symbol',
      source,
      'source-layer': 'park',
      minzoom: 7,
      filter: ['all', ['has', 'name'], ['has', 'rank'], ['<=', ['get', 'rank'], 2]],
      layout: { 'text-field': ['get', 'name'], 'text-font': font, 'text-size': 11, 'text-max-width': 7 },
      paint: { 'text-color': PARK_LABEL, ...halo },
    },
    {
      id: 'terrain-peak-label',
      type: 'symbol',
      source,
      'source-layer': 'mountain_peak',
      minzoom: 9,
      filter: ['all', ['has', 'name'], ['==', ['get', 'rank'], 1]],
      layout: { 'text-field': ['concat', '▲ ', ['get', 'name']], 'text-font': ['Noto Sans Regular'], 'text-size': 10.5, 'text-max-width': 8 },
      paint: { 'text-color': '#6d6553', ...halo },
    },
  ]
}

export function terrainStyle(next: StyleSpecification): StyleSpecification {
  const layers = next.layers.filter((layer) => !BASEMAP_RAILWAYS.test(layer.id)).map(recolour)
  // Over the land and what grows on it, under the water: the sea floor and
  // lake beds are in the elevation data too.
  const landFills = new Set(['park', 'landcover_wood', 'landuse_residential', 'landcover_glacier', 'landcover_ice_shelf'])
  const water = layers.filter((layer) => layer.id === 'water')
  const rest = layers.filter((layer) => layer.id !== 'water')
  const over = rest.reduce((last, layer, i) => (layer.type === 'background' || landFills.has(layer.id) ? i : last), -1) + 1
  const vector = Object.entries(next.sources).find(([, source]) => source.type === 'vector')?.[0]
  const ordered = [...rest.slice(0, over), hillshade(), ...water, ...rest.slice(over)]
  const firstPlace = ordered.findIndex((layer) => /^label_/.test(layer.id))
  if (vector) ordered.splice(firstPlace === -1 ? ordered.length : firstPlace, 0, ...groundLabels(vector))
  return {
    ...next,
    sources: {
      ...next.sources,
      // Zoom 12 is about 30 m to a pixel at this latitude; past it the shading
      // only softens, and the tiles are the page's heaviest.
      [TERRAIN_SOURCE_ID]: { type: 'raster-dem', tiles: [TERRAIN_TILES], tileSize: 256, encoding: 'terrarium', maxzoom: 12, attribution: '' },
    },
    layers: ordered,
  }
}
