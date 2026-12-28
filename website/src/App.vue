<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { Analytics, type BeforeSend } from '@vercel/analytics/vue'
import { redactUrl } from './analytics/redact'
import ConfirmDialog from './components/ConfirmDialog.vue'
import SiteFooter from './components/SiteFooter.vue'
import SiteHeader from './components/SiteHeader.vue'
import ToastRegion from './components/ToastRegion.vue'

const redactAnalyticsEvent: BeforeSend = (event) => ({ ...event, url: redactUrl(event.url) })

const content = ref<HTMLElement | null>(null)

const route = useRoute()
const chrome = computed(() => route.meta.chrome !== false)

// Focused by hand rather than left to the browser: a #content in the URL is a
// navigation vue-router would act on, and it would outlive the skip.
function skipToContent(): void {
  content.value?.focus()
  content.value?.scrollIntoView()
}
</script>

<template>
  <div
    class="flex min-h-svh flex-col"
    :class="{ 'page-wide': route.meta.wide }"
  >
    <a
      v-if="chrome"
      href="#content"
      class="t-action sr-only z-50 rounded-(--radius-field) border border-border bg-white px-3.5 py-2 text-ink focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      data-testid="skip-link"
      @click.prevent="skipToContent"
    >
      Skip to content
    </a>
    <SiteHeader v-if="chrome" />
    <div
      id="content"
      ref="content"
      class="flex flex-1 scroll-mt-16 flex-col outline-none"
      tabindex="-1"
    >
      <RouterView />
    </div>
    <SiteFooter v-if="chrome" />
    <ConfirmDialog />
    <ToastRegion />
    <Analytics :before-send="redactAnalyticsEvent" />
  </div>
</template>
