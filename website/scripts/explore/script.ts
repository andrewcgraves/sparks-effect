import { setTimeout as sleep } from 'node:timers/promises'
import { join } from 'node:path'
import type { CheckOutcome, Feature, Steps } from '../features/feature.ts'
import { DESKTOP, explain, firstLine, PHONE, submitSignIn } from '../verifyBrowser.ts'
import type { CheckResult } from './verdict.ts'
import type { Stack, WatchedPage } from './watchedPage.ts'

const CHECK_TIMEOUT_MS = 10_000
const CHECK_INTERVAL_MS = 250
// Short, because the check after a step waits for whatever is still to come.
const QUIET_MS = 150

async function poll(predicate: () => Promise<CheckOutcome>): Promise<{ ok: boolean; detail: string }> {
  const deadline = Date.now() + CHECK_TIMEOUT_MS
  for (;;) {
    let result: { ok: boolean; detail: string }
    try {
      const outcome = await predicate()
      result = typeof outcome === 'boolean' ? { ok: outcome, detail: '' } : outcome
    } catch (err) {
      result = { ok: false, detail: firstLine(err) }
    }
    if (result.ok || Date.now() > deadline) return result
    await sleep(CHECK_INTERVAL_MS)
  }
}

export async function runScript(feature: Feature, watched: WatchedPage, stack: Stack, out: string): Promise<CheckResult[]> {
  const { page, act, look, touch, click } = watched
  const checks: CheckResult[] = []
  const step = async (label: string, action: () => Promise<unknown>) => void (await act(`script: ${label}`, action, QUIET_MS))
  const steps: Steps = {
    page,
    goto: (path) => step(`goto ${path}`, () => page.goto(stack.site + path)),
    async click(target) {
      await touch(target)
      await step('click', () => click(target))
    },
    async fill(target, text) {
      await touch(target)
      await step(`fill "${text}"`, () => target.fill(text))
    },
    async select(target, label) {
      await touch(target)
      await step(`select "${label}"`, () => target.selectOption({ label }))
    },
    press: (key) => step(`press ${key}`, () => page.keyboard.press(key)),
    viewport: (name) => step(name, () => page.setViewportSize(name === 'phone' ? PHONE : DESKTOP)),
    async shot(name) {
      await page.screenshot({ path: join(out, `${name}.png`) })
    },
    async check(id, description, predicate) {
      const { ok, detail } = await poll(predicate)
      checks.push({ id, description, ok, detail })
      if (!ok) throw new Error(`check ${id} failed`)
      // A check waits for what a step brought up, which may be new controls.
      await look()
    },
    signIn: () => step('sign in', () => submitSignIn(page, stack.site, stack)),
  }
  try {
    await feature.script(steps)
  } catch (err) {
    if (checks.every((check) => check.ok)) {
      checks.push({ id: 'script', description: 'the script runs to its end', ok: false, detail: explain(err) })
    }
    await steps.shot('failure').catch(() => {})
  }
  return checks
}
