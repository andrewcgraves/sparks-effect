// The process that outlives each command: it owns the browser, runs the
// feature's script, then answers one command at a time over a unix socket.

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator } from 'playwright'
import type { Feature } from '../features/feature.ts'
import { explain, firstLine, launch } from '../verifyBrowser.ts'
import { runScript } from './script.ts'
import { AnswersError, judge, parseAnswers, report, summary, withoutStack, type CheckResult, type Evidence } from './verdict.ts'
import { packageVideo } from './video.ts'
import { openWatchedPage, type PageState, type Stack, type WatchedPage } from './watchedPage.ts'

const VERIFY_DIR = join(import.meta.dirname, '../../node_modules/.tmp/verify')
export const STACK_FILE = join(VERIFY_DIR, 'stack.json')
export const EXPLORE_DIR = join(VERIFY_DIR, 'explore')
export const SESSION_FILE = join(EXPLORE_DIR, 'session.json')
export const LOG_FILE = join(EXPLORE_DIR, 'session.log')

export interface SessionInfo {
  feature: string
  socket: string
}

export interface Reply {
  text: string
  exitCode: number
}

const ACTION_BUDGET = 12
// Longer than the pause the forms leave after typing before they ask the API,
// so the state printed after an action includes that answer.
const QUIET_MS = 600
const IDLE_MS = 30 * 60_000
const MAX_CONTROLS_PER_PAGE = 24

// The command was not understood or could not be started; the page is as it was.
class Refusal extends Error {}

interface Action {
  label: string
  run(): Promise<unknown>
}

function parseAction([command, ...args]: string[], watched: WatchedPage, site: string): Action | null {
  const { page, nameOf } = watched
  const label = [command, ...args].join(' ')
  const usage = (form: string): never => {
    throw new Refusal(`usage: ${form}`)
  }
  async function find(ref: string): Promise<Locator> {
    const target = page.locator(`aria-ref=${ref}`).describe(nameOf(ref))
    if ((await target.count()) === 0) throw new Refusal(`${ref} is not on the page now; take a snapshot for its refs`)
    return target
  }
  switch (command) {
    case 'goto': {
      const [path] = args
      if (args.length !== 1 || !path.startsWith('/') || path.startsWith('//')) usage('goto <path>, starting with /')
      return { label, run: () => page.goto(site + path) }
    }
    case 'click': {
      const [ref, flag, at] = args
      const [, x, y] = at?.match(/^(\d+),(\d+)$/) ?? []
      if (args.length !== 1 && (args.length !== 3 || flag !== '--at' || y === undefined)) usage('click <ref> [--at x,y]')
      const name = nameOf(ref)
      return {
        label: `click ${name}${at ? ` at ${at}` : ''}`,
        run: async () => watched.click(await find(ref), name, at ? { position: { x: Number(x), y: Number(y) } } : undefined),
      }
    }
    case 'fill': {
      if (args.length === 0 || args.length % 2 !== 0) usage('fill <ref> <text> [<ref> <text> ...], each text as one argument')
      const fields = args.flatMap((ref, i) => (i % 2 === 0 ? [{ ref, text: args[i + 1] }] : []))
      return {
        label: `fill ${fields.map(({ ref, text }) => `${nameOf(ref)} with "${text}"`).join(', ')}`,
        async run() {
          const targets = []
          for (const { ref } of fields) targets.push(await find(ref))
          for (const [i, target] of targets.entries()) await target.fill(fields[i].text)
        },
      }
    }
    case 'select': {
      const [ref, option] = args
      if (args.length !== 2) usage('select <ref> <label>, the label as one argument')
      return { label: `select "${option}" in ${nameOf(ref)}`, run: async () => (await find(ref)).selectOption({ label: option }) }
    }
    case 'press': {
      const [key] = args
      if (args.length !== 1) usage('press <key>, such as Tab, Enter or Shift+Tab')
      return { label, run: () => page.keyboard.press(key) }
    }
    case 'back':
      return { label, run: () => page.goBack() }
    case 'reload':
      return { label, run: () => page.reload() }
    case 'viewport': {
      const [size] = args
      if (size !== 'phone' && size !== 'desktop') return usage('viewport phone|desktop')
      return { label, run: () => watched.viewport(size) }
    }
    default:
      return null
  }
}

