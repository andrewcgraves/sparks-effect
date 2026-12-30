import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { ApiError, SessionExpiredError } from '../api/authoring/client'
import type { Scenario } from '../api/authoring/types'

vi.mock('../api/authoring/services', () => ({ deleteService: vi.fn() }))
vi.mock('../api/authoring/scenarios', () => ({ deleteScenario: vi.fn(), fetchMyScenarios: vi.fn() }))
vi.mock('../api/publications', () => ({ fetchServicePublication: vi.fn() }))
vi.mock('../api/authoring/routes', () => ({ deleteRoute: vi.fn() }))

const push = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))

import { serviceDeletionBody, useRouteDeletion, useScenarioDeletion, useServiceDeletion } from './useDeletion'
import { useConfirmHost } from './useConfirm'
import { useToastHost } from './useToast'
import DeleteMenu from '../components/DeleteMenu.vue'
import { mountSharedHosts } from '../test/sharedHosts'
import { deleteService } from '../api/authoring/services'
import { deleteScenario, fetchMyScenarios } from '../api/authoring/scenarios'
import { deleteRoute } from '../api/authoring/routes'
import { fetchServicePublication } from '../api/publications'
import type { ServicePublication } from '../api/publications'

const coastExpress = { id: 'svc1', slug: 'coast-express', name: 'Coast Express' }

function scenarioWith(id: string, serviceIds: string[]): Scenario {
  return { id, slug: id, name: id, description: '', service_ids: serviceIds }
}

const { pending, settle } = useConfirmHost()
const { toasts, clear } = useToastHost()

// The confirm opens once its consequences are gathered, so wait for it rather
// than for a fixed number of ticks.
async function answer(confirmed: boolean): Promise<void> {
  await vi.waitFor(() => expect(pending.value).not.toBeNull())
  settle(confirmed)
}

describe('serviceDeletionBody', () => {
  it('names the compile history alone when the service is in no scenario and unpublished', () => {
    expect(serviceDeletionBody({ scenarioCount: 0, published: false }))
      .toBe("Its compile history goes too. This can't be undone.")
  })

  it('counts the scenarios it will be removed from', () => {
    expect(serviceDeletionBody({ scenarioCount: 1, published: false }))
      .toBe("Its compile history goes too, and it will be removed from 1 network. This can't be undone.")
    expect(serviceDeletionBody({ scenarioCount: 2, published: false }))
      .toBe("Its compile history goes too, and it will be removed from 2 networks. This can't be undone.")
  })

  it('warns that a published service takes its public page with it', () => {
    expect(serviceDeletionBody({ scenarioCount: 0, published: true }))
      .toBe("Its compile history goes too. Its public page will stop working. This can't be undone.")
  })

  it('still warns, conditionally, when neither count nor publication could be checked', () => {
    expect(serviceDeletionBody({ scenarioCount: null, published: null })).toBe(
      "Its compile history goes too, and it will be removed from any network it's in. "
      + "If it's published, its public page will stop working. This can't be undone.",
    )
  })
})

