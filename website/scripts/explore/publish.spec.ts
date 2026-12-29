// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { section } from './publish.ts'

describe('section', () => {
  it('puts the preview, linked to the video, between the verdict and the rest of the report', () => {
    const files = { raw: 'https://git.test/raw/c0', blob: 'https://git.test/blob/c0' }
    const text = section('travel-zone', '### travel-zone: works\n\nScript: 1 of 1.\n', '| Time | What |\n', files)
    expect(text.split('\n').filter(Boolean)).toEqual([
      '### travel-zone: works',
      '[![travel-zone](https://git.test/raw/c0/travel-zone/preview.gif)](https://git.test/blob/c0/travel-zone/video.mp4)',
      '[Full video](https://git.test/blob/c0/travel-zone/video.mp4)',
      'Script: 1 of 1.',
      '<details><summary>What happens when in the video</summary>',
      '| Time | What |',
      '</details>',
    ])
  })
})
