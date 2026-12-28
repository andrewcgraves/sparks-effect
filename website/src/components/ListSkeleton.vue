<script setup lang="ts">
import LoadingRegion from './LoadingRegion.vue'
import SkeletonShape from './SkeletonShape.vue'
import { CARD_CLASS } from './tileStyles'

const props = withDefaults(defineProps<{
  label?: string
  caption?: boolean
}>(), { label: 'Loading', caption: true })

const CARD_COUNT = 3
const NAME_WIDTHS = ['w-1/2', 'w-2/3', 'w-2/5']
</script>

<template>
  <LoadingRegion :label="props.label">
    <ul :class="[CARD_CLASS, 'divide-y divide-border']">
      <li
        v-for="index in CARD_COUNT"
        :key="index"
        class="flex flex-col gap-1 px-4 py-4 sm:px-5"
        data-testid="list-card-skeleton"
      >
        <SkeletonShape :class="['t-title', NAME_WIDTHS[(index - 1) % NAME_WIDTHS.length]]" />
        <SkeletonShape
          v-if="props.caption"
          class="t-small w-1/4"
        />
      </li>
    </ul>
  </LoadingRegion>
</template>