describe('useServiceDeletion', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clear()
    vi.mocked(fetchMyScenarios).mockResolvedValue([
      scenarioWith('a', ['svc1', 'svc9']),
      scenarioWith('b', ['svc9']),
      scenarioWith('c', ['svc1']),
    ])
    vi.mocked(fetchServicePublication).mockRejectedValue(new ApiError('no publication', 404, 'not_found'))
    vi.mocked(deleteService).mockResolvedValue()
  })

  afterEach(() => settle(false))

  it('looks up its scenarios and publication before asking', async () => {
    const { confirmAndDelete } = useServiceDeletion()
    void confirmAndDelete(coastExpress)
    await vi.waitFor(() => expect(pending.value).not.toBeNull())
    expect(fetchMyScenarios).toHaveBeenCalledTimes(1)
    expect(fetchServicePublication).toHaveBeenCalledWith('coast-express')
  })

  it('shows a destructive confirm with the scenario count and no public-page warning when unpublished', async () => {
    const { confirmAndDelete } = useServiceDeletion()
    void confirmAndDelete(coastExpress)
    await vi.waitFor(() => expect(pending.value).not.toBeNull())
    expect(pending.value).toMatchObject({
      title: "Delete 'Coast Express'?",
      body: "Its compile history goes too, and it will be removed from 2 networks. This can't be undone.",
      confirmLabel: 'Delete line',
      destructive: true,
    })
  })

  it('warns when the service is published', async () => {
    vi.mocked(fetchServicePublication).mockResolvedValue({ published_at: '2026-09-01T00:00:00Z' } as ServicePublication)
    const { confirmAndDelete } = useServiceDeletion()
    void confirmAndDelete(coastExpress)
    await vi.waitFor(() => expect(pending.value).not.toBeNull())
    expect(pending.value?.body).toContain('Its public page will stop working.')
  })

  it('deletes nothing when declined', async () => {
    const { confirmAndDelete } = useServiceDeletion()
    const done = confirmAndDelete(coastExpress)
    await answer(false)
    expect(await done).toBe(false)
    expect(deleteService).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('deletes, toasts and goes to My authoring when confirmed', async () => {
    const { confirmAndDelete } = useServiceDeletion()
    const done = confirmAndDelete(coastExpress)
    await answer(true)
    expect(await done).toBe(true)
    expect(deleteService).toHaveBeenCalledWith('coast-express')
    expect(toasts.value.map((t) => t.message)).toEqual(["Deleted 'Coast Express'"])
    expect(push).toHaveBeenCalledWith('/authoring')
  })

  it('stays put and toasts the reason when the delete fails', async () => {
    vi.mocked(deleteService).mockRejectedValue(new ApiError('boom', 500, 'internal'))
    const { confirmAndDelete, deleting } = useServiceDeletion()
    const done = confirmAndDelete(coastExpress)
    await answer(true)
    expect(await done).toBe(false)
    expect(push).not.toHaveBeenCalled()
    expect(toasts.value).toHaveLength(1)
    expect(toasts.value[0]).toMatchObject({ kind: 'error' })
    expect(toasts.value[0].message).toMatch(/^Not deleted: /)
    expect(deleting.value).toBe(false)
  })

  it('toasts nothing when the session expired mid-delete, since sign-in is already on its way', async () => {
    vi.mocked(deleteService).mockRejectedValue(new SessionExpiredError('DELETE failed: 401'))
    const { confirmAndDelete } = useServiceDeletion()
    const done = confirmAndDelete(coastExpress)
    await answer(true)
    expect(await done).toBe(false)
    expect(toasts.value).toHaveLength(0)
    expect(push).not.toHaveBeenCalled()
  })

  it('is busy from the yes until the delete settles, and ignores a second click from the first', async () => {
    let finish: () => void = () => {}
    vi.mocked(deleteService).mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const { confirmAndDelete, deleting } = useServiceDeletion()
    const done = confirmAndDelete(coastExpress)
    expect(deleting.value).toBe(false)
    expect(await confirmAndDelete(coastExpress)).toBe(false)
    await answer(true)
    await vi.waitFor(() => expect(deleteService).toHaveBeenCalled())
    expect(deleting.value).toBe(true)
    expect(await confirmAndDelete(coastExpress)).toBe(false)
    finish()
    await done
    expect(deleting.value).toBe(false)
    expect(fetchServicePublication).toHaveBeenCalledTimes(1)
    expect(deleteService).toHaveBeenCalledTimes(1)
  })

  it('can be asked again once called off', async () => {
    const { confirmAndDelete } = useServiceDeletion()
    const done = confirmAndDelete(coastExpress)
    await answer(false)
    expect(await done).toBe(false)
    void confirmAndDelete(coastExpress)
    await vi.waitFor(() => expect(pending.value).not.toBeNull())
  })
})

describe('useScenarioDeletion', () => {
  const caHsr = { id: 's1', slug: 'ca-hsr', name: 'CA HSR' }

  beforeEach(() => {
    vi.clearAllMocks()
    clear()
    vi.mocked(deleteScenario).mockResolvedValue()
  })

  afterEach(() => settle(false))

  it('asks first, saying its services stay', async () => {
    const { confirmAndDelete } = useScenarioDeletion()
    void confirmAndDelete(caHsr)
    await vi.waitFor(() => expect(pending.value).not.toBeNull())
    expect(pending.value).toMatchObject({
      title: "Delete 'CA HSR'?",
      body: "Its builds go too. Its lines aren't deleted. This can't be undone.",
      confirmLabel: 'Delete network',
      destructive: true,
    })
  })

  it('deletes, toasts and goes to My authoring when confirmed', async () => {
    const { confirmAndDelete } = useScenarioDeletion()
    const done = confirmAndDelete(caHsr)
    await answer(true)
    expect(await done).toBe(true)
    expect(deleteScenario).toHaveBeenCalledWith('ca-hsr')
    expect(toasts.value.map((t) => t.message)).toEqual(["Deleted 'CA HSR'"])
    expect(push).toHaveBeenCalledWith('/authoring')
  })
})

