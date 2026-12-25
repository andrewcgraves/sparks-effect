<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import { ROUTE_MODES } from '../api/authoring/types'
import { usePageTitle } from '../composables/usePageTitle'
import { useRouteDeletion } from '../composables/useDeletion'
import { useRouteDraft } from '../composables/useRouteDraft'
import { useSuggestedRouteName } from '../composables/useSuggestedRouteName'
import { railOverlayModule } from '../composables/useRailOverlay'
import { routeSketchModule } from '../composables/useRouteSketch'
import { useRouteEditor } from '../composables/useRouteEditor'
import { routeBoundsCorners } from '../composables/useRouteLayer'
import { useToast } from '../composables/useToast'
import { SIMPLIFY_TOLERANCE_M, formatKm } from '../routeGeometry'
import type { GeocodingSuggestion } from '../api/geocoding'
import AddressAutocomplete from '../components/AddressAutocomplete.vue'
import BreadcrumbTrail from '../components/BreadcrumbTrail.vue'
import DeleteMenu from '../components/DeleteMenu.vue'
import MapView from '../components/MapView.vue'
import PageSkeleton from '../components/PageSkeleton.vue'
import { AUTHORING_CRUMB, type Crumb } from '../components/crumbs'
import ClearIcon from '../components/icons/ClearIcon.vue'
import UndoIcon from '../components/icons/UndoIcon.vue'
import { mapFitPadding } from '../components/mapFitPadding'
import { ROUTE_STARTS } from '../components/routeStarts'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../components/buttonStyles'
import { ACTION_LINK_CLASS } from '../components/linkStyles'
import { FIELD_INPUT_CLASS, FIELD_LABEL_CLASS } from '../components/fieldStyles'
import {
  ROUTE_ADJUST_CUE,
  ROUTE_ADJUST_TOUCH_CUE,
  ROUTE_CONTINUE_CUE,
  ROUTE_CROWDED_CUE,
  ROUTE_DONE_CUE,
  ROUTE_FREE_CUE,
  ROUTE_FREE_TOUCH_CUE,
  ROUTE_START_CUE,
} from '../components/placementCues'

// One view for both writes, as with lines: the form, the import and the map
// are the same whichever way a draft is headed; only the heading, the
// button and where a create ends up differ.
const props = defineProps<{ slug?: string }>()

const router = useRouter()
const route = useRoute()
const { show: toast } = useToast()

const {
  name,
  mode,
  bidirectional,
  description,
  coordinates,
  setCoordinates,
  simplifyOnSave,
  simplifyNote,
  importGeoJson,
  importError,
  importNote,
  touchName,
  editing,
  ready,
  loading,
  editNotFound,
  editLoadFailed,
  geometryLocked,
  geometryLockMessage,
  pointCount,
  lengthM,
  validationMessage,
  hasChanges,
  canSave,
  submitting,
  submitError,
  createdSlug,
  savedCount,
  mapRoutes,
  start,
  submit,
} = useRouteDraft(props.slug)

// The map is the editor: terra-draw draws the shape through the editor
// module, so MapView gets no routes of its own and only what to frame.
const editor = useRouteEditor({
  coordinates,
  setCoordinates,
  readOnly: () => geometryLocked.value,
})
const { mode: editorMode, drawing, following, railAvailable, lastSnap, canUndo, hovered, spans, pointsCrowded } = editor
const mapModules = [
  railOverlayModule(undefined, () => hovered.value?.name),
  routeSketchModule({
    points: () => coordinates.value,
    spans: () => spans.value,
    editing: () => editorMode.value === 'advanced' && !drawing.value && !pointsCrowded.value && !geometryLocked.value,
  }),
  editor.module,
]
const fitCorners = computed(() => routeBoundsCorners(mapRoutes.value))

// The railways the route runs along, in the order it meets them.
const followedNames = computed(() => [...new Set(spans.value.flatMap((span) => span.names?.slice(0, 2) ?? []))])
const straightCount = computed(() => spans.value.filter((span) => span.provenance === 'free').length)

