import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ErrorReporting from './index'

let errors: typeof ErrorReporting

beforeEach(async () => {
  vi.resetModules()
  errors = await import('./index')
})

describe('reports made before the error tracker starts', () => {
  it('are delivered to the tracker once it starts', () => {
    errors.bufferErrorReports()
    const early = new Error('first render failed')
    errors.reportError(early, { vue_info: 'render function' })

    const delivered: ErrorReporting.ErrorReport[] = []
    errors.configureErrorSink((report) => delivered.push(report))

    expect(delivered).toEqual([{ error: early, context: { vue_info: 'render function' } }])
  })
})

describe('data that would not load', () => {
  let delivered: ErrorReporting.ErrorReport[]
  const sink = (report: ErrorReporting.ErrorReport) => delivered.push(report)

  beforeEach(() => {
    vi.useFakeTimers()
    delivered = []
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('is reported once for a run of failures, tagged with what it was', () => {
    errors.configureErrorSink(sink)
    const first = new Error('tile 1')
    errors.reportDataFailure('railway', first)
    for (let i = 0; i < 40; i++) errors.reportDataFailure('railway', new Error(`tile ${i}`))

    expect(delivered).toEqual([{ error: first, context: { data_failure: 'railway' } }])
  })

  it('is reported again once ten minutes have passed', () => {
    errors.configureErrorSink(sink)
    errors.reportDataFailure('map', new Error('first'))
    vi.advanceTimersByTime(10 * 60_000 - 1)
    errors.reportDataFailure('map', new Error('still out'))
    expect(delivered).toHaveLength(1)
    vi.advanceTimersByTime(1)
    errors.reportDataFailure('map', new Error('still out'))
    expect(delivered).toHaveLength(2)
  })

  it('is limited for each kind and detail on its own', () => {
    errors.configureErrorSink(sink)
    errors.reportDataFailure('map', new Error('basemap'), { map_source: 'openmaptiles' })
    errors.reportDataFailure('map', new Error('hills'), { map_source: 'hillshade' })
    errors.reportDataFailure('map', new Error('hills'), { map_source: 'hillshade' })
    errors.reportDataFailure('route', new Error('offline'))

    expect(delivered.map((report) => report.context)).toEqual([
      { data_failure: 'map', map_source: 'openmaptiles' },
      { data_failure: 'map', map_source: 'hillshade' },
      { data_failure: 'route' },
    ])
  })

  it('is told once to a tracker that starts in the middle of an outage', () => {
    errors.bufferErrorReports()
    errors.reportDataFailure('railway', new Error('before it started'))
    errors.configureErrorSink(sink)
    errors.reportDataFailure('railway', new Error('after it started'))

    expect(delivered).toHaveLength(1)
  })

  it('is told to a new tracker that has not heard of it', () => {
    errors.configureErrorSink(() => {})
    errors.reportDataFailure('railway', new Error('to the old one'))
    errors.configureErrorSink(sink)
    errors.reportDataFailure('railway', new Error('to the new one'))

    expect(delivered).toHaveLength(1)
  })
})

describe('uncaught errors before the error tracker starts', () => {
  function rejection(reason: unknown): Event {
    return Object.assign(new Event('unhandledrejection'), { reason })
  }

  it('reports thrown errors and unhandled rejections to the tracker once it starts', () => {
    errors.bufferErrorReports()
    errors.captureUncaughtErrors(window)
    const thrown = new Error('chunk failed to load')
    window.dispatchEvent(new ErrorEvent('error', { error: thrown, message: thrown.message }))
    window.dispatchEvent(rejection('session refresh rejected'))

    const delivered: ErrorReporting.ErrorReport[] = []
    errors.configureErrorSink((report) => delivered.push(report))

    expect(delivered).toEqual([
      { error: thrown, context: { source: 'window.error' } },
      { error: 'session refresh rejected', context: { source: 'unhandledrejection' } },
    ])
  })

  it('stops listening once released, leaving them to the tracker', () => {
    errors.bufferErrorReports()
    const release = errors.captureUncaughtErrors(window)
    release()
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('after Faro'), message: 'after Faro' }))
    window.dispatchEvent(rejection('after Faro'))

    const delivered: ErrorReporting.ErrorReport[] = []
    errors.configureErrorSink((report) => delivered.push(report))

    expect(delivered).toEqual([])
  })
})