describe('useRouteDeletion', () => {
  const mainLine = { id: 'rt1', slug: 'main-line', name: 'Main Line' }

  beforeEach(() => {
    vi.clearAllMocks()
    clear()
    vi.mocked(deleteRoute).mockResolvedValue()
  })

  afterEach(() => settle(false))

  it('asks first, in route words', async () => {
    const { confirmAndDelete } = useRouteDeletion()
    void confirmAndDelete(mainLine)
    await vi.waitFor(() => expect(pending.value).not.toBeNull())
    expect(pending.value).toMatchObject({
      title: "Delete 'Main Line'?",
      body: "Its shape and details go, and lines can't pick it any more. This can't be undone.",
      confirmLabel: 'Delete route',
      destructive: true,
    })
  })

  it('deletes, toasts and goes to My authoring when confirmed', async () => {
    const { confirmAndDelete } = useRouteDeletion()
    const done = confirmAndDelete(mainLine)
    await answer(true)
    expect(await done).toBe(true)
    expect(deleteRoute).toHaveBeenCalledWith('main-line')
    expect(toasts.value.map((t) => t.message)).toEqual(["Deleted 'Main Line'"])
    expect(push).toHaveBeenCalledWith('/authoring')
  })

  it('toasts the lines still built on it when the API refuses', async () => {
    vi.mocked(deleteRoute).mockRejectedValue(
      new ApiError('DELETE failed: 409', 409, 'route_in_use', { services: 0, user_services: 2, segments: 0 }),
    )
    const { confirmAndDelete } = useRouteDeletion()
    const done = confirmAndDelete(mainLine)
    await answer(true)
    expect(await done).toBe(false)
    expect(toasts.value[0]).toMatchObject({
      kind: 'error',
      message: 'Not deleted: used by 2 lines. Move them to another route first.',
    })
    expect(push).not.toHaveBeenCalled()
  })
})

describe.each([
  { noun: 'service', useNounDeletion: useServiceDeletion },
  { noun: 'scenario', useNounDeletion: useScenarioDeletion },
  { noun: 'route', useNounDeletion: useRouteDeletion },
] as const)('calling off the delete of a $noun', ({ noun, useNounDeletion }) => {
  let hosts: ReturnType<typeof mountSharedHosts>
  let menu: ReturnType<typeof mountMenu>
  let answerLookup: () => void

  function mountMenu() {
    return mount(defineComponent({
      components: { DeleteMenu },
      setup: () => ({ noun, ...useNounDeletion(), target: coastExpress }),
      template: '<DeleteMenu :noun="noun" :deleting="deleting" @delete="confirmAndDelete(target)" />',
    }), { attachTo: document.body })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(fetchMyScenarios).mockReturnValue(new Promise((resolve) => { answerLookup = () => resolve([]) }))
    vi.mocked(fetchServicePublication).mockRejectedValue(new ApiError('no publication', 404, 'not_found'))
    hosts = mountSharedHosts()
    menu = mountMenu()
  })

  afterEach(() => {
    menu.unmount()
    hosts.unmount()
  })

  it.each([
    ['Keep it', () => hosts.cancelButton().trigger('click')],
    ['Escape', () => hosts.dialog().trigger('keydown', { key: 'Escape' })],
  ])('puts the focus back on its button after %s', async (_, callOff) => {
    const button = menu.get<HTMLButtonElement>(`[data-testid="delete-${noun}"]`)
    button.element.focus()
    await button.trigger('click')
    // Chromium takes the focus from a button that becomes disabled and
    // happy-dom leaves it there, so the focus alone would not show the loss.
    expect(button.element.disabled).toBe(false)
    answerLookup()
    await flushPromises()
    expect(hosts.dialogOpen()).toBe(true)
    expect(button.element.disabled).toBe(false)

    await callOff()
    await flushPromises()
    expect(hosts.dialogOpen()).toBe(false)
    expect(document.activeElement).toBe(button.element)
  })
})
