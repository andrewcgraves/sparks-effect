import { describe, expectTypeOf, it } from 'vitest'
import { BOARDING_WAIT_POLICIES, TRAVEL_MODES, type BoardingWaitPolicy, type TravelMode } from './types'

// The pickers list these values in their own order, so the lists are written
// out by hand; these keep them in step with the spec when it gains a value.
describe('authoring value lists', () => {
  it('offers every travel mode the API takes', () => {
    expectTypeOf<(typeof TRAVEL_MODES)[number]>().toEqualTypeOf<TravelMode>()
  })

  it('offers every boarding-wait policy the API takes', () => {
    expectTypeOf<(typeof BOARDING_WAIT_POLICIES)[number]>().toEqualTypeOf<BoardingWaitPolicy>()
  })
})
