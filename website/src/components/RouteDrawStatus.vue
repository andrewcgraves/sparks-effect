<script setup lang="ts">
import { ACTION_LINK_CLASS } from './linkStyles'

// One thing at a time: what the last click is doing, what went wrong with it,
// or what to do next.
defineProps<{
  following: boolean
  loading: boolean
  railAvailable: boolean
  failureNote: string | null
  missNote: string | null
  hint: string
  snapNote: string
}>()

defineEmits<{ retry: []; undo: []; 'draw-by-hand': [] }>()
</script>

<template>
  <div
    class="flex items-center gap-2 text-ink"
    data-testid="draw-status"
  >
    <template v-if="following">
      <span
        class="size-3.5 shrink-0 animate-spin rounded-full border-2 border-border border-t-coral"
        aria-hidden="true"
      />
      <p
        role="status"
        data-testid="rail-following"
      >
        Following the railway…
      </p>
    </template>
    <p
      v-else-if="loading"
      class="text-ink-muted"
      role="status"
      data-testid="rail-loading"
    >
      Loading railways…
    </p>
    <p
      v-else-if="!railAvailable"
      role="status"
      data-testid="rail-unavailable"
    >
      Railway snapping isn't configured here — drawing freely.
    </p>
    <div
      v-else-if="failureNote"
      class="flex flex-wrap items-center gap-x-3 gap-y-1"
      role="status"
      aria-live="polite"
      data-testid="rail-failed"
    >
      <span>{{ failureNote }}</span>
      <button
        type="button"
        :class="ACTION_LINK_CLASS"
        data-testid="rail-retry"
        @click="$emit('retry')"
      >
        Try again
      </button>
      <button
        type="button"
        :class="ACTION_LINK_CLASS"
        data-testid="switch-advanced"
        @click="$emit('draw-by-hand')"
      >
        Draw it by hand
      </button>
    </div>
    <div
      v-else-if="missNote"
      class="flex flex-wrap items-center gap-x-3 gap-y-1"
      role="status"
      aria-live="polite"
      data-testid="no-railway"
    >
      <span>{{ missNote }}</span>
      <button
        type="button"
        :class="ACTION_LINK_CLASS"
        data-testid="undo-straight"
        @click="$emit('undo')"
      >
        Undo
      </button>
      <button
        type="button"
        :class="ACTION_LINK_CLASS"
        data-testid="switch-advanced"
        @click="$emit('draw-by-hand')"
      >
        Draw it by hand
      </button>
    </div>
    <p
      v-else
      data-testid="mode-hint"
    >
      {{ hint }}
    </p>
    <!-- The panel shows this too; here it is said as it happens. -->
    <span
      v-if="snapNote && !following"
      class="sr-only"
      role="status"
      aria-live="polite"
      data-testid="snap-note"
    >{{ snapNote }}</span>
  </div>
</template>
