<script setup lang="ts" generic="T extends string | number">
import { SEGMENT_CLASS, SEGMENTED_CLASS } from '@andrewcgraves/a-theme/recipes'

// SEGMENT_CLASS marks the chosen one by aria-pressed; here a radio does.
const CHOSEN_CLASS = 'has-checked:border-border has-checked:bg-white has-checked:text-ink'

withDefaults(
  defineProps<{
    modelValue: T
    options: readonly T[]
    label: string
    formatOption?: (value: T) => string
    name?: string
    testid?: string
  }>(),
  {
    formatOption: (value: T) => String(value),
    name: 'segmented-control',
    testid: 'segmented-control',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: T]
}>()
</script>

<template>
  <div
    :class="[SEGMENTED_CLASS, 'flex-wrap']"
    role="radiogroup"
    :aria-label="label"
    :data-testid="testid"
  >
    <label
      v-for="option in options"
      :key="option"
      class="has-focus-visible:outline-(length:--focus-ring-width) has-focus-visible:outline-offset-(--focus-ring-offset) has-focus-visible:outline-coral pointer-coarse:h-10"
      :class="[SEGMENT_CLASS, CHOSEN_CLASS]"
    >
      <input
        type="radio"
        :name="name"
        class="sr-only"
        :value="option"
        :checked="option === modelValue"
        :data-testid="`${testid}-option-${option}`"
        @change="emit('update:modelValue', option)"
      >
      {{ formatOption(option) }}
    </label>
  </div>
</template>
