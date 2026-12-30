// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './authoring/client'
import { SESSION_EXPIRED_FAULT, UNREACHABLE_FAULT } from './authoringFault'
import { accountFault } from './accountFault'

function validation(faults: unknown[]): ApiError {
  return new ApiError('PATCH /api/auth/me failed: 422: refused', 422, 'validation', { faults })
}

describe('accountFault', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['required', 'Enter a name.'],
    ['max_length', 'Your name can be at most 80 characters.'],
  ])('words the %s name rule', (rule, sentence) => {
    expect(accountFault(validation([{ field: 'name', rule }]))).toBe(sentence)
  })

  it('states every rule a value broke', () => {
    const err = validation([{ field: 'name', rule: 'required' }, { field: 'name', rule: 'max_length' }])
    expect(accountFault(err)).toBe('Enter a name. Your name can be at most 80 characters.')
  })

  it('falls back to a general refusal for a fault it has no words for', () => {
    expect(accountFault(validation([{ field: 'other', rule: 'odd' }]))).toBe(
      "That wasn't accepted. Check it and try again.",
    )
  })

  it('asks the user to sign in again when the account changed under the request', () => {
    expect(accountFault(new ApiError('PATCH /api/auth/me failed: 409', 409))).toBe(
      'Your account changed in another session. Sign in again, then try once more.',
    )
  })

  it('words an expired session and an unreachable server as the authoring pages do', () => {
    expect(accountFault(new ApiError('PATCH /api/auth/me failed: 401', 401))).toBe(SESSION_EXPIRED_FAULT)
    expect(accountFault(new TypeError('Failed to fetch'))).toBe(UNREACHABLE_FAULT)
  })
})
