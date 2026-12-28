<script setup lang="ts">
import StatusDot from './StatusDot.vue'

defineProps<{
  help: string
  warning?: string
  testid: string
}>()
</script>

<template>
  <p
    class="t-small text-ink-muted"
    :data-testid="`${testid}-help`"
  >
    {{ help }}
  </p>
  <p
    v-if="warning"
    class="t-small flex items-center gap-2 text-ink"
    role="status"
    :data-testid="`${testid}-warning`"
  >
    <StatusDot tone="caution" />
    {{ warning }}
  </p>
</template>
