// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SignInStorageError } from '../auth/signInAttempt'
import { ApiError } from './authoring/client'
import { refusedSessionLogoutUrl, signInFault } from './signInFault'

const LOGOUT_URL = 'https://workos.example/logout'

describe('signInFault', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['no account', new ApiError('x', 403, 'no_account'), /address you were invited with.*ask an admin/],
    ['a refused code', new ApiError('x', 400, 'sign_in_failed'), /didn't go through/],
    ['WorkOS being down', new ApiError('x', 502, 'identity_provider_unavailable'), /isn't answering/],
    ['too many tries', new ApiError('x', 429, undefined, undefined, 30), /30 seconds/],
    ['any other answer', new ApiError('raw detail', 500), /^Something went wrong signing in/],
    ['no answer', new TypeError('Failed to fetch'), /Couldn't reach the server/],
    ['blocked storage', new SignInStorageError(), /blocking the storage/],
    ['anything else', new Error('raw detail'), /^Something went wrong signing in/],
  ])('words %s', (_label, err, words) => {
    expect(signInFault(err)).toMatch(words)
  })
})

describe('refusedSessionLogoutUrl', () => {
  it('is the link in a no_account refusal, and only that', () => {
    const detail = { logout_url: LOGOUT_URL }
    expect(refusedSessionLogoutUrl(new ApiError('x', 403, 'no_account', detail))).toBe(LOGOUT_URL)
    expect(refusedSessionLogoutUrl(new ApiError('x', 403, 'no_account'))).toBeNull()
    expect(refusedSessionLogoutUrl(new ApiError('x', 400, 'sign_in_failed', detail))).toBeNull()
    expect(refusedSessionLogoutUrl(new TypeError('x'))).toBeNull()
  })
})
