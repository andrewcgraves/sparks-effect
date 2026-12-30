import { ApiError, STOP_PLACEMENT_ERROR_CODE, stopPlacementFault } from './authoring/client'
import type { RouteDependents, StopPlacementFault } from './authoring/types'
import { JobFailedError } from './polling'

export type AuthoringNoun = 'service' | 'scenario' | 'route'

// The product word an author reads for each noun (CONTEXT.md, "Product
// vocabulary"): the code keeps the domain's names, the copy does not.
export const AUTHORING_NOUN_WORDS: Record<AuthoringNoun, string> = {
  service: 'line',
  scenario: 'network',
  route: 'route',
}

export const GENERIC_AUTHORING_FAULT = 'Something went wrong. Please try again.'
export const SESSION_EXPIRED_FAULT = 'Your session expired. Sign in to continue.'
export const UNREACHABLE_FAULT = "Couldn't reach the server. Your draft is saved; try again."

const COMPILE_ADVICE: Record<AuthoringNoun, string> = {
  service: 'Check its stops and frequency windows, then try again.',
  scenario: 'Check its lines and interchanges, then try again.',
  route: 'Check its points, then try again.',
}

const VALIDATION_ERROR_CODE = 'validation'
const STALE_GRAPH_CODE = 'stale_graph'
export const ROUTE_IN_USE_CODE = 'route_in_use'

export interface ValidationFault {
  field: string
  index?: number
  rule: string
}

const ENTRY_NOUNS: Record<string, string> = {
  frequency_windows: 'Frequency window',
  stops: 'Stop',
  segments: 'Segment',
  coordinates: 'Point',
  service_ids: 'Line',
  interchange_pairs: 'Interchange',
}

const WHOLE_FIELDS: Record<string, string> = {
  name: 'Name',
  route_slug: 'Route',
  subtext: 'Subtext',
  description: 'Description',
  slug: 'Slug',
  route_id: 'Route',
  mode: 'Mode',
  type: 'Geometry type',
  coordinates: 'The route',
  segments: 'Segments',
  stops: 'Stops',
  frequency_windows: 'Frequency windows',
  service_ids: 'Lines',
  interchange_pairs: 'Interchanges',
  vehicle: 'Vehicle',
  boarding_wait: 'Boarding wait',
  'boarding_wait.policy': 'Boarding wait',
  'boarding_wait.secs': 'Boarding wait seconds',
  'vehicle.max_speed_kmh': 'Top speed',
  'vehicle.acceleration_ms2': 'Acceleration',
  'vehicle.deceleration_ms2': 'Deceleration',
  'vehicle.dwell_s': 'Dwell time',
}

const MEMBER_WORDS: Record<string, string> = {
  headway_s: 'headway',
  start_time: 'start time',
  end_time: 'end time',
  name: 'name',
  lat: 'latitude',
  lng: 'longitude',
  seq: 'position',
  slug: 'identifier',
  chainage_m: 'distance along the route',
  offset_m: 'distance from the route',
  grade_pct: 'grade',
  curve_radius_m: 'curve radius',
  cant_mm: 'cant',
  a: 'first line',
  b: 'second line',
  'a.service_id': 'first line',
  'a.slug': 'first stop',
  'b.service_id': 'second line',
  'b.slug': 'second stop',
}

const RULE_PHRASES: Record<string, string> = {
  required: 'is required',
  max_length: 'is too long',
  positive: 'must be more than zero',
  non_negative: "can't be negative",
  range: 'is out of range',
  min_count: 'has too few entries',
  count: 'has the wrong number of entries',
  duplicate: 'appears more than once',
  unknown: "isn't one we recognise",
  format: "isn't in the right format",
  type: 'is the wrong kind',
  zero_length: 'has no length',
  same_service: 'joins a line to itself',
  not_member: "isn't part of this network",
  order:
    'must be after the start time. To run past midnight, add two windows: one that ends at 23:59 and one that starts at 00:00',
  overlap: 'overlaps another window',
}

const PLURAL_FIELDS = new Set([
  'segments',
  'stops',
  'frequency_windows',
  'service_ids',
  'interchange_pairs',
])

const WHOLE_SENTENCES: Record<string, string> = {
  'stops:min_count': 'A line needs at least two stops.',
  'coordinates:min_count': 'The route needs at least two points.',
}

const PLURAL_VERBS: Record<string, string> = {
  is: 'are',
  has: 'have',
  "isn't": "aren't",
  appears: 'appear',
  joins: 'join',
}

export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function plainWords(segment: string): string {
  // A field this build has no word for still reads better with its unit
  // suffix and underscores gone than as the raw path.
  return segment.replace(/_(s|m|mm|kmh|ms2|pct)$/, '').replace(/_/g, ' ')
}

// Every word comes from the maps above; `unnamed` is asked only for a segment
// none of them has, so the guard spec can tell a mapped field from one that
// only reads as words because plainWords tidied it.
function describeField(
  { field, index }: Pick<ValidationFault, 'field' | 'index'>,
  unnamed: (segment: string) => string,
): string {
  const [head, ...rest] = field.split('.')
  const member = rest.join('.')
  const memberWord = () => (member ? (MEMBER_WORDS[member] ?? unnamed(member)) : '')

  // The API counts entries from zero; the forms number them from one.
  if (index !== undefined) {
    const entry = `${ENTRY_NOUNS[head] ?? capitalise(unnamed(head))} ${index + 1}`
    const word = memberWord()
    return word ? `${entry}: ${word}` : entry
  }
  return WHOLE_FIELDS[field] ?? capitalise(memberWord() || unnamed(head))
}

function fieldLabel(fault: ValidationFault): string {
  return describeField(fault, plainWords)
}

