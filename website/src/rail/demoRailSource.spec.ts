import { afterEach, describe, expect, it, vi } from 'vitest'
import { DemoRailSource } from './demoRailSource'

const FILE = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])

function serve(options: { ranges: boolean }) {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('range')?.match(/bytes=(\d+)-(\d+)/)
    const body = options.ranges && range ? FILE.slice(+range[1], +range[2] + 1) : FILE.slice()
    return new Response(body, {
      status: options.ranges && range ? 206 : 200,
      headers: { 'Content-Length': String(body.length) },
    })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const bytes = (data: ArrayBuffer) => [...new Uint8Array(data)]

describe('DemoRailSource', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reads ranges when the host answers them', async () => {
    const fetchMock = serve({ ranges: true })
    const source = new DemoRailSource('/rail/demo.pmtiles')

    expect(bytes((await source.getBytes(2, 3)).data)).toEqual([2, 3, 4])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reads the whole file once when the host ignores Range', async () => {
    const fetchMock = serve({ ranges: false })
    const source = new DemoRailSource('/rail/demo.pmtiles')

    expect(bytes((await source.getBytes(2, 3)).data)).toEqual([2, 3, 4])
    expect(bytes((await source.getBytes(7, 2)).data)).toEqual([7, 8])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('tries again after the whole file failed to load', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })))
    const source = new DemoRailSource('/rail/demo.pmtiles')
    await expect(source.getBytes(0, 1)).rejects.toThrow('503')

    serve({ ranges: false })
    expect(bytes((await source.getBytes(0, 1)).data)).toEqual([0])
  })
})
