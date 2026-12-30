export type AuthoredKind = 'route' | 'line' | 'network'

/** What each thing an author makes is, in the one sentence every page uses.
 *  The order is the order they are made in: each is built from the one before. */
export const AUTHORED_KINDS: readonly { kind: AuthoredKind; title: string; definition: string }[] = [
  { kind: 'route', title: 'Route', definition: 'The path on the map. Draw it along real railways.' },
  { kind: 'line', title: 'Line', definition: 'The trains that run along a route: stops, vehicle and timetable.' },
  { kind: 'network', title: 'Network', definition: 'Lines put together, so riders can change between them.' },
]

export function definitionOf(kind: AuthoredKind): string {
  return AUTHORED_KINDS.find((entry) => entry.kind === kind)!.definition
}
