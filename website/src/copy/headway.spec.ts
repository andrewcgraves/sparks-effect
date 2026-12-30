// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { formatHeadway } from './headway'

describe('formatHeadway', () => {
  it.each([
    [60, 'every 1 min'],
    [1800, 'every 30 min'],
    [3600, 'every 60 min'],
    [150, 'every 2 min 30 s'],
    [61, 'every 1 min 1 s'],
    [24, 'every 24 s'],
    [1, 'every 1 s'],
  ])('reads %i seconds as "%s"', (seconds, text) => {
    expect(formatHeadway(seconds)).toBe(text)
  })
})
