<script setup lang="ts">
import { BADGE_CLASS, BADGE_SCHEDULED_CLASS } from '@andrewcgraves/a-theme/recipes'

defineProps<{ tone: 'neutral' | 'caution' | 'error' }>()

const TONE_CLASS = {
  neutral: BADGE_CLASS,
  caution: BADGE_SCHEDULED_CLASS,
  error: BADGE_CLASS.replace('border-border text-ink', 'border-error/30 bg-error/8 text-error'),
}
</script>

<template>
  <span :class="[TONE_CLASS[tone], 'shrink-0']"><slot /></span>
</template>
