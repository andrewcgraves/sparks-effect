import {
  DESTRUCTIVE_BUTTON_CLASS as DESTRUCTIVE,
  PRESSED_CHOICE_CLASS,
  PRIMARY_BUTTON_CLASS as PRIMARY,
  SECONDARY_BUTTON_CLASS as SECONDARY,
} from '@andrewcgraves/a-theme/recipes'

export { PRESSED_CHOICE_CLASS }

// PRESSED_CHOICE_CLASS for a control that says it is chosen some other way than
// aria-pressed: a radio's label, or a button marked aria-expanded.
export const SELECTED_CHOICE_CLASS = 'border-coral bg-coral/8 text-ink'

// The recipes are 32px tall, which is small under a thumb.
export const TOUCH_HEIGHT_CLASS = 'pointer-coarse:h-11'

export const PRIMARY_BUTTON_CLASS = `${PRIMARY} ${TOUCH_HEIGHT_CLASS}`

export const DESTRUCTIVE_BUTTON_CLASS = `${DESTRUCTIVE} ${TOUCH_HEIGHT_CLASS}`

export const SECONDARY_BUTTON_CLASS = `${SECONDARY} ${TOUCH_HEIGHT_CLASS}`

export const TOGGLE_BUTTON_CLASS = `${SECONDARY_BUTTON_CLASS} ${PRESSED_CHOICE_CLASS}`

export const PLACEMENT_TOGGLE_CLASS =
  `${TOGGLE_BUTTON_CLASS} w-full border-dashed aria-pressed:border-solid`
