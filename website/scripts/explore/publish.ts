// Shows finished explorations on the branch's pull request. The recordings go
// to a branch of their own, which shares no history with the code and is
// deleted when the pull request closes (.github/workflows/evidence-cleanup.yml);
// one comment, replaced on every run, shows them with their reports.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MARKER = '<!-- verify-website evidence -->'
export const EVIDENCE_FILES = ['video.mp4', 'preview.gif', 'timeline.md', 'report.md']

// Vercel would otherwise build the evidence branch as a preview of the site.
const NO_PREVIEW = '{ "git": { "deploymentEnabled": false } }\n'

function run(command: string, args: string[], options: { input?: string; env?: NodeJS.ProcessEnv } = {}): string {
  return execFileSync(command, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], ...options }).trim()
}

function commitEvidence(dir: string, features: string[], message: string): string {
  const scratch = mkdtempSync(join(tmpdir(), 'sparks-evidence-'))
  const env = { ...process.env, GIT_INDEX_FILE: join(scratch, 'index') }
  const add = (path: string, blob: string) => run('git', ['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], { env })
  try {
    for (const feature of features) {
      for (const file of EVIDENCE_FILES) add(`${feature}/${file}`, run('git', ['hash-object', '-w', join(dir, feature, file)]))
    }
    const top = run('git', ['rev-parse', '--show-prefix']).split('/')[0]
    add(`${top}/vercel.json`, run('git', ['hash-object', '-w', '--stdin'], { input: NO_PREVIEW }))
    return run('git', ['commit-tree', run('git', ['write-tree'], { env }), '-m', message])
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

// `files` is where the evidence is served from, ending at the commit.
export function section(feature: string, report: string, timeline: string, files: { raw: string; blob: string }): string {
  const [heading, ...rest] = report.trim().split('\n')
  return [
    heading,
    '',
    `[![${feature}](${files.raw}/${feature}/preview.gif)](${files.blob}/${feature}/video.mp4)`,
    '',
    `[Full video](${files.blob}/${feature}/video.mp4)`,
    ...rest,
    '',
    '<details><summary>What happens when in the video</summary>',
    '',
    timeline.trim(),
    '',
    '</details>',
  ].join('\n')
}

export function publish(dir: string, features: string[], dryRun: boolean): string {
  for (const feature of features) {
    const missing = EVIDENCE_FILES.filter((file) => !existsSync(join(dir, feature, file)))
    if (missing.length > 0) throw new Error(`${feature} has no ${missing.join(', ')}; \`finish\` an exploration of it first`)
  }
  const pull = JSON.parse(run('gh', ['pr', 'view', '--json', 'number,url'])) as { number: number; url: string }
  const repo = pull.url.replace(/\/pull\/\d+$/, '')
  const branch = `claude/pr-assets/${pull.number}`
  const commit = dryRun ? 'COMMIT' : commitEvidence(dir, features, `Evidence for #${pull.number}`)
  const files = { raw: `${repo}/raw/${commit}`, blob: `${repo}/blob/${commit}` }
  const read = (feature: string, file: string) => readFileSync(join(dir, feature, file), 'utf8')
  const body = [
    MARKER,
    '## Explored in the browser',
    '',
    `Blue is the script, purple the agent. The recordings are deleted with \`${branch}\` when this pull request closes.`,
    ...features.flatMap((feature) => ['', section(feature, read(feature, 'report.md'), read(feature, 'timeline.md'), files)]),
    '',
  ].join('\n')
  if (dryRun) return body

  run('git', ['push', '--quiet', 'origin', `+${commit}:refs/heads/${branch}`])
  const comments = `repos/{owner}/{repo}/issues/${pull.number}/comments`
  const me = run('gh', ['api', 'user', '--jq', '.login'])
  const [existing] = run('gh', [
    'api', '--paginate', comments, '--jq', `.[] | select(.user.login == "${me}" and (.body | startswith("${MARKER}"))) | .id`,
  ]).split('\n')
  const target = existing ? ['--method', 'PATCH', `repos/{owner}/{repo}/issues/comments/${existing}`] : ['--method', 'POST', comments]
  return run('gh', ['api', ...target, '--input', '-', '--jq', '.html_url'], { input: JSON.stringify({ body }) })
}
