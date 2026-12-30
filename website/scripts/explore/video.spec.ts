// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { cutTime, keep, timeline } from './video.ts'

// An action, a second one right behind it, then one a minute of thinking later.
const moments = [
  { from: 1_000, to: 2_000, label: 'click link "Map"' },
  { from: 2_500, to: 3_000, label: 'fill "a|b"' },
  { from: 63_000, to: 64_000, label: 'press Tab' },
]
const kept = [{ from: 800, to: 3_700 }, { from: 62_800, to: 64_200 }]

describe('keep', () => {
  it('leaves room around each moment, joins the close ones and cuts the wait', () => {
    expect(keep(moments, 64_200)).toEqual(kept)
  })

  it('stays inside the recording', () => {
    expect(keep([{ from: 100, to: 200 }, { from: 9_000, to: 9_500 }], 600)).toEqual([{ from: 0, to: 600 }])
  })
})

describe('cutTime', () => {
  it('leaves out what was cut before it', () => {
    expect(cutTime(kept, 1_000)).toBe(200)
    expect(cutTime(kept, 30_000)).toBe(2_900)
    expect(cutTime(kept, 63_000)).toBe(3_100)
  })
})

describe('timeline', () => {
  it('gives each moment its time in the cut, and keeps a pipe from breaking the table', () => {
    expect(timeline(kept, moments)).toBe([
      '| Time | What |',
      '| --- | --- |',
      '| 0:00 | click link "Map" |',
      '| 0:01 | fill "a\\|b" |',
      '| 0:03 | press Tab |',
      '',
    ].join('\n'))
  })
})
