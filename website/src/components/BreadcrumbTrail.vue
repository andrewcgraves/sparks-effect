<script setup lang="ts">
import { computed } from 'vue'
import type { Crumb } from './crumbs'
import { HIT_AREA_CLASS, TRAIL_LINK_CLASS } from './linkStyles'

const props = defineProps<{ items: Crumb[] }>()

const ancestors = computed(() => props.items.slice(0, -1))
const current = computed(() => props.items.at(-1))
</script>

<template>
  <nav aria-label="Breadcrumb">
    <ol class="t-small flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted">
      <li
        v-for="(crumb, index) in ancestors"
        :key="index"
        class="flex items-center gap-x-2"
      >
        <RouterLink
          v-if="crumb.to"
          :to="crumb.to"
          :class="[TRAIL_LINK_CLASS, HIT_AREA_CLASS]"
        >
          {{ crumb.label }}
        </RouterLink>
        <span v-else>{{ crumb.label }}</span>
        <span aria-hidden="true">/</span>
      </li>
      <li
        v-if="current"
        class="min-w-0 break-words"
      >
        <span aria-current="page">{{ current.label }}</span>
      </li>
    </ol>
  </nav>
</template>
