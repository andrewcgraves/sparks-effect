import { describe, expect, it } from 'vitest'
import { safeRedirect } from './safeRedirect'

describe('safeRedirect', () => {
  it.each([
    ['an absolute URL', 'https://evil.example/phish'],
    ['a protocol-relative URL', '//evil.example/phish'],
    ['a backslash-smuggled host', '/\\evil.example'],
    ['a tab-smuggled host', '/\t/evil.example'],
    ['a javascript: URL', 'javascript:alert(1)'],
    ['a relative path without a leading slash', 'authoring'],
    ['the callback page itself', '/auth/callback?code=c'],
    ['the callback page in another case', '/Auth/Callback'],
    ['the callback page with a trailing slash', '/auth/callback/?code=c'],
    ['a repeated parameter', ['/account', '/admin']],
    ['nothing', undefined],
  ])('sends %s to /authoring', (_label, value) => {
    expect(safeRedirect(value)).toBe('/authoring')
  })

  it('keeps the query string of a path on this site', () => {
    expect(safeRedirect('/scenario/ca-hsr?origin=1')).toBe('/scenario/ca-hsr?origin=1')
  })
})
