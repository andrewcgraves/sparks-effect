<script setup lang="ts">
import { definitionOf, type AuthoredKind } from '../copy/authoring'
import AuthoredIcon from './icons/AuthoredIcon.vue'
import { SECONDARY_BUTTON_CLASS } from './buttonStyles'

defineProps<{ kind: AuthoredKind; title: string; to: string; action: string; actionTestid: string }>()
</script>

<template>
  <div class="flex items-center justify-between gap-3">
    <h2 class="flex items-center gap-2 font-display text-h2 text-ink-true">
      <AuthoredIcon
        :kind="kind"
        class="h-6 w-8 shrink-0 text-coral"
      />
      {{ title }}
    </h2>
    <router-link
      :to="to"
      :class="[SECONDARY_BUTTON_CLASS, 'shrink-0']"
      :data-testid="actionTestid"
    >
      {{ action }}
    </router-link>
  </div>
  <p
    class="t-note mt-2 text-ink-muted"
    :data-testid="`${kind}-definition`"
  >
    {{ definitionOf(kind) }}
  </p>
</template>