function describeState(state: PageState, newTabs: string[], newProblems: string[]): string[] {
  return [
    `url     ${state.path}`,
    `title   ${state.title}`,
    `h1      ${state.h1 || '(none)'}`,
    `focus   ${state.focused || '(nothing)'}`,
    ...state.says.map((said) => `says    ${said}`),
    ...(state.dialog ? [`dialog  ${state.dialog}`] : []),
    ...newTabs.map((url) => `new tab ${url} (closed; only this page is watched)`),
    ...(state.sideways > 0 ? [`sideways scroll of ${state.sideways}px`] : []),
    ...newProblems.map((problem) => `PROBLEM ${withoutStack(problem)}`),
  ]
}

// What was explored: the site is built from the working tree, not the commit.
function commitNow(): string {
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  return `\`${git('rev-parse', '--short', 'HEAD')}\`${git('status', '--porcelain') ? ' with uncommitted changes' : ''}`
}

const bullets = (lines: string[]) => (lines.length === 0 ? ['  none'] : lines.map((line) => `  - ${line}`))

function handOff(feature: Feature, watched: WatchedPage, checks: CheckResult[], out: string): string {
  const passed = checks.filter((check) => check.ok)
  const failed = checks.filter((check) => !check.ok)
  const unvisited = watched.unvisited(feature.pages)
  return [
    `SCRIPT ${failed.length === 0 ? 'passed' : 'FAILED'}: ${passed.length} of ${checks.length} checks; the page is at ${watched.path()}`,
    ...failed.map((check) => `  FAILED ${check.id}: ${check.description}${check.detail ? ` (${check.detail})` : ''}`),
    ...(failed.length === 0 ? [] : [
      '  This is the finding: the script stopped here, and the page is still open as it left it.',
      `  Screenshot: ${join(out, 'failure.png')}`,
    ]),
    `ALREADY PROVEN: ${passed.map((check) => check.description).join('; ') || 'nothing'}`,
    'NOT TOUCHED YET:',
    ...bullets(watched.untouched().map(({ path, left }) => {
      const more = left.length > MAX_CONTROLS_PER_PAGE ? `, and ${left.length - MAX_CONTROLS_PER_PAGE} more` : ''
      return `${path}: ${left.slice(0, MAX_CONTROLS_PER_PAGE).join(', ')}${more}`
    })),
    ...(unvisited.length === 0 ? [] : ['PAGES NOT VISITED YET:', ...bullets(unvisited)]),
    'GOALS:', ...bullets(feature.goals),
    'VARY:', ...bullets(feature.vary),
    'RULES:', ...bullets(feature.rules.map((rule) => `${rule.id}: ${rule.text}`)),
    'KNOWN:', ...bullets(feature.known),
    'PROBLEMS RECORDED:', ...bullets(watched.recorder.problems.map(withoutStack)),
    `OUTPUT: ${out}`,
  ].join('\n')
}

export async function runSession(feature: Feature, stack: Stack, startedWith: (reply: Reply) => void): Promise<void> {
  // Not under node_modules: a socket path is limited to about a hundred characters.
  const socketDir = mkdtempSync(join(tmpdir(), 'sparks-explore-'))
  const socket = join(socketDir, 's')
  const out = join(EXPLORE_DIR, feature.id)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })

  let queue: Promise<unknown> = Promise.resolve()
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work)
    queue = result.catch(() => {})
    return result
  }

  let answer: (argv: string[]) => Promise<Reply & { over?: boolean }>
  const server = createServer({ allowHalfOpen: true }, (connection) => {
    let request = ''
    connection.setEncoding('utf8')
    connection.on('data', (chunk) => (request += chunk))
    connection.on('error', () => {})
    connection.on('end', () => {
      // Another `start` only connects, to learn that this session is alive.
      if (request === '') return connection.end()
      void inTurn(async () => {
        clearTimeout(idle)
        const { over, ...reply } = await answer(JSON.parse(request) as string[])
        connection.end(JSON.stringify(reply), () => {
          if (over) process.exit(0)
        })
        idle = setTimeout(stop, IDLE_MS)
      })
    })
  })
  const stop = () => process.exit(0)
  let idle = setTimeout(stop, IDLE_MS)
  await new Promise<void>((resolve) => server.listen(socket, resolve))
  const info: SessionInfo = { feature: feature.id, socket }
  writeFileSync(SESSION_FILE, JSON.stringify(info), { flag: 'wx' })
  process.on('exit', () => {
    rmSync(SESSION_FILE, { force: true })
    rmSync(socketDir, { recursive: true, force: true })
  })

  await inTurn(async () => {
    const browser = await launch()
    const watched = await openWatchedPage(browser, stack, join(out, 'recording.webm'))
    const checks = await runScript(feature, watched, stack, out)
    await watched.recording.actor('agent', 'Exploring', 'An agent tries what the script does not.')
    answer = commands(feature, stack, watched, checks, out, () => browser.close())
    startedWith({ text: handOff(feature, watched, checks, out), exitCode: checks.every((check) => check.ok) ? 0 : 1 })
  })
}

