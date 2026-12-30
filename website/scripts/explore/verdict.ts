// What `finish` decides: the answers an agent hands in, the verdict they and
// the recorded evidence add up to, and the report of both.

import type { Feature } from '../features/feature.ts'

export interface CheckResult {
  id: string
  description: string
  ok: boolean
  detail: string
}

export interface Evidence {
  feature: Feature
  checks: CheckResult[]
  problems: string[]
  unvisited: string[]
  actions: number
}

const RESULTS = ['pass', 'fail', 'not run'] as const
type RuleResult = (typeof RESULTS)[number]

export interface Answers {
  varied: string
  rules: Map<string, { result: RuleResult; did: string }>
  findings: { title: string; detail: string }[]
  expected: string[]
}

export type Verdict = 'works' | 'problem found' | 'incomplete'

export class AnswersError extends Error {}

function refuse(field: string, problem: string): never {
  throw new AnswersError(`${field} ${problem}`)
}

function object(value: unknown, field: string, allowed?: string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) refuse(field, 'must be an object')
  const unknown = allowed && Object.keys(value).find((key) => !allowed.includes(key))
  if (unknown !== undefined) refuse(field, `has an unknown field "${unknown}"; it takes ${allowed?.join(', ')}`)
  return value as Record<string, unknown>
}

function list(value: unknown, field: string): unknown[] {
  if (value === undefined) return []
  return Array.isArray(value) ? value : refuse(field, 'must be a list')
}

function text(value: unknown, field: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : refuse(field, 'must be a non-empty string')
}

export function parseAnswers(json: string, { feature, problems }: Pick<Evidence, 'feature' | 'problems'>): Answers {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch (err) {
    refuse('the answers file', `is not JSON: ${(err as Error).message}`)
  }
  const answers = object(raw, 'the answers file', ['varied', 'rules', 'findings', 'expected'])
  const ids = feature.rules.map((rule) => rule.id)
  const rules = Object.entries(object(answers.rules, 'rules')).map(([id, value]) => {
    if (!ids.includes(id)) refuse(`rules["${id}"]`, `is not a rule of ${feature.id}; its rules are ${ids.join(', ')}`)
    const answer = object(value, `rules["${id}"]`, ['result', 'did'])
    const result = RESULTS.find((known) => known === answer.result)
    if (!result) refuse(`rules["${id}"].result`, `must be one of ${RESULTS.map((known) => `"${known}"`).join(', ')}`)
    return [id, { result, did: text(answer.did, `rules["${id}"].did`) }] as const
  })
  return {
    varied: text(answers.varied, 'varied'),
    rules: new Map(rules),
    findings: list(answers.findings, 'findings').map((value, i) => {
      const finding = object(value, `findings[${i}]`, ['title', 'detail'])
      return { title: text(finding.title, `findings[${i}].title`), detail: text(finding.detail, `findings[${i}].detail`) }
    }),
    // One that excuses nothing is a mistyped excuse, or a problem that did not
    // happen; either way the report would claim something untrue.
    expected: list(answers.expected, 'expected').map((value, i) => {
      const part = text(value, `expected[${i}]`)
      return problems.some((problem) => problem.includes(part)) ? part : refuse(`expected[${i}]`, 'matches no recorded problem')
    }),
  }
}

// A console error brings its minified stack along.
export const withoutStack = (problem: string) => problem.split('\n')[0]

function splitProblems({ problems }: Evidence, { expected }: Answers) {
  const isExpected = (problem: string) => expected.some((part) => problem.includes(part))
  return { expected: problems.filter(isExpected), unexpected: problems.filter((problem) => !isExpected(problem)) }
}

export function judge(evidence: Evidence, answers: Answers): Verdict {
  const results = evidence.feature.rules.map((rule) => answers.rules.get(rule.id)?.result ?? 'not run')
  if (
    evidence.checks.some((check) => !check.ok) ||
    results.includes('fail') ||
    answers.findings.length > 0 ||
    splitProblems(evidence, answers).unexpected.length > 0
  ) return 'problem found'
  return evidence.actions === 0 || results.includes('not run') || evidence.unvisited.length > 0 ? 'incomplete' : 'works'
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

export function summary({ feature, checks, actions, ...evidence }: Evidence, answers: Answers): string {
  const held = feature.rules.filter((rule) => answers.rules.get(rule.id)?.result === 'pass')
  const { unexpected } = splitProblems({ feature, checks, actions, ...evidence }, answers)
  return [
    `${checks.filter((check) => check.ok).length} of ${checks.length} checks passed`,
    `${held.length} of ${feature.rules.length} rules held in ${plural(actions, 'action')}`,
    plural(answers.findings.length, 'finding'),
    plural(unexpected.length, 'problem') + ' recorded',
  ].join(' · ')
}

export function report(evidence: Evidence, answers: Answers, commit: string): string {
  const { feature, checks, unvisited, actions } = evidence
  const { expected, unexpected } = splitProblems(evidence, answers)
  const failed = checks.filter((check) => !check.ok)
  const cell = (value: string) => value.replaceAll('|', '\\|').replaceAll('\n', ' ')
  const section = (title: string, lines: string[]) =>
    lines.length === 0 ? [] : ['', `**${title}**`, '', ...lines.map((line) => `- ${line.replaceAll('\n', ' ')}`)]
  return [
    `### ${feature.id}: ${judge(evidence, answers)}`,
    '',
    `Script: ${checks.length - failed.length} of ${checks.length} checks passed. Explored with ${actions} actions, varying ${answers.varied.replace(/\.$/, '')}. Recorded at ${commit}.`,
    '',
    '| Rule | Result | What was done |',
    '| --- | --- | --- |',
    ...feature.rules.map((rule) => {
      const answer = answers.rules.get(rule.id)
      return `| ${cell(rule.text)} | ${answer?.result ?? 'not run'} | ${cell(answer?.did ?? '')} |`
    }),
    ...section('Failed checks', failed.map((check) => `${check.description}${check.detail ? ` (${check.detail})` : ''}`)),
    ...section('Findings', answers.findings.map((finding) => `${finding.title}: ${finding.detail}`)),
    ...section('Problems recorded', unexpected.map(withoutStack)),
    ...section('Problems caused on purpose', expected.map(withoutStack)),
    ...section('Pages not visited', unvisited),
    '',
  ].join('\n')
}
