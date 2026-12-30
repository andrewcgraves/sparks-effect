import { describe, expect, it } from 'vitest'
import { FIELD_INPUT_CLASS, FIELD_LABEL_CLASS, FIELD_TEXTAREA_CLASS } from './fieldStyles'

describe('fieldStyles', () => {
  it('sets a control in the reading role, not the label role around it', () => {
    // Preflight makes form controls inherit their type, and most fields sit
    // inside FIELD_LABEL_CLASS.
    expect(FIELD_LABEL_CLASS.split(' ')).toContain('t-label')
    expect(FIELD_INPUT_CLASS.split(' ')).toContain('t-small')
  })

  it('stays at 16px under a thumb, so iOS does not zoom the page', () => {
    for (const field of [FIELD_INPUT_CLASS, FIELD_TEXTAREA_CLASS]) {
      expect(field.split(' ')).toContain('pointer-coarse:text-base')
    }
  })

  it('leaves a textarea as tall as its rows', () => {
    expect(FIELD_TEXTAREA_CLASS.split(' ').filter((name) => /(^|:)h-/.test(name))).toEqual([])
  })
})
