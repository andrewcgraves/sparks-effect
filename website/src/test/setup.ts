import { format } from 'node:util'
import { afterAll, afterEach } from 'vitest'

if (typeof window !== 'undefined' && !window.localStorage) {
  const entries = new Map<string, string>()

  const memoryStorage: Storage = {
    get length() {
      return entries.size
    },
    key: (index: number) => [...entries.keys()][index] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, String(value)),
    removeItem: (key: string) => void entries.delete(key),
    clear: () => entries.clear(),
  }

  Object.defineProperty(window, 'localStorage', {
    value: memoryStorage,
    configurable: true,
    writable: true,
  })
}

// A green run means no spec reached the network and nothing warned: Vue,
// vue-router and Vitest all warn through console.warn. A spec that expects a
// fetch stubs it (vi.stubGlobal('fetch', ...)); one that expects a warning
// silences it (vi.spyOn(console, 'warn').mockImplementation(...)). Both replace
// these defaults, and vi.unstubAllGlobals / vi.restoreAllMocks put them back.
const faults: string[] = []

globalThis.fetch = (input: RequestInfo | URL) => {
  const url = input instanceof Request ? input.url : String(input)
  faults.push(`unmocked fetch: ${url}`)
  return Promise.reject(new Error(`unmocked fetch: ${url}`))
}

console.warn = (...args: unknown[]) => {
  faults.push(`console.warn: ${format(...args)}`)
}

function failOnFaults(): void {
  if (faults.length === 0) return
  const found = faults.splice(0)
  throw new Error(`${found.length} unmocked fetch or console.warn:\n${found.join('\n')}`)
}

afterEach(failOnFaults)
afterAll(failOnFaults)
