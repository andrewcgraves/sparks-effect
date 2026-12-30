// Only the demo file is addressed by a path on this site; a hosted one has a host.
// Apart from DemoRailSource so asking does not pull pmtiles into the caller's chunk.
export function isDemoRailUrl(url: string): boolean {
  return url.startsWith('/')
}
