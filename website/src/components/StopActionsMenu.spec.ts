import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import StopActionsMenu from './StopActionsMenu.vue'

const mounted: VueWrapper[] = []

function mountMenu(props: Partial<{ first: boolean; last: boolean; editingPosition: boolean }> = {}) {
  const wrapper = mount(StopActionsMenu, {
    props: { label: 'Fresno', index: 3, first: false, last: false, editingPosition: false, ...props },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

function itemTexts(wrapper: VueWrapper): string[] {
  return wrapper.findAll('[role="menuitem"]').map((item) => item.text())
}

describe('StopActionsMenu', () => {
  afterEach(() => {
    while (mounted.length) mounted.pop()!.unmount()
  })

  it('names the stop on its button and on every item', async () => {
    const wrapper = mountMenu()
    const trigger = wrapper.get('[data-testid="stop-actions-3"]')
    expect(trigger.attributes('aria-label')).toBe('Actions for Fresno')
    expect(trigger.attributes('aria-expanded')).toBe('false')

    await trigger.trigger('click')

    expect(trigger.attributes('aria-expanded')).toBe('true')
    expect(trigger.attributes('aria-controls')).toBe(wrapper.get('[role="menu"]').attributes('id'))
    expect(itemTexts(wrapper)).toEqual([
      'Move Fresno up',
      'Move Fresno down',
      'Edit position of Fresno',
      'Show Fresno on map',
      'Remove Fresno',
    ])
  })

  it('offers to hide the position while it is being edited', async () => {
    const wrapper = mountMenu({ editingPosition: true })
    await wrapper.get('[data-testid="stop-actions-3"]').trigger('click')

    expect(wrapper.get('[data-testid="stop-edit-position-3"]').text()).toBe('Hide position of Fresno')
  })

  it('opens on the last item from ArrowUp, and walks with Home and End', async () => {
    const wrapper = mountMenu()
    const trigger = wrapper.get('[data-testid="stop-actions-3"]')

    await trigger.trigger('keydown', { key: 'ArrowUp' })
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-testid="stop-remove-3"]').element)

    await wrapper.get('[role="menu"]').trigger('keydown', { key: 'Home' })
    expect(document.activeElement).toBe(wrapper.get('[data-testid="stop-up-3"]').element)
    await wrapper.get('[role="menu"]').trigger('keydown', { key: 'End' })
    expect(document.activeElement).toBe(wrapper.get('[data-testid="stop-remove-3"]').element)
    await wrapper.get('[role="menu"]').trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(wrapper.get('[data-testid="stop-up-3"]').element)
  })

  it('reports the item chosen, closes, and hands focus back to its button', async () => {
    const wrapper = mountMenu()
    const trigger = wrapper.get('[data-testid="stop-actions-3"]')
    await trigger.trigger('click')

    await wrapper.get('[data-testid="stop-show-3"]').trigger('click')

    expect(wrapper.emitted()).toHaveProperty('show-on-map')
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
  })

  it('closes without taking focus when tabbed out of', async () => {
    const wrapper = mountMenu()
    await wrapper.get('[data-testid="stop-actions-3"]').trigger('click')

    await wrapper.get('[role="menu"]').trigger('keydown', { key: 'Tab' })

    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
  })

  it('closes on a press anywhere outside it', async () => {
    const wrapper = mountMenu()
    await wrapper.get('[data-testid="stop-actions-3"]').trigger('click')

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()

    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
  })

  it('stays open for a press inside it', async () => {
    const wrapper = mountMenu()
    await wrapper.get('[data-testid="stop-actions-3"]').trigger('click')

    wrapper.get('[role="menu"]').element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()

    expect(wrapper.find('[role="menu"]').exists()).toBe(true)
  })

  it('emits nothing for a move it cannot make, and stays open', async () => {
    const wrapper = mountMenu({ first: true })
    await wrapper.get('[data-testid="stop-actions-3"]').trigger('click')

    await wrapper.get('[data-testid="stop-up-3"]').trigger('click')

    expect(wrapper.emitted('move-up')).toBeUndefined()
    expect(wrapper.find('[role="menu"]').exists()).toBe(true)
  })

  // Marked unavailable rather than disabled, so the arrow keys still land on
  // it and a screen reader hears that the move exists but cannot be made here.
  it('keeps a move it cannot make in the arrow-key walk, marked unavailable', async () => {
    const wrapper = mountMenu({ last: true })
    await wrapper.get('[data-testid="stop-actions-3"]').trigger('click')
    await flushPromises()
    const down = wrapper.get('[data-testid="stop-down-3"]')
    expect(down.attributes('aria-disabled')).toBe('true')
    expect(down.attributes('disabled')).toBeUndefined()
    expect(wrapper.get('[data-testid="stop-up-3"]').attributes('aria-disabled')).toBeUndefined()

    expect(document.activeElement).toBe(wrapper.get('[data-testid="stop-up-3"]').element)
    await wrapper.get('[role="menu"]').trigger('keydown', { key: 'ArrowDown' })

    expect(document.activeElement).toBe(down.element)
  })

  it('opens on the first move it can make, not on one it cannot', async () => {
    const wrapper = mountMenu({ first: true })

    await wrapper.get('[data-testid="stop-actions-3"]').trigger('click')
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('[data-testid="stop-down-3"]').element)
    await wrapper.get('[role="menu"]').trigger('keydown', { key: 'Home' })
    expect(document.activeElement).toBe(wrapper.get('[data-testid="stop-up-3"]').element)
  })

  // jsdom lays nothing out, so the button's place, the menu's height and the
  // window's are given here.
  describe('which way it opens', () => {
    const MENU_HEIGHT = 168

    afterEach(() => vi.restoreAllMocks())

    async function openWithButtonAt(top: number, windowHeight: number): Promise<string[]> {
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(windowHeight)
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(MENU_HEIGHT)
      const wrapper = mountMenu()
      const trigger = wrapper.get('[data-testid="stop-actions-3"]')
      vi.spyOn(trigger.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 28, 28))
      await trigger.trigger('click')
      await flushPromises()
      expect(document.activeElement).toBe(wrapper.get('[data-testid="stop-up-3"]').element)
      return wrapper.get('[role="menu"]').classes()
    }

    it('drops below its button where the window has room for it', async () => {
      const classes = await openWithButtonAt(300, 800)
      expect(classes).toContain('top-full')
      expect(classes).not.toContain('bottom-full')
    })

    it('rises above a button too near the foot of the window', async () => {
      const classes = await openWithButtonAt(721, 800)
      expect(classes).toContain('bottom-full')
      expect(classes).not.toContain('top-full')
    })

    it('stays below when a short window has even less room above', async () => {
      expect(await openWithButtonAt(60, 200)).toContain('top-full')
    })
  })
})
