<script setup lang="ts">
defineProps<{ name: keyof typeof ICON_PATHS }>()
</script>

<script lang="ts">
const ICON_PATHS = {
  line: ['M4 15.5h2.5a3 3 0 0 0 3-3v-5a3 3 0 0 1 3-3H16', 'M4 13.75v3.5M16 2.75v3.5'],
  start: ['M10 17.5c-.8-2.6-4.5-4.9-4.5-9a4.5 4.5 0 0 1 9 0c0 4.1-3.7 6.4-4.5 9Z', 'M10 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z'],
  zone: ['M10 11a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z', 'M4.5 5.5C7 2.5 12.5 2 15 5s2.500 7.500-.5 10-8 2-10.500-1-1.500-6 .5-8.500Z'],
} as const
</script>

<template>
  <svg
    viewBox="0 0 20 20"
    aria-hidden="true"
    class="size-5 fill-none stroke-current stroke-[1.5] [stroke-linecap:round] [stroke-linejoin:round]"
  >
    <path
      v-for="path in ICON_PATHS[name]"
      :key="path"
      :d="path"
    />
  </svg>
</template>
