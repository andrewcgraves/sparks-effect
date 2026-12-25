<script setup lang="ts">
import type { GeocodingSuggestion } from '../api/geocoding'
import AddressAutocomplete from './AddressAutocomplete.vue'
import { FIELD_LABEL_CLASS } from './fieldStyles'
import { ROUTE_STARTS, type RouteStart } from './routeStarts'

defineEmits<{ select: [place: GeocodingSuggestion]; start: [place: RouteStart] }>()
</script>

<template>
  <div class="flex flex-col gap-4">
    <AddressAutocomplete
      label="Find a place"
      unavailable-note="Place search is unavailable. Move the map to find it."
      @select="$emit('select', $event)"
    />
    <div
      class="flex flex-col gap-1"
      role="group"
      aria-label="Start somewhere"
      data-testid="route-starts"
    >
      <span
        :class="FIELD_LABEL_CLASS"
        aria-hidden="true"
      >Or start at</span>
      <div class="grid grid-cols-2 gap-1.5">
        <button
          v-for="place in ROUTE_STARTS"
          :key="place.label"
          type="button"
          class="t-field cursor-pointer rounded-(--radius-field) border border-border bg-white px-2.5 py-1.5 text-left leading-tight text-ink transition-colors duration-200 ease-(--ease-smooth) hover:border-coral pointer-coarse:min-h-11"
          @click="$emit('start', place)"
        >
          {{ place.label }}
        </button>
      </div>
    </div>
  </div>
</template>
