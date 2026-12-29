// Turns a recording into what a pull request can show: an MP4 and a GIF with
// the waiting cut out, and a list of what happens when.

import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { DESKTOP, PHONE } from '../verifyBrowser.ts'
import type { Moment, Recording, Span } from './recording.ts'

const FPS = 25
const LEAD_MS = 200
const TAIL_MS = 700

// What stays: every moment with a little room around it. An agent thinks for
// minutes between two actions, and nobody wants to watch that.
export function keep(moments: Span[], durationMs: number): Span[] {
  const kept: Span[] = []
  for (const moment of moments) {
    const from = Math.max(0, moment.from - LEAD_MS)
    const to = Math.min(durationMs, moment.to + TAIL_MS)
    const last = kept.at(-1)
    if (last && from <= last.to) last.to = Math.max(last.to, to)
    else if (from < to) kept.push({ from, to })
  }
  return kept
}

// When something at `at` in the recording happens in the cut.
export function cutTime(kept: Span[], at: number): number {
  return kept.reduce((elapsed, { from, to }) => elapsed + Math.max(0, Math.min(at, to) - from), 0)
}

export function timeline(kept: Span[], moments: Moment[]): string {
  const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
  const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ')
  return [
    '| Time | What |',
    '| --- | --- |',
    ...moments.map(({ from, label }) => `| ${clock(cutTime(kept, from))} | ${cell(label)} |`),
    '',
  ].join('\n')
}

const during = (spans: Span[]) =>
  spans.map(({ from, to }) => `between(t,${from / 1000},${Math.min(to, 1e9) / 1000})`).join('+')

// The recorder draws a phone in the top left corner of the frame, scaled to its
// height, over grey. This puts it in the middle, over black.
function filter(kept: Span[], phone: Span[]): string {
  const cut = `select='${during(kept)}',setpts=N/${FPS}/TB`
  if (phone.length === 0) return `[0:v]fps=${FPS},${cut}[out]`
  const width = 2 * Math.floor((PHONE.width * DESKTOP.height) / PHONE.height / 2)
  return [
    `[0:v]fps=${FPS},split[desktop][raw]`,
    `[raw]crop=${width}:${DESKTOP.height}:0:0,pad=${DESKTOP.width}:${DESKTOP.height}:(ow-iw)/2:0:black[phone]`,
    `[desktop][phone]overlay=enable='${during(phone)}',${cut}[out]`,
  ].join(';')
}

function run(command: string, args: string[]): string {
  const { error, status, stdout, stderr } = spawnSync(command, ['-v', 'error', ...args], { encoding: 'utf8' })
  if (error) throw new Error(`${command} is not installed (it comes with ffmpeg)`)
  if (status !== 0) throw new Error(`${command} failed: ${stderr.trim()}`)
  return stdout
}

const GIF_LIMIT_BYTES = 8_000_000
const GIF_TRIES = [{ fps: 5, width: 800 }, { fps: 4, width: 640 }, { fps: 3, width: 480 }]

export function packageVideo({ file, moments, phone }: Recording, out: string) {
  const seconds = run('ffprobe', ['-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file])
  const kept = keep(moments, Number(seconds) * 1000)
  const mp4 = join(out, 'video.mp4')
  run('ffmpeg', [
    '-y', '-i', file, '-filter_complex', filter(kept, phone), '-map', '[out]',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast', '-crf', '27', '-movflags', '+faststart', mp4,
  ])
  const gif = join(out, 'preview.gif')
  for (const { fps, width } of GIF_TRIES) {
    run('ffmpeg', [
      '-y', '-i', mp4, '-filter_complex',
      `fps=${fps},scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none`,
      gif,
    ])
    if (statSync(gif).size <= GIF_LIMIT_BYTES) break
  }
  return { mp4, gif, timeline: timeline(kept, moments) }
}