export function unnamedFieldSegments(fault: Pick<ValidationFault, 'field' | 'index'>): string[] {
  const unnamed: string[] = []
  describeField(fault, (segment) => {
    unnamed.push(segment)
    return segment
  })
  return unnamed
}

function faultSentence(fault: ValidationFault): string {
  const whole = fault.index === undefined ? WHOLE_SENTENCES[`${fault.field}:${fault.rule}`] : undefined
  if (whole) return whole

  let phrase = RULE_PHRASES[fault.rule] ?? "isn't valid"
  // "Segments has too few entries" reads as a slip; a whole list takes a
  // plural verb, while one numbered entry of it does not.
  if (fault.index === undefined && PLURAL_FIELDS.has(fault.field)) {
    const [verb, ...rest] = phrase.split(' ')
    phrase = [PLURAL_VERBS[verb] ?? verb, ...rest].join(' ')
  }
  return `${fieldLabel(fault)} ${phrase}.`
}

function isValidationFault(value: unknown): value is ValidationFault {
  const fault = value as Partial<ValidationFault> | null
  return (
    typeof fault?.field === 'string' &&
    typeof fault.rule === 'string' &&
    (fault.index === undefined || typeof fault.index === 'number')
  )
}

// Also what the route builder reads its own, pre-submit faults through: it
// checks the same rules the API does, so the same words describe both.
export function validationFaultsSentence(faults: ValidationFault[]): string | null {
  // One sentence per field: two windows with the same bad headway are one
  // problem to fix, and the summary line is not the place to list every row.
  const seen = new Set<string>()
  const sentences: string[] = []
  for (const fault of faults) {
    if (seen.has(fault.field)) continue
    seen.add(fault.field)
    sentences.push(faultSentence(fault))
  }
  return sentences.length ? sentences.join(' ') : null
}

export function validationFaults(err: unknown): ValidationFault[] {
  if (!(err instanceof ApiError) || err.status !== 422 || err.code !== VALIDATION_ERROR_CODE) return []
  const faults = (err.detail as { faults?: unknown } | null)?.faults
  return Array.isArray(faults) ? faults.filter(isValidationFault) : []
}

function plural(count: number, word: string): string {
  return `${count} ${count === 1 ? word : `${word}s`}`
}

// Lines are what an author can move; segments are physics rows nobody edits
// here, so they are named only when they are all that holds the route.
function routeInUseSentence(detail: unknown): string {
  const counts = (typeof detail === 'object' && detail !== null ? detail : {}) as Partial<RouteDependents>
  const lines = (counts.services ?? 0) + (counts.user_services ?? 0)
  const segments = counts.segments ?? 0
  if (lines > 0) return `Used by ${plural(lines, 'line')}. Move ${lines === 1 ? 'it' : 'them'} to another route first.`
  if (segments > 0) return `Used by ${plural(segments, 'segment')}. Remove ${segments === 1 ? 'it' : 'them'} first.`
  return 'This route is still in use. Move its lines to another route first.'
}

function stopPlacementSentence(fault: StopPlacementFault | null): string {
  // The rows already carry the per-stop detail; this is the line above them.
  const [first, second] = fault?.stops ?? []
  if (fault?.fault === 'off_route' && first) {
    return `Stop "${first.name}" is too far from the route. Move it onto the route and save again.`
  }
  if (fault?.fault === 'chainage_order' && first && second) {
    return `Stops "${first.name}" and "${second.name}" are out of order along the route. Reorder them and save again.`
  }
  return "Some stops don't sit on the route. Check the flagged stops and save again."
}

export function secondsPhrase(seconds: number): string {
  return seconds === 1 ? '1 second' : `${seconds} seconds`
}

export function retryAfterSentence(seconds: number | undefined): string {
  if (seconds === undefined) return "You're going a little fast. Wait a moment, then try again."
  return `You're going a little fast. Try again in ${secondsPhrase(seconds)}.`
}

function apiFault(err: ApiError, noun: AuthoringNoun): string {
  const word = AUTHORING_NOUN_WORDS[noun]
  if (err.status === 401) return SESSION_EXPIRED_FAULT
  if (err.status === 403 || err.status === 404) return `This ${word} no longer exists or isn't yours.`
  if (err.status === 409 && err.code === STALE_GRAPH_CODE) {
    return `This ${word} changed since it was last compiled. Compile it again, then retry.`
  }
  if (err.status === 409 && err.code === ROUTE_IN_USE_CODE) return routeInUseSentence(err.detail)
  if (err.status === 422 && err.code === STOP_PLACEMENT_ERROR_CODE) {
    return stopPlacementSentence(stopPlacementFault(err))
  }
  if (err.status === 422) {
    return (
      validationFaultsSentence(validationFaults(err)) ??
      `Some of this ${word}'s details weren't accepted. Check them and try again.`
    )
  }
  if (err.status === 429) return retryAfterSentence(err.retryAfterS)
  if (err.status >= 500) return UNREACHABLE_FAULT
  return GENERIC_AUTHORING_FAULT
}

function report(err: unknown): void {
  // Until the error-tracking ticket (M1) lands a real sink, the raw message
  // goes to the console: it is for whoever debugs this, never for the page.
  console.error('[authoring]', err)
}

export function authoringFault(err: unknown, noun: AuthoringNoun = 'service'): string {
  report(err)
  if (err instanceof ApiError) return apiFault(err, noun)
  if (err instanceof JobFailedError) return `This ${AUTHORING_NOUN_WORDS[noun]} couldn't be compiled. ${COMPILE_ADVICE[noun]}`
  // fetch rejects with a TypeError when the request never got an answer.
  if (err instanceof TypeError) return UNREACHABLE_FAULT
  return GENERIC_AUTHORING_FAULT
}
