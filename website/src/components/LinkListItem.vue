<script setup lang="ts">
defineOptions({ inheritAttrs: false })

defineProps<{ to: string; title: string; meta?: string }>()
</script>

<template>
  <li>
    <router-link
      v-bind="$attrs"
      :to="to"
      class="group flex items-start justify-between gap-4 px-4 py-4 transition-colors duration-200 ease-(--ease-smooth) hover:bg-surface focus-visible:-outline-offset-(--focus-ring-width) sm:px-5"
    >
      <div class="min-w-0">
        <p class="t-title text-ink">
          {{ title }}
        </p>
        <p
          v-if="meta"
          class="t-small mt-1 text-ink-muted"
        >
          {{ meta }}
        </p>
      </div>
      <div class="flex shrink-0 items-center gap-3">
        <slot name="aside" />
        <div
          aria-hidden="true"
          class="text-ink-muted transition-colors duration-200 ease-(--ease-smooth) group-hover:text-ink"
        >
          →
        </div>
      </div>
    </router-link>
  </li>
</template>
