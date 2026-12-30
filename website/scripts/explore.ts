// Explores a feature of the built site: its script proves everything with a
// known answer and leaves the browser open, an agent spends about a dozen
// actions on the rest in that same watched browser, and `finish` gives one
// verdict for both. Run it with no arguments for the features and commands.
//
// It drives the stack `scripts/verify.sh up` started (`make verify-up`).

import { spawn } from 'node:child_process'
import { mkdirSync, openSync, readFileSync, rmSync } from 'node:fs'
import { connect } from 'node:net'
import { dirname } from 'node:path'
import type { Feature } from './features/feature.ts'
import { features } from './features/index.ts'
import { publish } from './explore/publish.ts'
import { EXPLORE_DIR, LOG_FILE, runSession, SESSION_FILE, STACK_FILE, type Reply, type SessionInfo } from './explore/session.ts'
import type { Stack } from './explore/watchedPage.ts'
import { firstLine } from './verifyBrowser.ts'

const USAGE = `usage: node scripts/explore.ts <command>

  start <feature>          run the feature's script, keep the browser open, print what is left to explore

  Actions, about 12 in all. Each prints the page's state and any new problem:
  goto <path>              click <ref> [--at x,y]     select <ref> <label>  press <key>
  back                     reload                     viewport phone|desktop
  fill <ref> <text> [<ref> <text> ...]                the focus stays in the last field; press Tab to leave it

  Reads, not counted:
  snapshot                 the page as a tree, with the refs the actions take
  shot <name>              save a screenshot
  problems                 every problem so far, and what the recorder leaves for you to judge

  finish <answers.json>    check the answers, write report.md, print the verdict, close the browser, cut the video
                           { "varied": "...", "rules": { "<rule id>": { "result": "pass|fail|not run", "did": "..." } },
                             "findings": [{ "title": "...", "detail": "..." }], "expected": ["part of a problem you caused"] }
  stop                     close the browser and report nothing

  publish <feature>... [--dry-run]
                           show finished explorations, with their videos, in one comment on this branch's
                           pull request; it replaces the last one, so name every feature it should show`

function die(message: string): never {
  console.error(`explore: ${message}`)
  process.exit(1)
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return null
  }
}

// Resolves to null when nothing listens: the session died without cleaning up.
function send(socket: string, request: string): Promise<string | null> {
  return new Promise((resolve) => {
    let reply = ''
    const connection = connect(socket, () => connection.end(request))
    connection.setEncoding('utf8')
    connection.on('data', (chunk) => (reply += chunk))
    connection.on('end', () => resolve(reply))
    connection.on('error', () => resolve(null))
  })
}

function print({ text, exitCode }: Reply): never {
  console.log(text)
  process.exit(exitCode)
}

function featureNamed(id: string | undefined): Feature {
  return features.find((feature) => feature.id === id)
    ?? die(`no feature "${id ?? ''}"; there are ${features.map((feature) => feature.id).join(', ')}`)
}

async function readStack(): Promise<Stack> {
  const stack = readJson<Stack>(STACK_FILE) ?? die('no site is up; run `make -C website verify-up`')
  for (const url of [stack.site, `${stack.api}/healthz`]) {
    await fetch(url).catch(() => die(`${url} does not answer; run \`make -C website verify-down verify-up\``))
  }
  return stack
}

async function start(feature: Feature) {
  const running = readJson<SessionInfo>(SESSION_FILE)
  if (running && (await send(running.socket, '')) !== null) {
    die(`a ${running.feature} session is already open; \`finish\` or \`stop\` it first`)
  }
  if (running) rmSync(dirname(running.socket), { recursive: true, force: true })
  rmSync(SESSION_FILE, { force: true })
  await readStack()
  mkdirSync(EXPLORE_DIR, { recursive: true })
  const log = openSync(LOG_FILE, 'w')
  const session = spawn(process.execPath, [import.meta.filename, 'session', feature.id], {
    detached: true,
    stdio: ['ignore', log, log, 'ipc'],
  })
  session.on('message', (reply) => print(reply as Reply))
  session.on('exit', () => die(`the session did not start:\n${readFileSync(LOG_FILE, 'utf8')}`))
}

async function forward(argv: string[]) {
  const session = readJson<SessionInfo>(SESSION_FILE) ?? die('no session is open; `start <feature>` first')
  const reply = await send(session.socket, JSON.stringify(argv))
  if (!reply) die(`the ${session.feature} session is gone; \`start\` again. Its log is ${LOG_FILE}`)
  print(JSON.parse(reply) as Reply)
}

const [command, arg] = process.argv.slice(2)
switch (command) {
  case undefined:
    console.log(['Features:', ...features.map(({ id, surface }) => `  ${id.padEnd(16)} ${surface}`), '', USAGE].join('\n'))
    break
  case 'start':
    await start(featureNamed(arg))
    break
  case 'session':
    await runSession(featureNamed(arg), await readStack(), (reply) => {
      if (process.connected) process.send?.(reply)
    })
    break
  case 'finish': {
    if (!arg) die('usage: finish <answers.json>')
    let answers: string
    try {
      answers = readFileSync(arg, 'utf8')
    } catch (err) {
      die(firstLine(err))
    }
    await forward(['finish', answers])
    break
  }
  case 'publish': {
    const ids = process.argv.slice(3).filter((id) => id !== '--dry-run')
    if (ids.length === 0) die('usage: publish <feature>... [--dry-run]')
    try {
      console.log(publish(EXPLORE_DIR, ids.map((id) => featureNamed(id).id), process.argv.includes('--dry-run')))
    } catch (err) {
      die(firstLine(err))
    }
    break
  }
  default:
    await forward(process.argv.slice(2))
}
