import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { SAVE_BAR_HEIGHT, useSaveBar } from './useSaveBar'

describe('useSaveBar', () => {
  let height = 60
  let resized: () => void = () => {}

  beforeEach(() => {
    height = 60
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height)
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resized = callback }
      observe() {}
      disconnect() {}
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const Page = defineComponent({
    props: { ready: { type: Boolean, default: true } },
    setup() {
      const bar = ref<HTMLElement | null>(null)
      useSaveBar(bar)
      return { bar }
    },
    template: '<div v-if="ready" ref="bar" />',
  })

  const published = () => document.documentElement.style.getPropertyValue(SAVE_BAR_HEIGHT)

  it('publishes the height once the bar is on the page', async () => {
    const wrapper = mount(Page, { props: { ready: false } })
    expect(published()).toBe('')
    await wrapper.setProps({ ready: true })
    await nextTick()
    expect(published()).toBe('60px')
    wrapper.unmount()
  })

  it('follows the bar as it grows, and lets go when the page is left', async () => {
    const wrapper = mount(Page)
    await nextTick()
    height = 104
    resized()
    expect(published()).toBe('104px')
    wrapper.unmount()
    expect(published()).toBe('')
  })
})
