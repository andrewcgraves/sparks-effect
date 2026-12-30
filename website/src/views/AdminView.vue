<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AdminPeople from '../components/AdminPeople.vue'
import AdminPublished from '../components/AdminPublished.vue'
import PageHeader from '../components/PageHeader.vue'
import { TAB_LINK_CLASS, TAB_LIST_CLASS } from '../components/tabStyles'

const TABS = [
  { id: 'people', label: 'People' },
  { id: 'published', label: 'Published' },
] as const

type TabId = (typeof TABS)[number]['id']

const route = useRoute()
const router = useRouter()

const active = computed<TabId>(() => (route.query.tab === 'published' ? 'published' : 'people'))

const tabButtons = ref<HTMLButtonElement[]>([])

function select(id: TabId): Promise<unknown> {
  return router.replace({ query: { ...route.query, tab: id === 'people' ? undefined : id } })
}

async function onKeydown(event: KeyboardEvent, index: number): Promise<void> {
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (step === 0) return
  event.preventDefault()
  const next = (index + step + TABS.length) % TABS.length
  await select(TABS[next].id)
  await nextTick()
  tabButtons.value[next]?.focus()
}
</script>

<template>
  <main class="flex-1 p-(--page-padding)">
    <PageHeader
      title="Admin"
    />

    <div
      role="tablist"
      aria-label="Admin sections"
      :class="[TAB_LIST_CLASS, 'mt-6 border-b border-border pb-3']"
    >
      <button
        v-for="(tab, index) in TABS"
        :id="`admin-tab-${tab.id}`"
        :key="tab.id"
        ref="tabButtons"
        type="button"
        role="tab"
        :aria-selected="active === tab.id"
        :aria-controls="`admin-panel-${tab.id}`"
        :tabindex="active === tab.id ? 0 : -1"
        :class="TAB_LINK_CLASS"
        :data-testid="`tab-${tab.id}`"
        @click="select(tab.id)"
        @keydown="onKeydown($event, index)"
      >
        {{ tab.label }}
      </button>
    </div>

    <div
      :id="`admin-panel-${active}`"
      role="tabpanel"
      :aria-labelledby="`admin-tab-${active}`"
      class="mt-6"
    >
      <AdminPublished v-if="active === 'published'" />
      <AdminPeople v-else />
    </div>
  </main>
</template>
