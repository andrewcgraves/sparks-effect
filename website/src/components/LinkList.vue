<script setup lang="ts">
import { CARD_CLASS } from './tileStyles'
</script>

<template>
  <ul :class="[CARD_CLASS, 'divide-y divide-border overflow-hidden']">
    <slot />
  </ul>
</template>