function commands(
  feature: Feature, stack: Stack, watched: WatchedPage, checks: CheckResult[], out: string, close: () => Promise<void>,
) {
  const { recorder, recording, newTabs } = watched
  let actions = 0
  // A problem can arrive between two actions; the next one to print reports it.
  let reported = recorder.problems.length

  async function act(action: Action): Promise<Reply> {
    newTabs.length = 0
    let state: PageState
    try {
      state = await watched.act(`action ${actions + 1} (${action.label})`, action.run, QUIET_MS)
    } catch (err) {
      if (err instanceof Refusal) throw err
      actions++
      return { text: `action ${actions} of ${ACTION_BUDGET} failed: ${action.label}: ${explain(err)}`, exitCode: 1 }
    }
    actions++
    const newProblems = recorder.problems.slice(reported)
    reported += newProblems.length
    for (const problem of newProblems) await recording.note(false, withoutStack(problem))
    const over = actions > ACTION_BUDGET ? ' (over budget: finish, unless you are pinning down a finding)' : ''
    return {
      text: [
        `action ${actions} of ${ACTION_BUDGET}${over}: ${action.label}`,
        ...describeState(state, newTabs, newProblems).map((line) => `  ${line}`),
      ].join('\n'),
      exitCode: 0,
    }
  }

  async function finish(json: string): Promise<Reply & { over: boolean }> {
    const evidence: Evidence = {
      feature, checks, actions, problems: recorder.problems, unvisited: watched.unvisited(feature.pages),
    }
    const answers = parseAnswers(json, evidence)
    const verdict = judge(evidence, answers)
    const file = join(out, 'report.md')
    writeFileSync(file, report(evidence, answers, commitNow()))
    for (const { title } of answers.findings) await recording.card('Finding', title)
    await recording.end(`${feature.id}: ${verdict}`, summary(evidence, answers))
    await close()
    return { text: [`VERDICT: ${verdict}`, `REPORT: ${file}`, ...video()].join('\n'), exitCode: verdict === 'works' ? 0 : 1, over: true }
  }

  // The verdict stands without its video, so a failure here only says why.
  function video(): string[] {
    try {
      const { mp4, gif, timeline } = packageVideo(recording, out)
      writeFileSync(join(out, 'timeline.md'), timeline)
      return [`VIDEO: ${mp4}`, `PREVIEW: ${gif}`]
    } catch (err) {
      return [`NO VIDEO: ${firstLine(err)}. The recording as it was: ${recording.file}`]
    }
  }

  return async function answer(argv: string[]): Promise<Reply & { over?: boolean }> {
    const [command, arg] = argv
    try {
      const action = parseAction(argv, watched, stack.site)
      if (action) return await act(action)
      switch (command) {
        case 'snapshot':
          return { text: await watched.snapshot(), exitCode: 0 }
        case 'shot': {
          if (!/^[\w-]+$/.test(arg ?? '')) throw new Refusal('usage: shot <name>, of letters, digits, - and _')
          const file = join(out, `${arg}.png`)
          await watched.shot(file)
          return { text: file, exitCode: 0 }
        }
        case 'problems': {
          const failed = [...recorder.thirdParty].map(([host, count]) => `${host} (${count})`)
          return {
            text: [
              'PROBLEMS:', ...bullets(recorder.problems.map(withoutStack)),
              'NOTES, for you to judge:', ...bullets([...recorder.notes, ...recorder.warnings].map(withoutStack)),
              ...(failed.length === 0 ? [] : [`Third-party requests that failed, not held against the site: ${failed.join(', ')}`]),
            ].join('\n'),
            exitCode: 0,
          }
        }
        case 'finish':
          return await finish(arg)
        case 'stop':
          await close()
          return { text: `stopped the ${feature.id} session; nothing was reported`, exitCode: 0, over: true }
        default:
          throw new Refusal(`unknown command "${command}"; run scripts/explore.ts with no arguments for the list`)
      }
    } catch (err) {
      if (err instanceof AnswersError) return { text: `${err.message}\nThe session is still open; fix the file and finish again.`, exitCode: 1 }
      return { text: firstLine(err), exitCode: 1 }
    }
  }
}
