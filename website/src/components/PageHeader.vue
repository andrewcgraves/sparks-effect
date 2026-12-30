<script setup lang="ts">
import { ref } from 'vue'

defineProps<{
  title: string
  display?: boolean
  subtitle?: string
  slug?: string
  subtitleTestid?: string
}>()

const heading = ref<HTMLHeadingElement | null>(null)

// tabindex="-1" on every title, so a page can send a keyboard user's focus
// back to its heading when the control they were on goes away.
defineExpose({ focus: () => heading.value?.focus() })
</script>

<template>
  <div class="flex flex-wrap items-start gap-4">
    <!-- The title block starts from its longest word, so the actions drop below
         it only when that word does not fit beside them. -->
    <hgroup class="flex min-w-0 flex-[1_1_min-content] flex-col gap-2 break-words">
      <h1
        ref="heading"
        class="text-balance text-ink"
        :class="display ? 't-display' : 't-page-title'"
        tabindex="-1"
      >
        {{ title }}
      </h1>
      <p
        v-if="$slots.subtitle || subtitle"
        class="t-body text-ink-muted"
        :data-testid="subtitleTestid"
      >
        <slot name="subtitle">
          {{ subtitle }}
        </slot>
      </p>
      <p
        v-if="slug"
        class="t-small text-ink-muted"
      >
        {{ slug }}
      </p>
    </hgroup>
    <div
      v-if="$slots.actions"
      class="ml-auto flex shrink-0 items-center gap-4 pt-1"
    >
      <slot name="actions" />
    </div>
  </div>
</template>
