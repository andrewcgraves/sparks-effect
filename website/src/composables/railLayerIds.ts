// Only ids live here: layerStack.ts is in every map's chunk, and the rail
// overlay and the route editor it would otherwise import carry the tile
// decoder and the graph, which belong to the builder's chunk alone.
export const RAIL_SOURCE_ID = 'rail-overlay-source'
export const RAIL_EXISTING_LAYER_ID = 'rail-overlay-existing'
export const RAIL_CONSTRUCTION_LAYER_ID = 'rail-overlay-construction'
export const RAIL_PROPOSED_LAYER_ID = 'rail-overlay-proposed'
export const RAIL_YARD_LAYER_ID = 'rail-overlay-yard'
export const RAIL_HOVER_LAYER_ID = 'rail-overlay-hover'
// The railways a click can land on when only what is drawn is known.
export const RAIL_CLICK_LAYER_IDS = [RAIL_EXISTING_LAYER_ID, RAIL_CONSTRUCTION_LAYER_ID, RAIL_PROPOSED_LAYER_ID] as const

export const ROUTE_SKETCH_CASING_LAYER_ID = 'route-sketch-casing'
export const ROUTE_SKETCH_LINE_LAYER_ID = 'route-sketch-line'
export const ROUTE_SKETCH_FREE_LAYER_ID = 'route-sketch-free'

export const ROUTE_EDITOR_PREFIX = 'route-editor'
// In the adapter's own paint order, bottom to top; it adds these itself and
// moves the first four beneath renderBelowLayerId, so the stack only has to
// know their names and the neighbour above them.
export const ROUTE_EDITOR_LAYER_IDS = [
  `${ROUTE_EDITOR_PREFIX}-polygon`,
  `${ROUTE_EDITOR_PREFIX}-polygon-outline`,
  `${ROUTE_EDITOR_PREFIX}-linestring`,
  `${ROUTE_EDITOR_PREFIX}-point`,
  `${ROUTE_EDITOR_PREFIX}-point-marker`,
] as const
