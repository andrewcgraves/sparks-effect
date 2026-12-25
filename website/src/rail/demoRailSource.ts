import { FetchSource, type RangeResponse, type Source } from 'pmtiles'

// The demo tiles ship inside this site, and nothing promises that its host
// answers Range requests. When one is not answered, the whole file (about
// 10 MB) is read once and ranges are cut from it. Goes with the demo file when
// SPA-482 lands: the hosted file is too big to read whole.
export class DemoRailSource implements Source {
  private readonly ranged: FetchSource
  private readonly url: string
  private whole: Promise<ArrayBuffer> | null = null

  constructor(url: string) {
    this.url = url
    this.ranged = new FetchSource(url)
  }

  getKey(): string {
    return this.url
  }

  async getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
    if (!this.whole) {
      try {
        return await this.ranged.getBytes(offset, length, signal, etag)
      } catch (error) {
        if (signal?.aborted) throw error
      }
    }
    const file = await this.readWhole()
    return { data: file.slice(offset, offset + length) }
  }

  private readWhole(): Promise<ArrayBuffer> {
    return (this.whole ??= fetch(this.url)
      .then((response) => {
        if (!response.ok) throw new Error(`Bad response code: ${response.status}`)
        return response.arrayBuffer()
      })
      .catch((error: unknown) => {
        this.whole = null
        throw error
      }))
  }
}
