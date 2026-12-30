import { PMTiles, SharedPromiseCache, type Entry, type Header, type Source } from 'pmtiles'
import { DemoRailSource } from './demoRailSource'
import { isDemoRailUrl } from './demoRailUrl'

// pmtiles 4.5 keeps the promise of the archive's header and directories even
// when it rejects, so after one failed read every tile after it fails without
// a request, for as long as the page is open.
class ForgivingCache extends SharedPromiseCache {
  override async getHeader(source: Source): Promise<Header> {
    try {
      return await super.getHeader(source)
    } catch (error) {
      this.cache.clear()
      throw error
    }
  }

  override async getDirectory(source: Source, offset: number, length: number, header: Header, signal?: AbortSignal): Promise<Entry[]> {
    try {
      return await super.getDirectory(source, offset, length, header, signal)
    } catch (error) {
      // The map gives up on tiles as it moves. pmtiles drops those itself, and
      // clearing the rest for them would read the header again at each move.
      if (!signal?.aborted) this.cache.clear()
      throw error
    }
  }
}

export function railArchive(url: string): PMTiles {
  return new PMTiles(isDemoRailUrl(url) ? new DemoRailSource(url) : url, new ForgivingCache())
}
