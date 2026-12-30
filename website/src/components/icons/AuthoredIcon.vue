<script setup lang="ts">
import type { AuthoredKind } from '../../copy/authoring'

// One drawing that grows: a path, the path with stops on it, two of them
// meeting at a stop.
defineProps<{ kind: AuthoredKind }>()
</script>

<template>
  <svg
    aria-hidden="true"
    viewBox="0 0 32 24"
    class="fill-none stroke-current stroke-[1.75]"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path d="M4 19C12 19 11 5 28 5" />
    <path
      v-if="kind === 'network'"
      d="M4 5C15 5 17 19 28 19"
    />
    <g
      v-if="kind !== 'route'"
      class="fill-white"
    >
      <circle
        cx="4"
        cy="19"
        r="2.5"
      />
      <circle
        cx="28"
        cy="5"
        r="2.5"
      />
      <circle
        cx="14.5"
        cy="10.5"
        r="2.5"
      />
      <template v-if="kind === 'network'">
        <circle
          cx="4"
          cy="5"
          r="2.5"
        />
        <circle
          cx="28"
          cy="19"
          r="2.5"
        />
      </template>
    </g>
  </svg>
</template>
