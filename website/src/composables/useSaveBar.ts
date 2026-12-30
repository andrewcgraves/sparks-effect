import { onBeforeUnmount, watch, type Ref } from 'vue'

export const SAVE_BAR_HEIGHT = '--save-bar-height'

export function useSaveBar(bar: Ref<HTMLElement | null>): void {
  // The bar is held to the foot of the window, where toasts stack too. They read
  // its height from here to sit above its buttons rather than over them.
  let resize: ResizeObserver | null = null

  function clear(): void {
    resize?.disconnect()
    resize = null
    document.documentElement.style.removeProperty(SAVE_BAR_HEIGHT)
  }

  watch(bar, (el) => {
    clear()
    if (!el) return
    const measure = () => document.documentElement.style.setProperty(SAVE_BAR_HEIGHT, `${el.offsetHeight}px`)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    resize = new ResizeObserver(measure)
    resize.observe(el, { box: 'border-box' })
  }, { flush: 'post', immediate: true })

  onBeforeUnmount(clear)
}
