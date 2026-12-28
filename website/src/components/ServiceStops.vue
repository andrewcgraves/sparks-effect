<script setup lang="ts">
import { TILE_CLASS } from './tileStyles'

defineProps<{ stops: string[] }>()
</script>

<template>
  <section :class="TILE_CLASS">
    <h2 class="t-title text-ink">
      Stops
    </h2>
    <ol class="mt-3 flex flex-col gap-2">
      <li
        v-for="(name, index) in stops"
        :key="index"
        class="t-small text-ink"
        data-testid="service-stop-row"
      >
        {{ index + 1 }}. {{ name }}
      </li>
    </ol>
  </section>
</template>