useSuggestedRouteName({
  name,
  points: () => coordinates.value,
  enabled: () => !props.slug && !editing.value,
  railway: () => followedNames.value[0],
})

// No mouse, so no clicking, no Shift and no right button.
const touch = typeof matchMedia === 'function' && matchMedia('(hover: none)').matches
const press = touch ? 'Tap' : 'Click'

const hint = computed(() => {
  if (editorMode.value === 'advanced') {
    if (drawing.value) return touch ? ROUTE_FREE_TOUCH_CUE : ROUTE_FREE_CUE
    if (pointsCrowded.value) return ROUTE_CROWDED_CUE
    return touch ? ROUTE_ADJUST_TOUCH_CUE : ROUTE_ADJUST_CUE
  }
  if (!drawing.value) return ROUTE_DONE_CUE
  const cue = pointCount.value === 0 ? ROUTE_START_CUE : ROUTE_CONTINUE_CUE
  return cue.replace('Click', press)
})

const HOVER_STATE = { existing: '', construction: 'Under construction', proposed: 'Proposed' } as const

// The panel's width with its margin, on screens wide enough to float it over
// the map. Below that it sits under the map and covers nothing.
const PANEL_COVERS_PX = 392
// The hint and the toolbar over the foot of the map, with a two-line hint.
const TOOLBAR_COVERS_PX = 150
function coveredLeft(): number {
  return typeof matchMedia === 'function' && matchMedia('(min-width: 64rem)').matches ? PANEL_COVERS_PX : 0
}

const mapPanel = ref<HTMLElement | null>(null)
function showWholeRoute(): void {
  editor.showRoute(mapFitPadding(mapPanel.value?.clientWidth ?? 0, mapPanel.value?.clientHeight ?? 0, coveredLeft(), TOOLBAR_COVERS_PX))
}

function goTo(place: GeocodingSuggestion): void {
  editor.showPlace([place.lng, place.lat], 12.5, coveredLeft())
}

const snapNote = computed(() => {
  const snap = lastSnap.value
  if (!snap) return ''
  if (snap.kind === 'snapped') return snap.label
  return editorMode.value === 'advanced' ? 'Placed a free point.' : ''
})

const noRailway = computed(() => editorMode.value === 'easy' && lastSnap.value?.kind === 'free')
const noRailwayNote = computed(() => {
  const unjoined = lastSnap.value?.kind === 'free' && lastSnap.value.unjoined
  if (unjoined) return "This railway doesn't join up with the last point, so this part is a straight line."
  if (pointCount.value < 2) return 'No railway here. Undo it, or carry on from there.'
  return 'No railway here, so this part is a straight line.'
})

function toggleDrawing(): void {
  if (!drawing.value) return editor.start()
  editor.finish()
  if (editorMode.value === 'easy') showWholeRoute()
}

// Clearing is asking to draw again, whether or not the last one was finished.
function startOver(): void {
  editor.clear()
  editor.start()
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && drawing.value) editor.finish()
}

// Named after the route as saved, not the name field: the tab should not
// rename itself on every keystroke.
usePageTitle(() => (editing.value ? `Edit ${editing.value.name}` : null))

const trail = computed<Crumb[]>(() => [
  AUTHORING_CRUMB,
  { label: props.slug ? 'Edit route' : 'New route' },
])

const submitLabel = computed(() => (props.slug ? 'Save changes' : 'Create route'))

const pastedGeoJson = ref('')

const { deleting, confirmAndDelete } = useRouteDeletion()

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  void start()
  // A new route has nothing on it to disturb, so the first click counts.
  if (!props.slug) editor.start()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
})

// An import is a whole line, so drawing stops: a stray click would add to it.
async function handleFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (importGeoJson(await file.text(), file.name)) editor.finish()
  // Cleared so choosing the same file again, after fixing it, fires change.
  input.value = ''
}

function handlePaste(): void {
  if (!importGeoJson(pastedGeoJson.value)) return
  pastedGeoJson.value = ''
  editor.finish()
}

