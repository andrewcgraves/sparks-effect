// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { untouched, unvisited } from './remaining.ts'

describe('untouched', () => {
  it('leaves out what was used on any page, and lists a shared control once', () => {
    const seen = new Map([
      ['/', new Set(['link "About"', 'button "Plot"'])],
      ['/about', new Set(['link "About"', 'link "Terms"'])],
      ['/login', new Set(['link "About"'])],
    ])
    expect(untouched(seen, new Set(['button "Plot"']))).toEqual([
      { path: '/', left: ['link "About"'] },
      { path: '/about', left: ['link "Terms"'] },
    ])
  })
})

describe('unvisited', () => {
  it('tells a page with a query from its plain self, and ignores a query the list does not ask about', () => {
    const pages = ['/embed', '/embed?controls=1', '/scenario']
    expect(unvisited(pages, ['/embed?controls=1', '/scenario?mins=45'])).toEqual(['/embed'])
    expect(unvisited(pages, ['/embed'])).toEqual(['/embed?controls=1', '/scenario'])
  })

  it('matches any slug, but not a page that is listed by name', () => {
    const pages = ['/services/:slug', '/services/new', '/services/:slug/edit']
    expect(unvisited(pages, ['/services/new'])).toEqual(['/services/:slug', '/services/:slug/edit'])
    expect(unvisited(pages, ['/services/my-line'])).toEqual(['/services/new', '/services/:slug/edit'])
  })
})
