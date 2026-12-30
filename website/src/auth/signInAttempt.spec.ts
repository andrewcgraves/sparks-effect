import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  codeChallenge,
  newSignInAttempt,
  readSignInCallback,
  SIGN_IN_ATTEMPT_KEY,
  storeSignInAttempt,
  takeSignInAttempt,
  type SignInAttempt,
} from './signInAttempt'

const attempt: SignInAttempt = { state: 'our-state', codeVerifier: 'our-verifier', returnTo: '/account' }

describe('sign-in attempt', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('makes a verifier RFC 7636 allows, and different values each time', () => {
    const first = newSignInAttempt('/')
    const second = newSignInAttempt('/')
    expect(first.codeVerifier).toMatch(/^[\w-]{43}$/)
    expect(new Set([first.state, first.codeVerifier, second.state, second.codeVerifier]).size).toBe(4)
  })

  // The worked example in RFC 7636, appendix B.
  it('derives the S256 challenge', async () => {
    const codeVerifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
    expect(await codeChallenge({ ...attempt, codeVerifier })).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  it('can be taken once', () => {
    storeSignInAttempt(attempt)
    expect(takeSignInAttempt()).toEqual(attempt)
    expect(takeSignInAttempt()).toBeNull()
  })

  it.each(['not json', 'null', '[]', '{"state":"s"}'])('reads %s as no attempt', (record) => {
    window.sessionStorage.setItem(SIGN_IN_ATTEMPT_KEY, record)
    expect(takeSignInAttempt()).toBeNull()
  })

  it('reads storage it may not touch as no attempt', () => {
    storeSignInAttempt(attempt)
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('SecurityError') } })
    expect(takeSignInAttempt()).toBeNull()
  })
})

describe('readSignInCallback', () => {
  it('completes when the state is the one this browser sent', () => {
    expect(readSignInCallback({ code: 'c', state: 'our-state' }, attempt)).toEqual({
      kind: 'complete',
      code: 'c',
      codeVerifier: 'our-verifier',
      returnTo: '/account',
    })
  })

  it.each([
    ['another state', { code: 'c', state: 'theirs' }],
    ['no state', { code: 'c' }],
    ['a repeated state', { code: 'c', state: ['our-state', 'our-state'] }],
    ['no code', { state: 'our-state' }],
    ['a repeated code', { code: ['c', 'd'], state: 'our-state' }],
    ['an error', { error: 'access_denied', code: 'c', state: 'our-state' }],
  ])('fails on %s', (_label, query) => {
    expect(readSignInCallback(query, attempt)).toEqual({ kind: 'failed' })
  })

  it.each([
    ['a code we never asked for', { code: 'theirs' }],
    ['a code and state we never asked for', { code: 'theirs', state: 'theirs' }],
    ['nothing at all, as from the Initiate login URI', {}],
  ])('starts over on %s', (_label, query) => {
    expect(readSignInCallback(query, null)).toEqual({ kind: 'restart' })
  })

  it('does not start over on an error, which would come straight back', () => {
    expect(readSignInCallback({ error: 'access_denied' }, null)).toEqual({ kind: 'failed' })
  })
})
