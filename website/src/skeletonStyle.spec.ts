/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const componentsCss = readFileSync(resolve(process.cwd(), 'node_modules/@andrewcgraves/a-theme/dist/components.css'), 'utf8')

function rulesFor(selector: string, css: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return [...css.matchAll(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'g'))].map((match) => match[1])
}

function reducedMotionBlocks(css: string): string {
  const start = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g
  let blocks = ''
  for (const match of css.matchAll(start)) {
    let depth = 1
    let index = match.index + match[0].length
    const bodyStart = index
    while (depth > 0 && index < css.length) {
      if (css[index] === '{') depth++
      if (css[index] === '}') depth--
      index++
    }
    blocks += css.slice(bodyStart, index - 1)
  }
  return blocks
}

describe('skeleton style', () => {
  it('fills skeletons with the line colour', () => {
    expect(rulesFor('.skeleton', componentsCss).join('')).toContain('var(--color-border)')
  })

  it('shimmers', () => {
    expect(rulesFor('.skeleton', componentsCss).join('')).toMatch(/animation:\s*a-theme-skeleton-shimmer/)
  })

  it('holds still for readers who prefer reduced motion', () => {
    expect(rulesFor('.skeleton', reducedMotionBlocks(componentsCss)).join('')).toMatch(/animation:\s*none/)
  })
})
