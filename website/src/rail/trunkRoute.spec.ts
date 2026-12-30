import { describe, expect, it } from 'vitest'
import { encodeTile, syntheticSource } from '../fixtures/rail/mvt'
import type { LngLat } from './railGraph'
import { pixelToLngLat } from './tileMath'
import { TRUNK_MIN_M, TrunkRouter } from './trunkRoute'

// A main line over four zoom 11 tiles, a tram beside it for part of the way,
// and a yard track that would be a short cut.
const X = 342
const Y = 798
const g = (x: number, y: number): [number, number] => [X * 4096 + x, Y * 4096 + y]
const at = (x: number, y: number): LngLat => pixelToLngLat(g(x, y), 11, 4096)
const main = {
  id: 1,
  props: { railway: 'rail', name: 'Main Line' },
  pixels: [g(100, 2000), g(6000, 2000), g(6000, 3000), g(9000, 3000), g(9000, 2000), g(16_000, 2000)],
}
const yard = { id: 2, props: { railway: 'rail', service: 'yard', name: 'Yard' }, pixels: [g(6000, 2000), g(9000, 2000)] }
const tram = { id: 3, props: { railway: 'tram', name: 'Tram' }, pixels: [g(100, 2001), g(6000, 2001)] }

function source() {
  const ways = [main, yard, tram]
  return syntheticSource(Object.fromEntries([0, 1, 2, 3].map((i) => [`11/${X + i}/${Y}`, encodeTile(X + i, Y, ways)])))
}

describe('TrunkRouter', () => {
  it('follows a railway across coarse tiles, round the yard, and names it', async () => {
    const from = at(500, 2000)
    const to = at(15_000, 2000)
    const walk = await new TrunkRouter(source()).route(from, to, 'main')
    expect(walk?.names).toEqual(['Main Line'])
    expect(walk?.points[0]).toEqual(from)
    expect(walk?.points.at(-1)).toEqual(to)
    const south = Math.min(...walk!.points.map((p) => p[1]))
    expect(south).toBeCloseTo(at(6000, 3000)[1], 4)
  })

  it('keeps to the network the click was on', async () => {
    const router = new TrunkRouter(source())
    const tramOnly = await router.route(at(200, 2001), at(5900, 2001), 'tram')
    expect(tramOnly?.names).toEqual(['Tram'])
    expect(await router.route(at(200, 2001), at(15_000, 2000), 'tram')).toBeNull()
  })

  it('leaves a short span to the full-detail tiles', async () => {
    const [a, b] = [at(500, 2000), at(600, 2000)]
    expect(TRUNK_MIN_M).toBeGreaterThan(1000)
    expect(await new TrunkRouter(source()).route(a, b, 'main')).toBeNull()
  })
})
