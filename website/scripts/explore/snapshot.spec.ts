// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { controls, nameOf, summarize } from './snapshot.ts'

const PAGE = `- generic [ref=e3]:
  - banner [ref=e5]:
    - link "Sparks Effect" [ref=e7] [cursor=pointer]:
      - /url: /
  - main [ref=e14]:
    - heading "California High-Speed Rail & Brightline West" [level=1] [ref=e18]
    - radiogroup "Plot a travel zone from" [ref=e45]:
      - generic [ref=e46] [cursor=pointer]:
        - radio "Example travel zones" [checked] [ref=e47]
        - text: Example travel zones
      - generic [ref=e48] [cursor=pointer]:
        - radio "Make your own" [active] [ref=e49]
        - text: Make your own
    - 'button "Dismiss: \\"Ann''s line\\" created" [ref=e50] [cursor=pointer]'
    - button "Choose a starting point first" [disabled] [ref=e51]
    - group [ref=e76]:
      - generic "CA HSR Merced — Madera 2 stops · 22 min" [ref=e77] [cursor=pointer]:
        - generic [aria-hidden] [ref=e78]: ›
        - heading "CA HSR Merced — Madera" [level=3] [ref=e79]
        - generic [ref=e80]: 2 stops · 22 min
    - alert [ref=e81]: "The nearest station is about 54 km away: move closer."
  - contentinfo [ref=e241]:
    - link "Privacy" [ref=e244] [cursor=pointer]:
      - /url: /privacy
  - status
  - status [ref=e256]:
    - paragraph [ref=e373]: "Travel zone ready: 4 stations reached"
`

describe('controls', () => {
  it('lists what a visitor can press or fill, without the footer or anything disabled', () => {
    expect(controls(PAGE)).toEqual([
      'link "Sparks Effect"',
      'radio "Example travel zones"',
      'radio "Make your own"',
      'button "Dismiss: "Ann\'s line" created"',
      'summary "CA HSR Merced — Madera"',
    ])
  })

  it('names the control inside a label the way the page does', () => {
    const label = '- generic [ref=e48] [cursor=pointer]:\n  - radio "Make your own" [ref=e49]\n  - text: Make your own'
    expect(controls(label)).toEqual(['radio "Make your own"'])
  })
})

describe('nameOf', () => {
  it('names the element behind a ref as the controls are named', () => {
    expect(nameOf(PAGE, 'e49')).toBe('radio "Make your own"')
    expect(nameOf(PAGE, 'e77')).toBe('summary "CA HSR Merced — Madera"')
    expect(nameOf(PAGE, 'e4')).toBeUndefined()
  })
})

describe('summarize', () => {
  it('reads the heading, the focus and every announcement that says something', () => {
    expect(summarize(PAGE)).toEqual({
      h1: 'California High-Speed Rail & Brightline West',
      focused: 'radio "Make your own"',
      says: [
        'alert: The nearest station is about 54 km away: move closer.',
        'status: Travel zone ready: 4 stations reached',
      ],
      dialog: '',
    })
  })

  it('reads an open dialog with its buttons', () => {
    const dialog = '- dialog "Remove this stop?" [ref=e1]:\n  - paragraph [ref=e2]: Fresno comes off the route.\n  - button "Keep stop" [active] [ref=e3]'
    expect(summarize(dialog).dialog).toBe('Remove this stop?: Fresno comes off the route. Keep stop')
  })
})
