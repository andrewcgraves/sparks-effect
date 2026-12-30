import { FIELD_INPUT_CLASS as INPUT, FIELD_LABEL_CLASS } from '@andrewcgraves/a-theme/recipes'
import { TOUCH_HEIGHT_CLASS } from './buttonStyles'

export { CHECKBOX_CLASS } from '@andrewcgraves/a-theme/recipes'
export { FIELD_LABEL_CLASS }

// iOS zooms the page to any field under 16px as it takes focus.
const FIELD_STATE_CLASS = 'aria-invalid:border-error pointer-coarse:text-base'

export const FIELD_INPUT_CLASS = `${INPUT} ${TOUCH_HEIGHT_CLASS} ${FIELD_STATE_CLASS}`

// A textarea is as tall as its rows, not one control.
export const FIELD_TEXTAREA_CLASS = `${INPUT.replace(' h-8 ', ' ')} ${FIELD_STATE_CLASS} py-1.5`
