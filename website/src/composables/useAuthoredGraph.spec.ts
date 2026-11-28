import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { isReactive, nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { ApiError, SessionExpiredError } from '../api/authoring/client'
import type { AuthoredIsochroneRequest, Job, TransitGraph } from '../api/authoring'
import type { ChainResponse } from '../fixtures/isochrone'
import { JobFailedError } from '../api/polling'
import type { IsochroneProgress } from '../api/routingJobs'
import { useAuthoredGraph } from './useAuthoredGraph'
import { OFFLINE_REASON } from './useRoutingStatus'

vi.mock('../analytics/index', () => ({
  trackIsochroneRequest: vi.fn(),
  trackIsochroneError: vi.fn(),
}))

import { trackIsochroneError, trackIsochroneRequest } from '../analytics/index'
import { useToastHost } from './useToast'

const payload = { lat: 37.7, lng: -122.4, duration: 30, mode: 'walk' as const }
const chain = { features: [] } as unknown as ChainResponse
const otherChain = { features: [{}] } as unknown as ChainResponse

const graphWithMerge: TransitGraph = {
  services: [],
  merge: {
    clusters: [{ key: 'c1', names: ['Union', 'Union Sq'] }],
    near_misses: [{
      a: { name: 'Union', service_id: 'svc1' },
      b: { name: 'Midtown', service_id: 'svc2' },
      distance_m: 120.4,
    }],
  },
} as unknown as TransitGraph

const queuedJob = { id: 'job1', kind: 'compile_user_scenario', status: 'queued' } as Job

const stale = () => new ApiError('stale', 409, 'stale_graph')

let compile: Mock<(slug: string, init?: RequestInit) => Promise<Job>>
let fetchGraph: Mock<(slug: string) => Promise<TransitGraph>>
let isochrone: Mock<(
  slug: string,
  request: AuthoredIsochroneRequest,
  onProgress?: (progress: IsochroneProgress) => void,
) => Promise<ChainResponse>>

function subject(getSlug: () => string | null = () => 'ca-hsr', offline = () => false) {
  return useAuthoredGraph(getSlug, { compile, fetchGraph, isochrone }, { offline })
}

function succeedingJobFetch(result: unknown) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ id: 'job1', kind: 'compile_user_scenario', status: 'succeeded', result }),
  } as Response)
}

function failingJobFetch(error: string) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ id: 'job1', kind: 'compile_user_scenario', status: 'failed', error }),
  } as Response)
}

function deferred<T>() {
  let release!: (value: T) => void
  const promise = new Promise<T>((resolve) => { release = resolve })
  return { promise, release }
}

