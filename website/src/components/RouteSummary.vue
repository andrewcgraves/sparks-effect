<script setup lang="ts">
import { formatKm } from '../routeGeometry'
import { FIELD_INPUT_CLASS, FIELD_LABEL_CLASS } from './fieldStyles'
import { ACTION_LINK_CLASS } from './linkStyles'

defineProps<{
  pointCount: number
  lengthM: number
  followedNames: string[]
  straightCount: number
}>()

defineEmits<{ 'show-all': []; 'name-blur': [] }>()

const name = defineModel<string>('name', { required: true })

const FOLLOWS_SHOWN = 4
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-baseline justify-between gap-3">
      <p
        class="t-h3 text-ink-true tabular-nums"
        data-testid="route-stats"
      >
        {{ pointCount < 2 ? 'Started' : formatKm(lengthM) }}
      </p>
      <button
        v-if="pointCount >= 2"
        type="button"
        :class="ACTION_LINK_CLASS"
        data-testid="show-route"
        @click="$emit('show-all')"
      >
        Show all
      </button>
    </div>

    <label :class="FIELD_LABEL_CLASS">
      Route name
      <input
        v-model="name"
        :class="FIELD_INPUT_CLASS"
        data-testid="route-name"
        type="text"
        @blur="$emit('name-blur')"
      >
    </label>

    <div
      v-if="followedNames.length > 0 || straightCount > 0"
      class="flex flex-col gap-1"
      data-testid="route-follows"
    >
      <span
        v-if="followedNames.length > 0"
        :class="FIELD_LABEL_CLASS"
      >Follows</span>
      <ul class="t-meta flex flex-col gap-1 text-ink">
        <li
          v-for="railway in followedNames.slice(0, FOLLOWS_SHOWN)"
          :key="railway"
          class="truncate"
        >
          {{ railway }}
        </li>
        <li
          v-if="followedNames.length > FOLLOWS_SHOWN"
          class="text-ink-muted"
        >
          and {{ followedNames.length - FOLLOWS_SHOWN }} more
        </li>
        <li
          v-if="straightCount > 0"
          class="text-ink-muted"
          data-testid="route-straights"
        >
          {{ straightCount }} {{ straightCount === 1 ? 'stretch' : 'stretches' }} with no railway
        </li>
      </ul>
    </div>
  </div>
</template>
