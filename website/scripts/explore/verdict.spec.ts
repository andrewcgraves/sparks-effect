// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Feature } from '../features/feature.ts'
import { judge, parseAnswers, report, summary, type Evidence } from './verdict.ts'

const feature: Feature = {
  id: 'travel-zone',
  surface: '',
  pages: [],
  goals: [],
  vary: [],
  rules: [{ id: 'one-answer', text: 'One example is pressed.' }, { id: 'url', text: 'The URL is honest.' }],
  known: [],
  script: async () => {},
}

const clean: Evidence = {
  feature,
  checks: [{ id: 'examples', description: 'five examples', ok: true, detail: '' }],
  problems: [],
  unvisited: [],
  actions: 9,
}

const held = { result: 'pass', did: 'chose two' }
const complete = { varied: 'keyboard only', rules: { 'one-answer': held, url: held } }

function verdict(answers: object, evidence: Partial<Evidence> = {}) {
  const all = { ...clean, ...evidence }
  return judge(all, parseAnswers(JSON.stringify(answers), all))
}

describe('judge', () => {
  it('works when the script passed, every rule held and every page was visited', () => {
    expect(verdict(complete)).toBe('works')
  })

  it('is incomplete with nothing explored, a rule unanswered or not run, or a page nobody visited', () => {
    expect(verdict(complete, { actions: 0 })).toBe('incomplete')
    expect(verdict({ ...complete, rules: { url: held } })).toBe('incomplete')
    expect(verdict({ ...complete, rules: { ...complete.rules, url: { result: 'not run', did: 'no time' } } })).toBe('incomplete')
    expect(verdict(complete, { unvisited: ['/embed'] })).toBe('incomplete')
  })

  it('finds a problem in a failed check, a failed rule, a finding or a recorded problem, however incomplete', () => {
    const failed = [{ id: 'examples', description: 'five examples', ok: false, detail: 'got 4' }]
    expect(verdict({ varied: 'nothing', rules: {} }, { checks: failed })).toBe('problem found')
    expect(verdict({ ...complete, rules: { url: { result: 'fail', did: 'reloaded' } } })).toBe('problem found')
    expect(verdict({ ...complete, findings: [{ title: 'Lost focus', detail: 'after Enter' }] })).toBe('problem found')
    expect(verdict(complete, { problems: ['on /: console error: boom'] })).toBe('problem found')
  })

  it('does not count a problem caused on purpose, and still counts the one beside it', () => {
    const expected = { ...complete, expected: ['answered 503'] }
    expect(verdict(expected, { problems: ['POST /api/isochrone answered 503'] })).toBe('works')
    expect(verdict(expected, { problems: ['POST /api/isochrone answered 503', 'uncaught exception'] })).toBe('problem found')
  })
})

describe('parseAnswers', () => {
  it.each([
    ['{', /^the answers file is not JSON/],
    ['[]', /^the answers file must be an object/],
    [{ ...complete, finding: [] }, /^the answers file has an unknown field "finding"/],
    [{ rules: {} }, /^varied must be a non-empty string/],
    [{ varied: 'x' }, /^rules must be an object/],
    [{ ...complete, rules: { nope: held } }, /^rules\["nope"\] is not a rule of travel-zone; its rules are one-answer, url/],
    [{ ...complete, rules: { url: { result: 'ok', did: 'x' } } }, /^rules\["url"\]\.result must be one of "pass", "fail", "not run"/],
    [{ ...complete, rules: { url: { result: 'pass' } } }, /^rules\["url"\]\.did must be/],
    [{ ...complete, findings: [{ title: 'x' }] }, /^findings\[0\]\.detail must be/],
    [{ ...complete, expected: [''] }, /^expected\[0\] must be/],
    [{ ...complete, expected: ['503'] }, /^expected\[0\] matches no recorded problem/],
  ])('names the field it refuses in %j', (answers, message) => {
    const json = typeof answers === 'string' ? answers : JSON.stringify(answers)
    expect(() => parseAnswers(json, clean)).toThrow(message)
  })
})

describe('report', () => {
  it('lists every rule, answered or not, and keeps a pipe from breaking the table', () => {
    const answers = parseAnswers(JSON.stringify({ varied: 'keyboard', rules: { url: { result: 'pass', did: 'read a|b' } } }), clean)
    const text = report(clean, answers, '`abc1234`')
    expect(text).toContain('### travel-zone: incomplete')
    expect(text).toContain('varying keyboard. Recorded at `abc1234`.')
    expect(text).toContain('| One example is pressed. | not run |  |')
    expect(text).toContain('| The URL is honest. | pass | read a\\|b |')
  })
})

describe('summary', () => {
  it('counts what held, and leaves out a problem caused on purpose', () => {
    const evidence = { ...clean, actions: 1, problems: ['answered 503', 'uncaught exception'] }
    const answers = parseAnswers(JSON.stringify({ ...complete, rules: { url: held }, expected: ['503'] }), evidence)
    expect(summary(evidence, answers)).toBe('1 of 1 checks passed · 1 of 2 rules held in 1 action · 0 findings · 1 problem recorded')
  })
})
