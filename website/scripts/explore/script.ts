import { setTimeout as sleep } from 'node:timers/promises'
import { join } from 'node:path'
import type { CheckOutcome, Feature, Steps } from '../features/feature.ts'
import { signInAs } from '../sign-in.ts'
import { explain, firstLine } from '../verifyBrowser.ts'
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
  const { page, recording, act, look, touch, click } = watched
  const checks: CheckResult[] = []
  const step = async (label: string, action: () => Promise<unknown>) => void (await act(`script: ${label}`, action, QUIET_MS))
  const steps: Steps = {
    page,
    goto: (path) => step(`goto ${path}`, () => page.goto(stack.site + path)),
    async click(target) {
      const name = await touch(target)
      await step(`click ${name}`, () => click(target, name))
    },
    async fill(target, text) {
      const name = await touch(target)
      await step(`fill ${name} with "${text}"`, () => target.describe(name).fill(text))
    },
    async select(target, label) {
      const name = await touch(target)
      await step(`select "${label}" in ${name}`, () => target.describe(name).selectOption({ label }))
    },
    press: (key) => step(`press ${key}`, () => page.keyboard.press(key)),
    viewport: (name) => step(name, () => watched.viewport(name)),
    shot: (name) => watched.shot(join(out, `${name}.png`)),
    async check(id, description, predicate) {
      const { ok, detail } = await poll(predicate)
      checks.push({ id, description, ok, detail })
      await recording.note(ok, description)
      if (!ok) throw new Error(`check ${id} failed`)
      // A check waits for what a step brought up, which may be new controls.
      await look()
    },
    signIn: () => step('sign in', () => signInAs(page, stack.site, stack.email)),
  }
  await recording.actor('script', feature.id, 'The script checks everything with a known answer.')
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