const pointsLabel = computed(() => `${pointCount.value.toLocaleString('en-US')} ${pointCount.value === 1 ? 'point' : 'points'}`)

// A shape that is ready to save says what
// it is waiting for rather than leaving the button off without a reason.
const nameMissing = computed(() => !props.slug && pointCount.value >= 2 && !name.value.trim())

const saveStatus = computed<{ label: string; tone: 'quiet' | 'dirty' | 'busy' | 'error' }>(() => {
  if (submitting.value) return { label: props.slug ? 'Saving…' : 'Creating…', tone: 'busy' }
  if (submitError.value) return { label: "Couldn't save", tone: 'error' }
  if (nameMissing.value) return { label: 'Name this route to create it', tone: 'dirty' }
  if (hasChanges.value) return { label: props.slug ? 'Unsaved changes' : 'Not created yet', tone: 'dirty' }
  return { label: editing.value ? 'Saved' : 'Nothing here yet', tone: 'quiet' }
})

const FOLLOWS_SHOWN = 4

const TOOL_CLASS =
  'font-display text-btn inline-flex cursor-pointer items-center gap-1.5 rounded-(--radius-field) px-2.5 py-2 text-ink uppercase sm:px-3 transition-colors duration-200 ease-(--ease-smooth) hover:bg-surface disabled:cursor-not-allowed disabled:text-ink-muted/50 disabled:hover:bg-transparent pointer-coarse:min-h-11'
const SEGMENT_CLASS =
  'font-display text-btn cursor-pointer rounded-(--radius-field) px-2 py-1.5 whitespace-nowrap sm:px-3 text-ink-muted uppercase transition-colors duration-200 ease-(--ease-smooth) hover:text-ink aria-pressed:bg-white aria-pressed:text-ink aria-pressed:shadow-(--shadow-panel) disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-10'

const TONE_DOT_CLASS = {
  quiet: 'bg-ink-faint',
  dirty: 'bg-apricot',
  busy: 'animate-pulse bg-coral',
  error: 'bg-error',
} as const

// Only a path on this site is followed back: the query is written by the
// page that sent the author here, but a pasted link could say anything.
function returnPath(): string | null {
  const value = route?.query.return
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : null
}

// Back where the author came from with the new route picked, or on to the
// route's own editor. Replaced rather than pushed, so going back does not
// reopen a form whose draft has already become a route.
function afterCreate(slug: string): RouteLocationRaw {
  const back = returnPath()
  if (!back) return `/authoring/routes/${slug}`
  const target = router.resolve(back)
  return { path: target.path, query: { ...target.query, route: slug }, hash: target.hash }
}

watch(createdSlug, (slug) => {
  if (!slug) return
  toast('Route created')
  void router.replace(afterCreate(slug))
})

watch(savedCount, () => toast('Changes saved'))
</script>

