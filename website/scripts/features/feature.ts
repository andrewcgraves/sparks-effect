import type { Locator, Page } from 'playwright'

export type CheckOutcome = boolean | { ok: boolean; detail: string }
export type ViewportName = 'phone' | 'desktop'

// What a feature's script drives the browser with. Every step records the
// control it used, so the hand-off can say which ones nobody has.
export interface Steps {
  page: Page
  goto(path: string): Promise<void>
  click(target: Locator): Promise<void>
  fill(target: Locator, text: string): Promise<void>
  select(target: Locator, label: string): Promise<void>
  press(key: string): Promise<void>
  viewport(name: ViewportName): Promise<void>
  shot(name: string): Promise<void>
  // Polls until the predicate holds, for up to ten seconds. A check that never
  // holds ends the script: what follows was written for the state it proves.
  check(id: string, description: string, predicate: () => Promise<CheckOutcome>): Promise<void>
  signIn(): Promise<void>
}

export interface Feature {
  id: string
  surface: string
  // Paths a run should reach. `:slug` stands for any one segment; a query is
  // only compared when the entry has one.
  pages: string[]
  goals: string[]
  vary: string[]
  // Each decidable from a snapshot, a URL, an attribute or a state line.
  rules: { id: string; text: string }[]
  // What an agent would otherwise spend actions finding out again.
  known: string[]
  script(steps: Steps): Promise<void>
}

export function equals(got: unknown, want: unknown): CheckOutcome {
  const [actual, expected] = [JSON.stringify(got), JSON.stringify(want)]
  return { ok: actual === expected, detail: actual === expected ? '' : `got ${actual}, want ${expected}` }
}

export async function texts(target: Locator): Promise<string[]> {
  return (await target.allTextContents()).map((text) => text.replace(/\s+/g, ' ').trim())
}