describe('useAuthoredGraph', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    compile = vi.fn()
    fetchGraph = vi.fn()
    isochrone = vi.fn()
    vi.mocked(trackIsochroneRequest).mockClear()
    vi.mocked(trackIsochroneError).mockClear()
    vi.stubGlobal('fetch', succeedingJobFetch({ services: [] }))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  describe('loading the graph', () => {
    it('reads an already-compiled graph rather than recompiling', async () => {
      fetchGraph.mockResolvedValue(graphWithMerge)
      const { loadGraph, graph, graphFailed } = subject()

      await loadGraph('ca-hsr')

      expect(fetchGraph).toHaveBeenCalledWith('ca-hsr')
      expect(compile).not.toHaveBeenCalled()
      expect(graph.value).toEqual(graphWithMerge)
      expect(graphFailed.value).toBe(false)
    })

    // A graph and a plot each carry geometry the ridden-line maths walks, and
    // both are only ever replaced whole (SPA-487).
    it('does not make the loaded graph or the plot deeply reactive', async () => {
      fetchGraph.mockResolvedValue(graphWithMerge)
      isochrone.mockResolvedValue(chain)
      const { loadGraph, graph, handleIsochroneSubmit, isochroneData } = subject()

      await loadGraph('ca-hsr')
      await handleIsochroneSubmit(payload)

      expect(isReactive(graph.value)).toBe(false)
      expect(isReactive(isochroneData.value)).toBe(false)
    })

    // A 404 means this target has never compiled, which is a reason to compile,
    // not an error to show.
    it('compiles when there is no graph yet', async () => {
      fetchGraph.mockRejectedValue(new ApiError('no compiled graph', 404))
      compile.mockResolvedValue(queuedJob)
      const { loadGraph, graphFailed } = subject()

      await loadGraph('ca-hsr')

      expect(compile).toHaveBeenCalledWith('ca-hsr', expect.any(Object))
      expect(graphFailed.value).toBe(false)
    })

    it('reports a failure for anything other than a 404', async () => {
      fetchGraph.mockRejectedValue(new ApiError('boom', 500))
      const { loadGraph, graphFailed } = subject()

      await loadGraph('ca-hsr')

      expect(compile).not.toHaveBeenCalled()
      expect(graphFailed.value).toBe(true)
    })

    it('reports no failure when the session expired, since the user is being sent to sign in', async () => {
      fetchGraph.mockRejectedValue(new SessionExpiredError('GET /api/services/ca-hsr/graph failed: 401'))
      const { loadGraph, graphFailed } = subject()

      await loadGraph('ca-hsr')

      expect(compile).not.toHaveBeenCalled()
      expect(graphFailed.value).toBe(false)
    })

    it('reads near misses and clusters off the graph it loaded', async () => {
      fetchGraph.mockResolvedValue(graphWithMerge)
      const { loadGraph, nearMisses, realisedClusters } = subject()

      await loadGraph('ca-hsr')

      expect(nearMisses.value).toHaveLength(1)
      expect(realisedClusters.value[0].names).toEqual(['Union', 'Union Sq'])
    })

    it('prefers a freshly compiled graph over the one it loaded', async () => {
      vi.stubGlobal('fetch', succeedingJobFetch({ services: [], merge: { clusters: [], near_misses: [] } }))
      fetchGraph.mockResolvedValue(graphWithMerge)
      compile.mockResolvedValue(queuedJob)
      const { loadGraph, triggerCompile, nearMisses } = subject()
      await loadGraph('ca-hsr')

      await triggerCompile('ca-hsr')

      expect(nearMisses.value).toHaveLength(0)
    })
  })

  describe('compiling', () => {
    it('captures the compiled graph once the job succeeds', async () => {
      vi.stubGlobal('fetch', succeedingJobFetch({ services: [{ service_id: 's1', edges: [], wait_secs: 0 }] }))
      compile.mockResolvedValue(queuedJob)
      const { triggerCompile, graph, compileError, compiling } = subject()

      await triggerCompile('ca-hsr')

      expect(compile).toHaveBeenCalledWith('ca-hsr', expect.any(Object))
      expect(graph.value).toEqual({ services: [{ service_id: 's1', edges: [], wait_secs: 0 }] })
      expect(compileError.value).toBe('')
      expect(compiling.value).toBe(false)
    })

    it('surfaces a compile call that is refused outright', async () => {
      compile.mockRejectedValue(new ApiError('compile blew up', 500))
      const { triggerCompile, compileError, compiling } = subject()

      await triggerCompile('ca-hsr')

      expect(compileError.value).toBe("Couldn't reach the server. Your draft is saved; try again.")
      expect(compiling.value).toBe(false)
    })

    it('surfaces a job that polls to failed', async () => {
      vi.stubGlobal('fetch', failingJobFetch('graph has a disconnected stop'))
      compile.mockResolvedValue(queuedJob)
      const { triggerCompile, compileError, graph } = subject()

      await triggerCompile('ca-hsr')

      expect(compileError.value).toBe("This line couldn't be compiled. Check its stops and frequency windows, then try again.")
      expect(graph.value).toBeNull()
    })

    it('words a failed compile in terms of the scenario it is compiling', async () => {
      vi.stubGlobal('fetch', failingJobFetch('graph has a disconnected stop'))
      compile.mockResolvedValue(queuedJob)
      const { triggerCompile, compileError } = useAuthoredGraph(() => 'ca-hsr', {
        compile,
        fetchGraph,
        isochrone,
        noun: 'scenario',
      })

      await triggerCompile('ca-hsr')

      expect(compileError.value).toBe(
        "This network couldn't be compiled. Check its lines and interchanges, then try again.",
      )
    })

    // Only the isochrone endpoint answers 409 stale_graph; compile never has.
    // This retried it anyway, on a branch nothing could reach.
    it('does not retry a compile that is refused as stale', async () => {
      compile.mockRejectedValue(stale())
      const { triggerCompile, compileError } = subject()

      await triggerCompile('ca-hsr')

      expect(compile).toHaveBeenCalledTimes(1)
      expect(compileError.value).toBe('This line changed since it was last compiled. Compile it again, then retry.')
    })

    it('reports the form as loading while a compile is in flight', async () => {
      compile.mockResolvedValue(queuedJob)
      const { triggerCompile, isochroneFormLoading } = subject()

      const promise = triggerCompile('ca-hsr')
      expect(isochroneFormLoading.value).toBe(true)
      await promise
      expect(isochroneFormLoading.value).toBe(false)
    })
  })

  describe('plotting an isochrone', () => {
    it('plots against the current slug and stores the response', async () => {
      isochrone.mockResolvedValue(chain)
      const { handleIsochroneSubmit, isochroneData, origin } = subject()

      await handleIsochroneSubmit(payload)

      expect(isochrone).toHaveBeenCalledWith('ca-hsr', {
        lat: 37.7, lng: -122.4, budget_mins: 30, mode: 'walk',
      }, expect.any(Function))
      expect(isochroneData.value).toEqual(chain)
      expect(origin.value).toEqual({ lat: 37.7, lng: -122.4 })
    })

    it('forwards transit mode on the isochrone request', async () => {
      isochrone.mockResolvedValue(chain)
      const { handleIsochroneSubmit } = subject()

      await handleIsochroneSubmit({ ...payload, mode: 'transit' })

      expect(isochrone).toHaveBeenCalledWith('ca-hsr', expect.objectContaining({ mode: 'transit' }), expect.any(Function))
    })

    it('plots against whichever endpoints it was handed', async () => {
      isochrone.mockResolvedValue(chain)
      const { handleIsochroneSubmit } = subject(() => 'northbound-express')

      await handleIsochroneSubmit(payload)

      expect(isochrone).toHaveBeenCalledWith('northbound-express', expect.anything(), expect.any(Function))
    })

    it('does nothing without a slug', async () => {
      const { handleIsochroneSubmit } = subject(() => null)
      await handleIsochroneSubmit(payload)
      expect(isochrone).not.toHaveBeenCalled()
    })

    it('recompiles and retries transparently on a stale_graph 409', async () => {
      compile.mockResolvedValue(queuedJob)
      isochrone.mockRejectedValueOnce(stale()).mockResolvedValueOnce(chain)
      const { handleIsochroneSubmit, isochroneData, isochroneError } = subject()

      await handleIsochroneSubmit(payload)

      expect(compile).toHaveBeenCalledWith('ca-hsr', expect.any(Object))
      expect(compile).toHaveBeenCalledTimes(1)
      expect(isochroneData.value).toEqual(chain)
      expect(isochroneError.value).toBeNull()
    })

    it('gives up with an error once stale_graph retries are exhausted', async () => {
      compile.mockResolvedValue(queuedJob)
      isochrone.mockRejectedValue(stale())
      const { handleIsochroneSubmit, isochroneError, isochroneLoading } = subject()

      await handleIsochroneSubmit(payload)

      expect(isochrone).toHaveBeenCalledTimes(3)
      expect(isochroneError.value).toBe("Couldn't plot this travel zone. Please try again.")
      expect(isochroneLoading.value).toBe(false)
    })

    it('stops retrying when the recompile it needs fails', async () => {
      compile.mockRejectedValue(new ApiError('compile blew up', 500))
      isochrone.mockRejectedValue(stale())
      const { handleIsochroneSubmit, isochroneError } = subject()

      await handleIsochroneSubmit(payload)

      expect(isochrone).toHaveBeenCalledTimes(1)
      expect(isochroneError.value).toBe("Couldn't plot this travel zone. Please try again.")
    })

    it('surfaces an error without recompiling on a non-stale failure', async () => {
      isochrone.mockRejectedValue(new ApiError('boom', 500))
      const { handleIsochroneSubmit, isochroneError } = subject()

      await handleIsochroneSubmit(payload)

      expect(compile).not.toHaveBeenCalled()
      expect(isochroneError.value).toBe("Couldn't plot this travel zone. Please try again.")
    })

    it('fires trackIsochroneRequest on attempt with mode and budget', async () => {
      isochrone.mockResolvedValue(chain)
      const { handleIsochroneSubmit } = subject()

      await handleIsochroneSubmit(payload)

      expect(trackIsochroneRequest).toHaveBeenCalledWith('walk', 30)
    })

    it('fires trackIsochroneError with the HTTP status on an API error', async () => {
      isochrone.mockRejectedValue(new ApiError('boom', 500))
      const { handleIsochroneSubmit } = subject()

      await handleIsochroneSubmit(payload)

      expect(trackIsochroneError).toHaveBeenCalledWith('walk', 30, 500)
    })
  })

  // SPA-230: a routing job the API gave up on — the routing service being
  // down, chief among the reasons — carries its own reason. That reason is the
  // API's or the worker's text, so the authored pages say the same product
  // line the seeded one does, and the reason goes to the console.
  describe('a routing job the API failed', () => {
    const ROUTING_FAILED =
      "Routing couldn't finish this travel zone. Please try again, or try a different starting point."

    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    it('says routing could not finish, without the API error text', async () => {
      const reason = "The routing service isn't responding right now. Please try again in a few minutes."
      isochrone.mockRejectedValue(new JobFailedError('rj1', reason))
      const { handleIsochroneSubmit, isochroneError } = subject()

      await handleIsochroneSubmit(payload)

      expect(compile).not.toHaveBeenCalled()
      expect(isochroneError.value).toBe(ROUTING_FAILED)
      expect(console.warn).toHaveBeenCalledWith('[isochrone] routing job failed:', reason)
    })

    it('says the same when the API gave no reason', async () => {
      isochrone.mockRejectedValue(new JobFailedError('rj1', ''))
      const { handleIsochroneSubmit, isochroneError } = subject()

      await handleIsochroneSubmit(payload)

      expect(isochroneError.value).toBe(ROUTING_FAILED)
    })
  })

  // SPA-200. Unlike the seeded page, this measures against the compiled graph's
  // own nodes — the very set the API measures against — so the two agree
  // exactly and a local refusal is one the API would have made too.
  describe('an origin out of range of every station', () => {
    // The graph the page has loaded, with one station kmNorth kilometres north
    // of the payload's origin. A degree of latitude is ~111.19 km.
    function graphWithStationAt(kmNorth: number): TransitGraph {
      return {
        services: [],
        nodes: [{ slug: 'sf', names: ['San Francisco'], lat: 37.7 + kmNorth / 111.19, lng: -122.4 }],
      } as unknown as TransitGraph
    }

    async function loadedOver(graph: TransitGraph) {
      fetchGraph.mockResolvedValue(graph)
      const s = subject()
      await s.loadGraph('ca-hsr')
      return s
    }

    it('is refused without asking the API', async () => {
      const { handleIsochroneSubmit, isochroneError } = await loadedOver(graphWithStationAt(100))

      await handleIsochroneSubmit(payload)

      expect(isochrone).not.toHaveBeenCalled()
      expect(isochroneError.value).toContain('nearest station')
    })

    it('counts a refusal as an error, not as a request', async () => {
      const { handleIsochroneSubmit } = await loadedOver(graphWithStationAt(100))

      await handleIsochroneSubmit(payload)

      expect(trackIsochroneRequest).not.toHaveBeenCalled()
      expect(trackIsochroneError).toHaveBeenCalledWith('walk', 30, null)
    })

    it('leaves nothing spinning and no stale plot behind', async () => {
      const s = await loadedOver(graphWithStationAt(100))
      s.isochroneData.value = chain

      await s.handleIsochroneSubmit(payload)

      expect(s.isochroneLoading.value).toBe(false)
      expect(s.isochroneData.value).toBeNull()
    })

    // The counterpart, so a check that refused everything would not pass.
    it('plots normally when a station is within reach', async () => {
      isochrone.mockResolvedValue(chain)
      const { handleIsochroneSubmit, isochroneError } = await loadedOver(graphWithStationAt(1))

      await handleIsochroneSubmit(payload)

      expect(isochrone).toHaveBeenCalledOnce()
      expect(isochroneError.value).toBeNull()
    })

    // A graph with no nodes says nothing about how far away the origin is, so
    // the request goes out and the API decides with the real graph in hand.
    it('does not refuse against a graph it cannot see any stations in', async () => {
      isochrone.mockResolvedValue(chain)
      const { handleIsochroneSubmit } = subject()

      await handleIsochroneSubmit(payload)

      expect(isochrone).toHaveBeenCalledOnce()
    })

    // The arm for what the local check could not see — most plausibly a
    // recompile that has just moved or dropped the station it measured against.
    it('reports the API refusal in its own terms', async () => {
      isochrone.mockRejectedValue(
        new ApiError('too far', 422, 'origin_out_of_range', {
          nearest_station_slug: 'sf',
          nearest_station_km: 111.2,
          max_reach_km: 2.5,
        }),
      )
      const { handleIsochroneSubmit, isochroneError } = subject()

      await handleIsochroneSubmit(payload)

      expect(compile).not.toHaveBeenCalled()
      expect(isochroneError.value).toContain('111 km')
      expect(isochroneError.value).not.toContain('try again')
    })
  })

  // SPA-219: the API caps in-flight routing work across all three isochrone
  // endpoints, this one included, and refuses the enqueue with 429 +
  // `backlog_full` once it is full. The authored target is fine and so is the
  // request, so neither a recompile nor the generic failure is the answer.
  describe('an enqueue the API refused as backlog-full', () => {
    it('says the service is busy, and does not recompile', async () => {
      isochrone.mockRejectedValue(new ApiError('busy', 429, 'backlog_full'))
      const { handleIsochroneSubmit, isochroneError } = subject()

      await handleIsochroneSubmit(payload)

      expect(compile).not.toHaveBeenCalled()
      expect(isochroneError.value).toMatch(/plotting travel zones right now/)
      expect(isochroneError.value).not.toBe("Couldn't plot this travel zone. Please try again.")
    })
  })

  // A worker that has gone quiet will never answer, so the page stops waiting
  // out the job deadline the moment the status says so (SPA-503).
  describe('when live routing goes offline', () => {
    it('stops a plot in flight with the offline message and ignores its late answer', async () => {
      const pending = deferred<ChainResponse>()
      isochrone.mockReturnValueOnce(pending.promise)
      const offline = ref(false)
      const { handleIsochroneSubmit, isochroneData, isochroneError, isochroneLoading, isochroneFormLoading } =
        subject(undefined, () => offline.value)

      const plot = handleIsochroneSubmit(payload)
      await flushPromises()
      expect(isochroneLoading.value).toBe(true)

      offline.value = true
      await nextTick()

      expect(isochroneLoading.value).toBe(false)
      expect(isochroneFormLoading.value).toBe(false)
      expect(isochroneError.value).toBe(OFFLINE_REASON)

      pending.release(chain)
      await plot
      expect(isochroneData.value).toBeNull()
      expect(isochroneError.value).toBe(OFFLINE_REASON)
    })

    it('changes nothing when no plot is in flight', async () => {
      isochrone.mockResolvedValueOnce(chain)
      const offline = ref(false)
      const { handleIsochroneSubmit, isochroneData, isochroneError, isochroneLoading } =
        subject(undefined, () => offline.value)
      await handleIsochroneSubmit(payload)

      offline.value = true
      await nextTick()

      expect(isochroneData.value).toEqual(chain)
      expect(isochroneError.value).toBeNull()
      expect(isochroneLoading.value).toBe(false)
    })
  })

  // A detail page is a form the user can resubmit before the last answer lands.
  // Whichever attempt they started last is the one they are waiting on, so an
  // earlier one returning late must not write anything.
  describe('superseded attempts', () => {
    it('ignores the result of an isochrone the user has already resubmitted', async () => {
      const first = deferred<ChainResponse>()
      isochrone.mockReturnValueOnce(first.promise).mockResolvedValueOnce(otherChain)
      const { handleIsochroneSubmit, isochroneData } = subject()

      const stalePlot = handleIsochroneSubmit(payload)
      await handleIsochroneSubmit({ ...payload, duration: 45 })
      first.release(chain)
      await stalePlot

      expect(isochroneData.value).toEqual(otherChain)
    })

    it('ignores the failure of an isochrone the user has already resubmitted', async () => {
      const first = deferred<ChainResponse>()
      isochrone.mockReturnValueOnce(first.promise.then(() => { throw new ApiError('boom', 500) }))
      isochrone.mockResolvedValueOnce(chain)
      const { handleIsochroneSubmit, isochroneData, isochroneError, isochroneLoading } = subject()

      const stalePlot = handleIsochroneSubmit(payload)
      await handleIsochroneSubmit({ ...payload, duration: 45 })
      first.release(chain)
      await stalePlot

      expect(isochroneError.value).toBeNull()
      expect(isochroneData.value).toEqual(chain)
      expect(isochroneLoading.value).toBe(false)
    })

    it('ignores the result of a compile that has been superseded', async () => {
      const first = deferred<Job>()
      compile.mockReturnValueOnce(first.promise).mockResolvedValueOnce(queuedJob)
      const { triggerCompile, compileError } = subject()

      const staleCompile = triggerCompile('ca-hsr')
      await triggerCompile('ca-hsr')
      first.release({ ...queuedJob, id: 'job-old' })
      await staleCompile

      expect(compileError.value).toBe('')
    })

    // A load that 404s ends in a compile, so abandoning the load has to abandon
    // that compile too — `graph` prefers a compiled graph over a loaded one, so
    // an older load's compile landing late would win over the newer load.
    it('ignores the compile an abandoned graph load started', async () => {
      vi.stubGlobal('fetch', succeedingJobFetch(graphWithMerge))
      const firstCompile = deferred<Job>()
      fetchGraph
        .mockRejectedValueOnce(new ApiError('no compiled graph', 404))
        .mockResolvedValueOnce({ services: [], merge: {} })
      compile.mockReturnValueOnce(firstCompile.promise)

      const { loadGraph, graph } = subject()
      const staleLoad = loadGraph('ca-hsr')
      await loadGraph('other')
      firstCompile.release(queuedJob)
      await staleLoad
      await flushPromises()

      expect(graph.value).toEqual({ services: [], merge: {} })
    })

    it('ignores a graph load the caller has moved on from', async () => {
      const first = deferred<TransitGraph>()
      fetchGraph.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ services: [], merge: {} })
      const { loadGraph, graph } = subject()

      const staleLoad = loadGraph('ca-hsr')
      await loadGraph('other')
      first.release(graphWithMerge)
      await staleLoad

      expect(graph.value).toEqual({ services: [], merge: {} })
    })
  })

  describe('reset', () => {
    it('clears the graph, the plot, and every error', async () => {
      fetchGraph.mockResolvedValue(graphWithMerge)
      isochrone.mockResolvedValue(chain)
      const {
        loadGraph, handleIsochroneSubmit, reset,
        graph, graphFailed, isochroneData, origin, isochroneError, compileError,
      } = subject()
      await loadGraph('ca-hsr')
      await handleIsochroneSubmit(payload)

      reset()

      expect(graph.value).toBeNull()
      expect(graphFailed.value).toBe(false)
      expect(isochroneData.value).toBeNull()
      expect(origin.value).toBeNull()
      expect(isochroneError.value).toBeNull()
      expect(compileError.value).toBe('')
    })

    // Reset is how a caller abandons what is in flight, so an attempt that was
    // already running must not write its answer in afterwards.
    it('discards an isochrone that was in flight when it was called', async () => {
      const first = deferred<ChainResponse>()
      isochrone.mockReturnValueOnce(first.promise)
      const { handleIsochroneSubmit, reset, isochroneData, isochroneLoading } = subject()

      const abandoned = handleIsochroneSubmit(payload)
      reset()
      first.release(chain)
      await abandoned

      expect(isochroneData.value).toBeNull()
      expect(isochroneLoading.value).toBe(false)
    })
  })

  // SPA-467: the overlay tells the visitor where they are in the queue, for
  // every target this plots against — published, authored service, authored
  // scenario — and only the current plot's polls get to say it.
  describe('isochrone progress', () => {
    const pending = () => new Promise<ChainResponse>(() => {})

    it('starts at null, meaning no poll has answered yet', () => {
      expect(subject().isochroneProgress.value).toBeNull()
    })

    it('holds the latest poll of the plot in flight', async () => {
      isochrone.mockImplementationOnce((_slug, _request, onProgress) => {
        onProgress?.({ status: 'queued', queue_position: 2 })
        onProgress?.({ status: 'running' })
        return pending()
      })
      const { handleIsochroneSubmit, isochroneProgress } = subject()

      void handleIsochroneSubmit(payload)
      await flushPromises()

      expect(isochroneProgress.value).toEqual({ status: 'running' })
    })

    it('ignores polls from a plot already resubmitted', async () => {
      let reportOlder: ((progress: IsochroneProgress) => void) | undefined
      isochrone
        .mockImplementationOnce((_slug, _request, onProgress) => {
          reportOlder = onProgress
          return pending()
        })
        .mockImplementationOnce(() => pending())
      const { handleIsochroneSubmit, isochroneProgress } = subject()

      void handleIsochroneSubmit(payload)
      void handleIsochroneSubmit({ ...payload, mode: 'bike' })
      await flushPromises()
      reportOlder?.({ status: 'running' })

      expect(isochroneProgress.value).toBeNull()
    })

    // The last poll of a finished plot says succeeded; left standing, it would
    // word a later compile's wait as a plot.
    it('clears once the plot it describes has ended', async () => {
      isochrone.mockImplementationOnce(async (_slug, _request, onProgress) => {
        onProgress?.({ status: 'succeeded' })
        return chain
      })
      const { handleIsochroneSubmit, isochroneProgress } = subject()

      await handleIsochroneSubmit(payload)

      expect(isochroneProgress.value).toBeNull()
    })

    it('is cleared by reset', async () => {
      isochrone.mockImplementationOnce((_slug, _request, onProgress) => {
        onProgress?.({ status: 'queued', queue_position: 0 })
        return pending()
      })
      const { handleIsochroneSubmit, reset, isochroneProgress } = subject()

      void handleIsochroneSubmit(payload)
      await flushPromises()
      reset()

      expect(isochroneProgress.value).toBeNull()
    })
  })

  // A publication's graph is pinned, and the reader has no session to compile
  // with, so nothing that would compile runs for a target that cannot (SPA-359).
  describe('a pinned target', () => {
    function pinned(getSlug: () => string | null = () => 'ca-hsr') {
      return useAuthoredGraph(getSlug, { fetchGraph, isochrone })
    }

    it('reads the pinned graph', async () => {
      fetchGraph.mockResolvedValue(graphWithMerge)
      const { loadGraph, graph, loadedGraph } = pinned()

      await loadGraph('ca-hsr')

      expect(graph.value).toEqual(graphWithMerge)
      expect(loadedGraph.value).toEqual(graphWithMerge)
    })

    it('reports a 404 as not found instead of compiling', async () => {
      fetchGraph.mockRejectedValue(new ApiError('not found', 404))
      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)
      const { loadGraph, graphNotFound, graphFailed, compiling, compileError } = pinned()

      await loadGraph('ca-hsr')
      await flushPromises()

      expect(graphNotFound.value).toBe(true)
      expect(graphFailed.value).toBe(false)
      expect(compiling.value).toBe(false)
      expect(compileError.value).toBe('')
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('reports any other failed read as a failure, not as not found', async () => {
      fetchGraph.mockRejectedValue(new ApiError('boom', 500))
      const { loadGraph, graphNotFound, graphFailed } = pinned()

      await loadGraph('ca-hsr')

      expect(graphFailed.value).toBe(true)
      expect(graphNotFound.value).toBe(false)
    })

    it('reports a stale_graph as a fault without recompiling or retrying', async () => {
      fetchGraph.mockResolvedValue({ services: [] } as unknown as TransitGraph)
      isochrone.mockRejectedValue(stale())
      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)
      const { loadGraph, handleIsochroneSubmit, isochroneError, compiling } = pinned()

      await loadGraph('ca-hsr')
      await handleIsochroneSubmit(payload)
      await flushPromises()

      expect(isochrone).toHaveBeenCalledTimes(1)
      expect(fetchSpy).not.toHaveBeenCalled()
      expect(compiling.value).toBe(false)
      expect(isochroneError.value).toBeTruthy()
    })

    it('does nothing when asked to compile', async () => {
      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)
      const { triggerCompile, compiling, compileError } = pinned()

      await triggerCompile('ca-hsr')

      expect(compiling.value).toBe(false)
      expect(compileError.value).toBe('')
      expect(fetchSpy).not.toHaveBeenCalled()
    })
  })

  describe('announcing to a screen reader', () => {
    const announced = () => useToastHost().announcement.value?.message
    afterEach(() => useToastHost().clear())

    it('says the splash zone is being plotted, then that it is ready', async () => {
      const plotted = deferred<ChainResponse>()
      isochrone.mockReturnValue(plotted.promise)
      const { handleIsochroneSubmit } = subject()

      const promise = handleIsochroneSubmit(payload)
      expect(announced()).toBe('Plotting travel zone…')
      plotted.release(chain)
      await promise
      expect(announced()).toBe('Travel zone ready: no stations reached')
    })
  })
})