<template>
  <main class="relative flex h-[calc(100svh-4rem)] min-h-[36rem] flex-col overflow-hidden lg:block">
    <div
      v-if="editNotFound || editLoadFailed"
      class="p-(--page-padding)"
    >
      <BreadcrumbTrail :items="trail" />
      <h1 class="t-display mt-8 text-ink-true">
        Edit route
      </h1>
      <p
        v-if="editNotFound"
        class="t-body mt-3 text-ink-muted"
        data-testid="route-not-found"
      >
        No route of yours matches "{{ slug }}".
      </p>
      <p
        v-else
        class="t-body mt-3 text-ink-muted"
        role="alert"
        data-testid="route-error"
      >
        Failed to load this route. Please try again.
      </p>
    </div>

    <PageSkeleton
      v-else-if="loading || !ready"
      label="Loading route"
      :cards="2"
      class="p-(--page-padding)"
      data-testid="route-loading"
    />

    <template v-else>
      <div
        ref="mapPanel"
        class="relative min-h-0 flex-1 lg:absolute lg:inset-0"
        data-testid="map-panel"
        @mouseleave="hovered = null"
      >
        <MapView
          label="Route editor map"
          flush
          terrain
          zoom-control
          :covered-left="coveredLeft"
          :covered-bottom="TOOLBAR_COVERS_PX"
          :loading="false"
          :isochrone-data="null"
          :routes="[]"
          :stations="[]"
          :modules="mapModules"
          :fit-to="fitCorners"
          :placement-armed="drawing"
          hide-isochrone-legend
        >
          <template #attribution>
            <RouterLink to="/attribution">
              Map credits
            </RouterLink>
          </template>
        </MapView>

        <!-- What a click would follow, beside the pointer that would click it. -->
        <div
          v-if="hovered && drawing && !following"
          class="t-meta pointer-events-none absolute z-2 flex max-w-64 items-center gap-2 rounded-(--radius-field) bg-ink px-2.5 py-1.5 text-white shadow-(--shadow-panel)"
          :style="{ left: `${hovered.x + 16}px`, top: `${hovered.y + 16}px` }"
          aria-hidden="true"
          data-testid="rail-hover"
        >
          <span class="truncate font-bold">{{ hovered.name ?? 'Unnamed railway' }}</span>
          <span
            v-if="HOVER_STATE[hovered.state]"
            class="shrink-0 text-white/75"
          >{{ HOVER_STATE[hovered.state] }}</span>
        </div>

        <div class="pointer-events-none absolute inset-x-3 bottom-8 z-2 flex flex-col items-center gap-2 lg:bottom-6 lg:left-[392px]">
          <!--
            One pill that says one thing at a time, over the map rather than
            above it, so what it says never moves the map under the pointer.
          -->
          <div
            v-if="!geometryLocked"
            class="t-meta pointer-events-auto flex max-w-full items-center gap-2 rounded-(--radius-selector) bg-white/92 px-4 py-2 text-ink shadow-(--shadow-panel)"
            data-testid="draw-status"
          >
            <template v-if="following">
              <span
                class="size-3.5 shrink-0 animate-spin rounded-full border-2 border-border border-t-coral"
                aria-hidden="true"
              />
              <p
                role="status"
                data-testid="rail-following"
              >
                Following the railway…
              </p>
            </template>
            <p
              v-else-if="editor.loading.value"
              class="text-ink-muted"
              role="status"
              data-testid="rail-loading"
            >
              Loading railways…
            </p>
            <p
              v-else-if="!railAvailable"
              role="status"
              data-testid="rail-unavailable"
            >
              Railway snapping isn't configured here — drawing freely.
            </p>
            <div
              v-else-if="noRailway && drawing"
              class="flex flex-wrap items-center gap-x-3 gap-y-1"
              role="status"
              aria-live="polite"
              data-testid="no-railway"
            >
              <span>{{ noRailwayNote }}</span>
              <button
                type="button"
                :class="ACTION_LINK_CLASS"
                data-testid="undo-straight"
                @click="editor.undo()"
              >
                Undo
              </button>
              <button
                type="button"
                :class="ACTION_LINK_CLASS"
                data-testid="switch-advanced"
                @click="editor.setMode('advanced')"
              >
                Draw it by hand
              </button>
            </div>
            <p
              v-else
              data-testid="mode-hint"
            >
              {{ hint }}
            </p>
            <!-- The panel shows this too; here it is said as it happens. -->
            <span
              v-if="snapNote && !following"
              class="sr-only"
              role="status"
              aria-live="polite"
              data-testid="snap-note"
            >{{ snapNote }}</span>
          </div>

          <div
            v-if="!geometryLocked"
            class="pointer-events-auto flex max-w-full items-center gap-1 rounded-(--radius-box) bg-white p-1.5 shadow-(--shadow-panel)"
            data-testid="route-toolbar"
          >
            <div
              class="flex gap-0.5 rounded-(--radius-field) bg-surface p-0.5"
              role="group"
              aria-label="How to draw"
              data-testid="editor-mode"
            >
              <button
                type="button"
                :class="SEGMENT_CLASS"
                :aria-pressed="editorMode === 'easy'"
                :disabled="!railAvailable"
                data-testid="mode-easy"
                @click="editor.setMode('easy')"
              >
                Follow<span class="sr-only sm:not-sr-only"> railways</span>
              </button>
              <button
                type="button"
                :class="SEGMENT_CLASS"
                :aria-pressed="editorMode === 'advanced'"
                data-testid="mode-advanced"
                @click="editor.setMode('advanced')"
              >
                Advanced
              </button>
            </div>
            <button
              type="button"
              :class="TOOL_CLASS"
              data-testid="route-undo"
              aria-keyshortcuts="Control+Z Meta+Z"
              :disabled="!canUndo"
              @click="editor.undo()"
            >
              <UndoIcon class="size-4" />
              <span class="sr-only sm:not-sr-only">Undo</span>
            </button>
            <button
              type="button"
              :class="TOOL_CLASS"
              data-testid="clear-route"
              :disabled="pointCount === 0"
              @click="startOver"
            >
              <ClearIcon class="size-4" />
              <span class="sr-only sm:not-sr-only">Clear</span>
            </button>
            <button
              v-if="!drawing || pointCount >= 2"
              type="button"
              :class="[TOOL_CLASS, drawing ? 'bg-ink text-white hover:bg-ink-muted' : '']"
              data-testid="toggle-draw"
              :aria-pressed="drawing"
              @click="toggleDrawing"
            >
              {{ drawing ? 'Done' : 'Draw' }}
            </button>
          </div>
        </div>
      </div>

      <form
        class="z-3 flex max-h-[46%] shrink-0 flex-col border-t border-border bg-white lg:absolute lg:top-4 lg:left-4 lg:max-h-[calc(100%-2rem)] lg:w-[360px] lg:rounded-(--radius-box) lg:border-0 lg:shadow-(--shadow-float)"
        data-testid="route-panel"
        @submit.prevent="submit"
      >
        <fieldset
          class="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4 lg:p-5"
          :disabled="submitting"
          data-testid="form-body"
        >
          <div class="flex items-center justify-between gap-4">
            <BreadcrumbTrail :items="trail" />
            <DeleteMenu
              v-if="editing"
              noun="route"
              :deleting="deleting"
              @delete="confirmAndDelete(editing)"
            />
          </div>

          <h1 :class="pointCount === 0 ? 't-h2 text-ink-true' : 'sr-only'">
            {{ slug ? 'Edit route' : 'New route' }}
          </h1>

          <template v-if="pointCount === 0">
            <p class="t-body -mt-2 text-ink-muted">
              {{ press }} a railway on the map, then {{ press.toLowerCase() }} where you want to go. Your route follows the railway between them.
            </p>
            <AddressAutocomplete
              label="Find a place"
              label-hidden
              placeholder="Find a town or station"
              unavailable-note="Place search is unavailable. Pan the map to find it."
              @select="goTo"
            />
            <div
              class="flex flex-wrap gap-2"
              role="group"
              aria-label="Start somewhere"
              data-testid="route-starts"
            >
              <button
                v-for="place in ROUTE_STARTS"
                :key="place.label"
                type="button"
                class="t-meta cursor-pointer rounded-full border border-border bg-white px-3 py-1 text-ink transition-colors duration-200 ease-(--ease-smooth) hover:border-coral hover:bg-coral/10 pointer-coarse:py-2.5"
                @click="editor.showPlace(place.center, place.zoom, coveredLeft())"
              >
                {{ place.label }}
              </button>
            </div>
          </template>

          <template v-else>
            <label class="flex flex-col">
              <span class="sr-only">Route name</span>
              <input
                v-model="name"
                class="t-h3 -mx-2 rounded-(--radius-field) border border-transparent bg-transparent px-[7px] py-1 text-ink-true transition-colors placeholder:text-ink-muted/70 hover:border-border focus-visible:border-coral focus-visible:bg-white focus-visible:outline-none"
                data-testid="route-name"
                type="text"
                placeholder="Name your route"
                @blur="touchName"
              >
            </label>

            <div class="flex items-baseline gap-2">
              <span
                class="t-figure text-ink-true"
                data-testid="route-stats"
              >{{ pointCount < 2 ? 'Started' : formatKm(lengthM) }}</span>
              <button
                v-if="pointCount >= 2"
                type="button"
                :class="[ACTION_LINK_CLASS, 'ml-auto']"
                data-testid="show-route"
                @click="showWholeRoute"
              >
                Show all
              </button>
            </div>

            <div
              v-if="followedNames.length > 0 || straightCount > 0"
              class="flex flex-col gap-1.5"
              data-testid="route-follows"
            >
              <p
                v-if="followedNames.length > 0"
                class="t-meta text-ink-muted"
              >
                Follows
              </p>
              <ul class="t-meta flex flex-col gap-1 text-ink">
                <li
                  v-for="railway in followedNames.slice(0, FOLLOWS_SHOWN)"
                  :key="railway"
                  class="flex items-center gap-2"
                >
                  <span
                    class="h-1 w-4 shrink-0 rounded-full bg-coral"
                    aria-hidden="true"
                  />
                  <span class="truncate">{{ railway }}</span>
                </li>
                <li
                  v-if="followedNames.length > FOLLOWS_SHOWN"
                  class="pl-6 text-ink-muted"
                >
                  and {{ followedNames.length - FOLLOWS_SHOWN }} more
                </li>
                <li
                  v-if="straightCount > 0"
                  class="flex items-center gap-2 text-ink-muted"
                  data-testid="route-straights"
                >
                  <span
                    class="w-4 shrink-0 border-t-2 border-dashed border-coral"
                    aria-hidden="true"
                  />
                  {{ straightCount }} {{ straightCount === 1 ? 'stretch' : 'stretches' }} with no railway
                </li>
              </ul>
            </div>
          </template>

          <p
            v-if="geometryLocked"
            class="t-meta flex items-start gap-2 rounded-(--radius-field) bg-surface p-3 text-ink"
            role="status"
            data-testid="geometry-locked"
          >
            <span
              class="mt-1.5 size-2 shrink-0 rounded-full bg-apricot"
              aria-hidden="true"
            />
            <span>{{ geometryLockMessage }}</span>
          </p>

          <details
            class="group border-t border-border pt-3"
            :open="importNote !== '' || importError !== '' || undefined"
            data-testid="route-options"
          >
            <summary class="t-meta flex cursor-pointer list-none items-center justify-between py-1 text-ink-muted hover:text-ink pointer-coarse:min-h-11">
              {{ pointCount === 0 ? 'Import a line or set options' : 'Options' }}
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                class="size-4 fill-none stroke-current stroke-2 transition-transform group-open:rotate-180"
              ><path d="m5 8 5 5 5-5" /></svg>
            </summary>
            <div class="mt-3 flex flex-col gap-4">
              <label :class="FIELD_LABEL_CLASS">
                Mode
                <select
                  v-model="mode"
                  :class="FIELD_INPUT_CLASS"
                  data-testid="route-mode"
                >
                  <option
                    v-for="option in ROUTE_MODES"
                    :key="option"
                    :value="option"
                  >
                    {{ option }}
                  </option>
                </select>
              </label>
              <label class="t-meta flex items-center gap-2 text-ink">
                <input
                  v-model="bidirectional"
                  type="checkbox"
                  class="accent-coral"
                  data-testid="route-bidirectional"
                >
                Lines can run it in both directions
              </label>
              <label :class="FIELD_LABEL_CLASS">
                Description
                <textarea
                  v-model="description"
                  :class="FIELD_INPUT_CLASS"
                  data-testid="route-description"
                  rows="2"
                  placeholder="Optional"
                />
              </label>
              <div
                class="flex flex-col gap-3"
                data-testid="import-controls"
              >
                <label :class="FIELD_LABEL_CLASS">
                  Import a GeoJSON line
                  <input
                    :class="[FIELD_INPUT_CLASS, 'w-full file:mr-2 file:cursor-pointer file:border-0 file:bg-transparent file:p-0 file:font-display file:text-btn file:uppercase file:text-ink']"
                    data-testid="route-file"
                    type="file"
                    accept=".geojson,.json,application/geo+json,application/json"
                    :disabled="geometryLocked"
                    @change="handleFile"
                  >
                </label>
                <label :class="FIELD_LABEL_CLASS">
                  Or paste it
                  <textarea
                    v-model="pastedGeoJson"
                    :class="FIELD_INPUT_CLASS"
                    data-testid="route-geojson-text"
                    rows="2"
                    :disabled="geometryLocked"
                    placeholder="A LineString, a Feature, or a FeatureCollection"
                  />
                </label>
                <button
                  type="button"
                  :class="[SECONDARY_BUTTON_CLASS, 'self-start']"
                  data-testid="import-geojson"
                  :disabled="geometryLocked || !pastedGeoJson.trim()"
                  @click="handlePaste"
                >
                  Use pasted line
                </button>
                <p
                  v-if="importError"
                  class="t-error"
                  role="alert"
                  data-testid="import-error"
                >
                  {{ importError }}
                </p>
                <p
                  v-else-if="importNote"
                  class="t-meta text-ink-muted"
                  role="status"
                  data-testid="import-note"
                >
                  {{ importNote }}
                </p>
              </div>
              <div
                v-if="!geometryLocked"
                class="flex flex-col gap-1"
              >
                <label class="t-meta flex items-start gap-2 text-ink">
                  <input
                    v-model="simplifyOnSave"
                    type="checkbox"
                    class="mt-1 accent-coral"
                    data-testid="simplify-on-save"
                  >
                  Simplify on save: drop points within {{ SIMPLIFY_TOLERANCE_M }} m of a straight run
                </label>
                <p class="t-meta pl-6 text-ink-muted">
                  <span
                    v-if="simplifyNote"
                    data-testid="simplify-note"
                  >{{ simplifyNote }}</span>
                  <span
                    v-else
                    data-testid="route-points"
                  >{{ pointsLabel }}</span>
                </p>
              </div>
              <p
                class="t-meta text-ink-muted"
                data-testid="physics-note"
              >
                Run times assume a straight, level route, so they will be optimistic on curves and hills.
              </p>
            </div>
          </details>
        </fieldset>

        <div
          v-show="pointCount > 0 || hasChanges || editing"
          class="flex shrink-0 flex-col gap-2 border-t border-border p-4 lg:px-5"
          data-testid="save-bar"
        >
          <div class="flex items-center justify-between gap-3">
            <p
              class="t-meta flex items-center gap-2 text-ink"
              role="status"
              data-testid="save-status"
            >
              <span
                class="size-2 shrink-0 rounded-full"
                :class="TONE_DOT_CLASS[saveStatus.tone]"
                aria-hidden="true"
              />
              {{ saveStatus.label }}
            </p>
            <!-- A saved route is the start of a line, so that is what comes next. -->
            <RouterLink
              v-if="editing && !hasChanges && !submitting"
              :to="{ path: '/authoring/services/new', query: { route: editing.slug } }"
              :class="PRIMARY_BUTTON_CLASS"
              data-testid="build-line"
            >
              Build a line on it
            </RouterLink>
            <button
              v-else
              type="submit"
              :class="PRIMARY_BUTTON_CLASS"
              data-testid="submit"
              :disabled="!canSave"
            >
              {{ submitLabel }}
            </button>
          </div>
          <p
            v-if="validationMessage && !drawing"
            class="t-error"
            role="alert"
            data-testid="validation-error"
          >
            {{ validationMessage }}
          </p>
          <p
            v-if="submitError"
            class="t-error"
            role="alert"
            data-testid="submit-error"
          >
            {{ submitError }}
          </p>
        </div>
      </form>
    </template>
  </main>
</template>
