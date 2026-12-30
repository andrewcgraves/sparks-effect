/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { railArchive } from './railArchive'

const FILE = readFileSync('public/rail/ca-nv.pmtiles')
const HOSTED = 'https://rail.example.net/rail.pmtiles'
const TILE = [14, 2740, 6391] as const

// A host for the real file that can go down, and that counts what it is asked.
function host() {
  const state = { down: false, reads: [] as number[] }
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    const [, from, to] = new Headers(init?.headers).get('range')?.match(/bytes=(\d+)-(\d+)/) ?? []
    state.reads.push(Number(from ?? 0))
    if (state.down) throw new TypeError('Failed to fetch')
    await new Promise((sent) => setTimeout(sent, 5))
    if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const body = new Uint8Array(FILE.subarray(Number(from), Number(to) + 1))
    return new Response(body, { status: 206, headers: { 'Content-Length': String(body.length) } })
  }))
  return state
}

describe('railArchive', () => {
  let site: ReturnType<typeof host>

  beforeEach(() => {
    site = host()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  for (const url of [HOSTED, '/rail/ca-nv.pmtiles']) {
    describe(url, () => {
      it('reads a tile once the host is back, after it could not read the header', async () => {
        const archive = railArchive(url)
        site.down = true
        await expect(archive.getZxy(...TILE)).rejects.toThrow('Failed to fetch')
        site.down = false
        expect((await archive.getZxy(...TILE))?.data.byteLength).toBeGreaterThan(0)
      })

      it('reads a tile once the host is back, after it could not read a directory', async () => {
        const archive = railArchive(url)
        await archive.getHeader()
        site.down = true
        await expect(archive.getZxy(...TILE)).rejects.toThrow('Failed to fetch')
        site.down = false
        expect((await archive.getZxy(...TILE))?.data.byteLength).toBeGreaterThan(0)
      })
    })
  }

  it('reads the header once for many tiles, and not again because the map gave up on one', async () => {
    const archive = railArchive(HOSTED)
    const leaving = new AbortController()
    await archive.getHeader()
    const abandoned = archive.getZxy(...TILE, leaving.signal)
    await vi.waitFor(() => expect(site.reads).toHaveLength(2), { interval: 1 })
    leaving.abort()
    await expect(abandoned).rejects.toThrow()
    await Promise.all([archive.getZxy(...TILE), archive.getZxy(14, 2740, 6392)])
    expect(site.reads.filter((from) => from === 0)).toHaveLength(1)
  })
})
