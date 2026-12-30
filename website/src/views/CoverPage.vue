<script setup lang="ts">
import { ref } from 'vue'
import { fetchCoverIndex, type CoverCard, type CoverSource } from '../api/coverIndex'
import EmptyState from '../components/EmptyState.vue'
import FeatureIcon from '../components/icons/FeatureIcon.vue'
import LinkList from '../components/LinkList.vue'
import LinkListItem from '../components/LinkListItem.vue'
import ListSkeleton from '../components/ListSkeleton.vue'
import PageHeader from '../components/PageHeader.vue'
import { SECONDARY_BUTTON_CLASS } from '../components/buttonStyles'

const UNAVAILABLE_COPY: Record<CoverSource, string> = {
  scenario: "Couldn't load the curated networks.",
  service: "Couldn't load the published lines.",
}

const STEPS = [
  { icon: 'line', title: 'Pick a line or network', text: 'Real plans, such as California High-Speed Rail, and lines drawn on this site.' },
  { icon: 'start', title: 'Choose your starting point', text: 'Search for a place, use your location or click the map.' },
  { icon: 'zone', title: 'See your travel zone', text: 'Everywhere you can get in the time you have, and which stations you reach.' },
] as const

const cards = ref<CoverCard[]>([])
const unavailable = ref<CoverSource[]>([])
const loading = ref(true)
const error = ref(false)

fetchCoverIndex()
  .then((index) => {
    cards.value = index.cards
    unavailable.value = index.unavailable
  })
  .catch(() => { error.value = true })
  .finally(() => { loading.value = false })
</script>

<template>
  <main class="flex-1 p-(--page-padding)">
    <div class="flex flex-col items-start gap-5 sm:pt-6">
      <PageHeader
        class="max-w-2xl"
        title="How far could a new rail line take you?"
        display
      />
      <p
        class="t-lead max-w-[54ch] text-ink-muted"
        data-testid="cover-lede"
      >
        Pick a line or network below and choose your starting point. The colored-in area is your
        travel zone: everywhere you can get in the time you have, whether you walk, bike, drive or
        ride local transit to the station.
      </p>
      <router-link
        to="/how-it-works"
        :class="SECONDARY_BUTTON_CLASS"
        data-testid="cover-how-it-works"
      >
        How it works
        <span aria-hidden="true">→</span>
      </router-link>
    </div>

    <section class="mt-12 sm:mt-20">
      <h2 class="t-subhead text-ink">
        Lines and networks
      </h2>
      <ListSkeleton
        v-if="loading"
        label="Loading lines and networks"
        class="mt-4"
        data-testid="scenarios-loading"
      />
      <p
        v-else-if="error"
        class="t-small text-error mt-4"
        role="alert"
        data-testid="scenarios-error"
      >
        Couldn't load the lines and networks.
      </p>
      <template v-else>
        <p
          v-for="source in unavailable"
          :key="source"
          class="t-small text-error mt-4"
          role="alert"
          data-testid="scenarios-partial"
        >
          {{ UNAVAILABLE_COPY[source] }}
        </p>
        <!-- Empty only when both reads answered: with half missing, an
             empty list is not evidence that nothing is published. -->
        <EmptyState
          v-if="cards.length === 0 && unavailable.length === 0"
          class="mt-4"
          data-testid="scenarios-empty"
        >
          No lines or networks yet.
        </EmptyState>
        <LinkList
          v-if="cards.length > 0"
          class="mt-4"
        >
          <LinkListItem
            v-for="card in cards"
            :key="`${card.kind}:${card.slug}`"
            :to="card.to"
            :title="card.name"
            :meta="card.caption"
            :data-testid="`${card.kind}-link`"
          />
        </LinkList>
      </template>
    </section>

    <section
      class="mt-12 border-t border-border pt-8 sm:mt-20 sm:pt-10"
      aria-labelledby="cover-steps-heading"
    >
      <h2
        id="cover-steps-heading"
        class="sr-only"
      >
        How to use it
      </h2>
      <ol class="grid gap-5 sm:grid-cols-3 sm:gap-6">
        <li
          v-for="step in STEPS"
          :key="step.title"
          class="flex gap-3 sm:block"
        >
          <FeatureIcon
            :name="step.icon"
            class="shrink-0 text-ink"
          />
          <div class="sm:mt-5">
            <h3 class="t-subhead text-ink">
              {{ step.title }}
            </h3>
            <p class="t-small mt-1 text-ink-muted sm:mt-2">
              {{ step.text }}
            </p>
          </div>
        </li>
      </ol>
    </section>
  </main>
</template>
