// Films the watched page. Playwright draws the pointer and names each action;
// this adds who is acting and what each check found, and remembers when it all
// happened, so video.ts can cut out the waiting in between.

import { setTimeout as sleep } from 'node:timers/promises'
import type { Page } from 'playwright'
import { DESKTOP } from '../verifyBrowser.ts'

export interface Span {
  from: number
  to: number
}

export interface Moment extends Span {
  label: string
}

const ACTORS = { script: '#3e63dd', agent: '#ab4aba' }
const ACTION_MS = 600
const NOTE_MS = 1_000
const CARD_MS = 2_200

const escape = (text: string) => text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`)

export async function startRecording(page: Page, file: string) {
  const { screencast } = page
  await screencast.start({ path: file, size: DESKTOP })
  const began = Date.now()
  const now = () => Date.now() - began
  const moments: Moment[] = []
  const phone: Span[] = []
  const nameActions = () => screencast.showActions({ position: 'bottom', duration: ACTION_MS, fontSize: 18 })
  await nameActions()
  let strip = await screencast.showOverlay('')

  async function during<T>(label: string, work: () => Promise<T>): Promise<T> {
    const from = now()
    try {
      return await work()
    } finally {
      moments.push({ from, to: now(), label })
    }
  }

  const card = (title: string, description: string) =>
    during(title, () => screencast.showChapter(title, { description, duration: CARD_MS }))

  return {
    file,
    moments,
    phone,
    during,
    card,
    // Down the left edge, because every other edge of the site has controls on it.
    async actor(who: keyof typeof ACTORS, title: string, description: string) {
      await strip.dispose()
      strip = await screencast.showOverlay(`
        <div style="position:fixed;inset:0 auto 0 0;width:5px;background:${ACTORS[who]}"></div>
        <div style="position:fixed;left:0;top:50%;transform:translateY(-50%) rotate(180deg);writing-mode:vertical-rl;padding:12px 3px;border-radius:6px 0 0 6px;background:${ACTORS[who]};color:#fff;font:600 12px system-ui;letter-spacing:.08em;text-transform:uppercase">${who}</div>`)
      await card(title, description)
    },
    async note(ok: boolean, text: string) {
      await during(`${ok ? '✓' : '✗'} ${text}`, async () => {
        await screencast.showOverlay(
          `<div style="position:fixed;left:50%;top:76px;transform:translateX(-50%);width:max-content;max-width:84%;padding:8px 14px;border-radius:8px;background:${ok ? '#1f7a4d' : '#c62a2f'};color:#fff;font:600 15px/1.35 system-ui;box-shadow:0 4px 18px rgba(0,0,0,.3)">${ok ? '✓' : '✗'} ${escape(text)}</div>`,
          { duration: NOTE_MS },
        )
        await sleep(NOTE_MS)
      })
    },
    resized(toPhone: boolean) {
      const last = phone.at(-1)
      if (toPhone && last?.to !== Infinity) phone.push({ from: now(), to: Infinity })
      if (!toPhone && last?.to === Infinity) last.to = now()
    },
    // An action's name includes the text it types, which here is a password.
    async unnamed(work: () => Promise<unknown>) {
      await screencast.hideActions()
      await work()
      await nameActions()
    },
    // A screenshot is of the site, without anything the recording draws on it.
    async undrawn(work: () => Promise<unknown>) {
      await screencast.hideOverlays()
      try {
        await work()
      } finally {
        await screencast.showOverlays()
      }
    },
    async end(title: string, description: string) {
      await card(title, description)
      await screencast.stop()
    },
  }
}

export type Recording = Awaited<ReturnType<typeof startRecording>>
