<script setup lang="ts">
defineProps<{
  tone: 'caution' | 'error'
  size: 'banner' | 'inline'
}>()

const TONE_CLASS = {
  caution: 'border-coral bg-coral/8 text-ink',
  error: 'border-error/30 bg-error/8 text-error',
}

const SIZE_CLASS = {
  banner: 'rounded-(--radius-card) px-4 py-3',
  inline: 'rounded-(--radius-field) px-3 py-2',
}
</script>

<template>
  <p
    :class="['t-small border', TONE_CLASS[tone], SIZE_CLASS[size]]"
    :role="tone === 'error' ? 'alert' : 'status'"
  >
    <slot />
  </p>
</template>
