// One browser page and everything recorded about it. The feature's script and
// then the agent act on it through the same `act`, so what either of them runs
// into, and where either has been, lands in one place.

import type { Browser, Locator } from 'playwright'
import type { ViewportName } from '../features/feature.ts'
import { createRecorder, DESKTOP, PHONE, type Account } from '../verifyBrowser.ts'
import { startRecording } from './recording.ts'
import { untouched, unvisited, withoutQuery } from './remaining.ts'
import { controls, nameOf, summarize, type PageSummary } from './snapshot.ts'

export interface Stack extends Account {
  site: string
  api: string
}

export interface PageState extends PageSummary {
  path: string
  title: string
  sideways: number
}

const TIMEOUT_MS = 10_000

function pathOf(url: string): string {
  const { pathname, search } = new URL(url)
  return pathname + search
}

export async function openWatchedPage(browser: Browser, stack: Stack, video: string) {
  const recorder = createRecorder(stack.site, stack.api)
  const context = await browser.newContext({ viewport: DESKTOP })
  const page = await context.newPage()
  page.setDefaultTimeout(TIMEOUT_MS)

  const recording = await startRecording(page, video)

  let step = 'opening the browser'
  const where = () => `${step} on ${pathOf(page.url())}`
  recorder.watch(page, where)

  // Only one page is watched, so a link that opens a tab is noted, not followed.
  const newTabs: string[] = []
  context.on('page', (tab) => {
    newTabs.push(tab.url())
    void tab.close()
  })

  const seen = new Map<string, Set<string>>()
  const touched = new Set<string>()
  const visited = new Set<string>()

  let latest = ''
  async function snapshot(): Promise<string> {
    return (latest = await page.ariaSnapshot({ mode: 'ai' }))
  }

  async function look(): Promise<PageState> {
    await snapshot()
    const path = pathOf(page.url())
    visited.add(path)
    const key = withoutQuery(path)
    seen.set(key, new Set([...(seen.get(key) ?? []), ...controls(latest)]))
    return {
      ...summarize(latest),
      path,
      title: await page.title(),
      sideways: await recorder.sidewaysScroll(page, where()),
    }
  }

  return {
    page,
    recorder,
    recording,
    snapshot,
    look,
    newTabs,
    path: () => pathOf(page.url()),
    async act(label: string, action: () => Promise<unknown>, quietMs: number): Promise<PageState> {
      step = label
      await recording.during(label, async () => {
        await action()
        await recorder.settle(quietMs)
      })
      return look()
    },
    // The site draws its radios as pills: the input itself is out of sight, and
    // the label around it is what a visitor presses.
    async click(target: Locator, name: string, options?: { position: { x: number; y: number } }) {
      const label = target.and(page.locator('input[type="radio"], input[type="checkbox"]')).locator('xpath=ancestor::label')
      await ((await label.count()) === 1 ? label : target).describe(name).click(options)
    },
    async viewport(name: ViewportName) {
      await page.setViewportSize(name === 'phone' ? PHONE : DESKTOP)
      recording.resized(name === 'phone')
    },
    async shot(file: string) {
      await recording.undrawn(() => page.screenshot({ path: file }))
    },
    async touch(target: Locator): Promise<string> {
      const [control] = controls(await target.ariaSnapshot({ mode: 'ai' }))
      if (control) touched.add(control)
      return control ?? 'the page'
    },
    nameOf: (ref: string) => nameOf(latest, ref) ?? ref,
    untouched: () => untouched(seen, touched),
    unvisited: (pages: string[]) => unvisited(pages, visited),
  }
}

export type WatchedPage = Awaited<ReturnType<typeof openWatchedPage>>
