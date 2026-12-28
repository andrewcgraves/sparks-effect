<script setup lang="ts">
import { PRIMARY_BUTTON_CLASS } from '../buttonStyles'
import { TILE_CLASS } from '../tileStyles'

const home = `${window.location.origin}/`
</script>

<template>
  <!-- One wording for unknown and unpublished alike, as on the full page:
       saying which would tell a stranger a draft sits behind a guessed slug.
       The link leaves the frame, so the site never loads inside someone's post. -->
  <div class="flex h-full items-center justify-center p-4">
    <div
      :class="[TILE_CLASS, 'flex max-w-[320px] flex-col items-start gap-3 shadow-(--shadow-panel)']"
      data-testid="embed-unavailable"
    >
      <p class="t-subhead text-ink">
        This travel zone isn’t available.
      </p>
      <p class="t-small text-ink-muted">
        The link may be mistyped, or what it showed may have been taken down. If it worked before, try again later.
      </p>
      <a
        :href="home"
        target="_blank"
        rel="noopener"
        :class="PRIMARY_BUTTON_CLASS"
      >
        Go to Sparks Effect
      </a>
    </div>
  </div>
</template>
