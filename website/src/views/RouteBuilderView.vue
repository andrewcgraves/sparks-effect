<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import { useIsPhone } from '../composables/useIsPhone'
import { usePageTitle } from '../composables/usePageTitle'
import { useRouteDeletion } from '../composables/useDeletion'
import { useRouteDraft } from '../composables/useRouteDraft'
import { useSuggestedRouteName } from '../composables/useSuggestedRouteName'
import { railOverlayModule } from '../composables/useRailOverlay'
import { routeSketchModule } from '../composables/useRouteSketch'
import { useRouteEditor, type EditorMode } from '../composables/useRouteEditor'
import { routeBoundsCorners } from '../composables/useRouteLayer'
import { useToast } from '../composables/useToast'
import type { GeocodingSuggestion } from '../api/geocoding'
import BreadcrumbTrail from '../components/BreadcrumbTrail.vue'
import DeleteMenu from '../components/DeleteMenu.vue'
import MapView from '../components/MapView.vue'
import Notice from '../components/Notice.vue'
import PageSkeleton from '../components/PageSkeleton.vue'
import PhoneMapPage from '../components/PhoneMapPage.vue'
import RouteDrawStatus from '../components/RouteDrawStatus.vue'
import RouteOptions from '../components/RouteOptions.vue'
import RouteStarter from '../components/RouteStarter.vue'
import RouteSummary from '../components/RouteSummary.vue'
import SegmentedControl from '../components/SegmentedControl.vue'
import StatusDot from '../components/StatusDot.vue'
import { PLACEMENT_TOGGLE_CLASS, PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../components/buttonStyles'
import { AUTHORING_CRUMB, type Crumb } from '../components/crumbs'
import { FIELD_LABEL_CLASS } from '../components/fieldStyles'
import { mapFitPadding, type FitPadding } from '../components/mapFitPadding'
import type { PhoneMapTab } from '../components/phoneMapTabs'
import type { RouteStart } from '../components/routeStarts'
import { TILE_CLASS, TILE_HEADING_CLASS } from '../components/tileStyles'
import { TOOLTIP_PANEL_CLASS } from '../components/tooltip'
import {
  ROUTE_ADJUST_CUE,
  ROUTE_ADJUST_TOUCH_CUE,
  ROUTE_CONTINUE_CUE,
  ROUTE_CROWDED_CUE,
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

const railOverlay = railOverlayModule(undefined, () => editor.hovered.value?.name)
// The map is the editor: terra-draw draws the shape through the editor
// module, so MapView gets no routes of its own and only what to frame.
const editor = useRouteEditor({
  coordinates,
  setCoordinates,
  readOnly: () => geometryLocked.value,
  overlay: railOverlay,
})
const { mode: editorMode, drawing, following, railAvailable, lastSnap, loadFailed, canUndo, hovered, spans, pointsCrowded } = editor
const mapModules = [
  railOverlay,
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

const isPhone = useIsPhone()
const PHONE_TABS: PhoneMapTab[] = [
  { key: 'route', label: 'Route' },
  { key: 'options', label: 'Options' },
]
const tab = ref('route')

const DRAW_MODES: readonly EditorMode[] = ['easy', 'advanced']
function drawModeLabel(value: EditorMode): string {
  return value === 'easy' ? 'Follow railways' : 'Advanced'
}
const drawMode = computed({ get: () => editorMode.value, set: (value) => editor.setMode(value) })

const hint = computed(() => {
  if (editorMode.value === 'advanced') {
    if (drawing.value) return touch ? ROUTE_FREE_TOUCH_CUE : ROUTE_FREE_CUE
    if (pointsCrowded.value) return ROUTE_CROWDED_CUE
    return touch ? ROUTE_ADJUST_TOUCH_CUE : ROUTE_ADJUST_CUE
  }
  const cue = pointCount.value === 0 ? ROUTE_START_CUE : ROUTE_CONTINUE_CUE
  return cue.replace('Click', press)
})

const HOVER_STATE = { existing: '', construction: 'Under construction', proposed: 'Proposed' } as const

const mapPanel = ref<HTMLElement | null>(null)
const card = ref<HTMLElement | null>(null)

function covered(): Partial<FitPadding> {
  return card.value ? { left: card.value.offsetLeft + card.value.offsetWidth } : {}
}

function showWholeRoute(): void {
  editor.showRoute(mapFitPadding(mapPanel.value?.clientWidth ?? 0, mapPanel.value?.clientHeight ?? 0, covered()))
}

function goTo(place: GeocodingSuggestion): void {
  // Puts a phone's keyboard away, which is over the place just asked for.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  editor.showPlace([place.lng, place.lat], 12.5, covered().left)
}

// A phone shows less ground at a zoom than a laptop does.
const START_ZOOM_PHONE = -0.8
function showStart({ center, zoom }: RouteStart): void {
  editor.showPlace(center, isPhone.value ? zoom + START_ZOOM_PHONE : zoom, covered().left)
}

const snapNote = computed(() => {
  const snap = lastSnap.value
  if (!snap) return ''
  if (snap.kind === 'snapped') return snap.label
  return snap.kind === 'free' && editorMode.value === 'advanced' ? 'Placed a free point.' : ''
})

const railFailedNote = computed(() => {
  if (editorMode.value !== 'easy' || !loadFailed.value) return null
  return loadFailed.value === 'click'
    ? "Couldn't load railway data, so that point wasn't added."
    : "Couldn't load railway data."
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
  // After a phone's panel has grown and taken some of the map.
  if (editorMode.value === 'easy') void nextTick(showWholeRoute)
}

// Clearing is asking to draw again, whether or not the last one was finished.
function startOver(): void {
  editor.clear()
  editor.start()
}

function drawByHand(): void {
  editor.setMode('advanced')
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
function importLine(text: string, fileName?: string): boolean {
  const imported = importGeoJson(text, fileName)
  if (imported) editor.finish()
  return imported
}

const pointsLabel = computed(() => `${pointCount.value.toLocaleString('en-US')} ${pointCount.value === 1 ? 'point' : 'points'}`)

// A shape that is ready to save says what
// it is waiting for rather than leaving the button off without a reason.
const nameMissing = computed(() => !props.slug && pointCount.value >= 2 && !name.value.trim())

const saveStatus = computed<{ label: string; tone: 'quiet' | 'caution' | 'busy' | 'error' }>(() => {
  if (submitting.value) return { label: props.slug ? 'Saving…' : 'Creating…', tone: 'busy' }
  if (submitError.value) return { label: "Couldn't save", tone: 'error' }
  if (nameMissing.value) return { label: 'Name this route to create it', tone: 'caution' }
  if (hasChanges.value) return { label: props.slug ? 'Unsaved changes' : 'Not created yet', tone: 'caution' }
  return { label: editing.value ? 'Saved' : 'Nothing here yet', tone: 'quiet' }
})

const saved = computed(() => Boolean(editing.value) && !hasChanges.value && !submitting.value)
const lineTo = computed(() => ({ path: '/authoring/services/new', query: { route: editing.value?.slug } }))
const drawLabel = computed(() => (pointCount.value === 0 ? 'Draw' : 'Draw more'))

const mapProps = {
  label: 'Route editor map',
  flush: true,
  terrain: true,
  loading: false,
  isochroneData: null,
  routes: [],
  stations: [],
  modules: mapModules,
  hideIsochroneLegend: true,
}

const optionProps = computed(() => ({
  geometryLocked: geometryLocked.value,
  importError: importError.value,
  importNote: importNote.value,
  simplifyNote: simplifyNote.value,
  pointsLabel: pointsLabel.value,
  importLine,
}))

// Like the cue on every other map, up while a click does something.
const statusShown = computed(
  () => !geometryLocked.value && (drawing.value || following.value || (editorMode.value === 'advanced' && pointCount.value > 0)),
)
const statusProps = computed(() => ({
  following: following.value,
  loading: editor.loading.value,
  railAvailable,
  failureNote: railFailedNote.value,
  missNote: noRailway.value && drawing.value ? noRailwayNote.value : null,
  hint: hint.value,
  snapNote: snapNote.value,
}))
const CUE_CLASS =
  't-small absolute z-2 mr-16 rounded-(--radius-field) bg-white/92 px-3 py-2 shadow-(--shadow-panel)'
const PHONE_BUTTON_CLASS = 'inline-flex min-h-11 flex-1 items-center justify-center whitespace-nowrap'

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
  <main
    class="relative"
    :class="isPhone ? 'flex-1' : 'h-[calc(100svh-var(--header-height))] min-h-[36rem] overflow-hidden'"
  >
    <div
      v-if="editNotFound || editLoadFailed"
      class="p-(--page-padding)"
    >
      <BreadcrumbTrail :items="trail" />
      <h1 class="t-page-title mt-4 text-ink">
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

    <form
      v-else-if="isPhone"
      data-testid="route-panel"
      @submit.prevent="submit"
    >
      <PhoneMapPage
        v-model:tab="tab"
        :title="name.trim() || (slug ? 'Edit route' : 'New route')"
        :tabs="PHONE_TABS"
        :pick-armed="drawing"
      >
        <template #map>
          <div
            ref="mapPanel"
            class="absolute inset-0"
            data-testid="map-panel"
          >
            <MapView
              v-bind="mapProps"
              :fit-to="fitCorners"
              :placement-armed="drawing"
            >
              <template #attribution>
                <RouterLink to="/attribution">
                  Map credits
                </RouterLink>
              </template>
            </MapView>
            <RouteDrawStatus
              v-if="statusShown"
              :class="[CUE_CLASS, 'top-3 left-3']"
              v-bind="statusProps"
              @retry="editor.retry()"
              @undo="editor.undo()"
              @draw-by-hand="drawByHand"
            />
          </div>
        </template>

        <template #panel-route>
          <div
            v-show="pointCount > 0 || hasChanges || editing"
            class="flex flex-col gap-2"
            data-testid="save-bar"
          >
            <div class="flex gap-2">
              <template v-if="drawing && !geometryLocked">
                <button
                  type="button"
                  :class="[SECONDARY_BUTTON_CLASS, PHONE_BUTTON_CLASS]"
                  data-testid="route-undo"
                  :disabled="!canUndo"
                  @click="editor.undo()"
                >
                  Undo
                </button>
                <button
                  type="button"
                  :class="[SECONDARY_BUTTON_CLASS, PHONE_BUTTON_CLASS]"
                  data-testid="clear-route"
                  :disabled="pointCount === 0"
                  @click="startOver"
                >
                  Clear
                </button>
                <button
                  type="button"
                  :class="[PRIMARY_BUTTON_CLASS, PHONE_BUTTON_CLASS]"
                  data-testid="toggle-draw"
                  :disabled="pointCount < 2"
                  @click="toggleDrawing"
                >
                  Done
                </button>
              </template>
              <template v-else>
                <button
                  v-if="!geometryLocked"
                  type="button"
                  :class="[SECONDARY_BUTTON_CLASS, PHONE_BUTTON_CLASS]"
                  data-testid="toggle-draw"
                  @click="toggleDrawing"
                >
                  {{ drawLabel }}
                </button>
                <RouterLink
                  v-if="saved"
                  :to="lineTo"
                  :class="[PRIMARY_BUTTON_CLASS, PHONE_BUTTON_CLASS]"
                  data-testid="build-line"
                >
                  Build a line
                </RouterLink>
                <button
                  v-else
                  type="submit"
                  :class="[PRIMARY_BUTTON_CLASS, PHONE_BUTTON_CLASS]"
                  data-testid="submit"
                  :disabled="!canSave"
                >
                  {{ submitLabel }}
                </button>
              </template>
            </div>
            <p
              v-if="!drawing"
              class="t-small flex items-center gap-2 text-ink"
              role="status"
              data-testid="save-status"
            >
              <StatusDot :tone="saveStatus.tone" />
              {{ saveStatus.label }}
            </p>
            <p
              v-if="validationMessage && !drawing"
              class="t-small text-error"
              role="alert"
              data-testid="validation-error"
            >
              {{ validationMessage }}
            </p>
            <p
              v-if="submitError"
              class="t-small text-error"
              role="alert"
              data-testid="submit-error"
            >
              {{ submitError }}
            </p>
          </div>

          <div :class="[TILE_CLASS, 'flex flex-col gap-4']">
            <Notice
              v-if="geometryLocked"
              tone="caution"
              size="inline"
              data-testid="geometry-locked"
            >
              {{ geometryLockMessage }}
            </Notice>

            <RouteStarter
              v-if="pointCount === 0 && !geometryLocked"
              @select="goTo"
              @start="showStart"
            />
            <RouteSummary
              v-else
              v-model:name="name"
              :point-count="pointCount"
              :length-m="lengthM"
              :followed-names="followedNames"
              :straight-count="straightCount"
              @show-all="showWholeRoute"
              @name-blur="touchName"
            />

            <div
              v-if="railAvailable && !geometryLocked"
              class="flex flex-col gap-1"
            >
              <span :class="FIELD_LABEL_CLASS">How to draw</span>
              <SegmentedControl
                v-model="drawMode"
                class="self-start"
                :options="DRAW_MODES"
                :format-option="drawModeLabel"
                label="How to draw"
                name="editor-mode"
                testid="editor-mode"
              />
            </div>
          </div>
        </template>

        <template #panel-options>
          <div class="flex items-center justify-between gap-4">
            <BreadcrumbTrail :items="trail" />
            <DeleteMenu
              v-if="editing"
              noun="route"
              :deleting="deleting"
              @delete="confirmAndDelete(editing)"
            />
          </div>
          <RouteOptions
            v-model:mode="mode"
            v-model:bidirectional="bidirectional"
            v-model:description="description"
            v-model:simplify-on-save="simplifyOnSave"
            :class="TILE_CLASS"
            v-bind="optionProps"
          />
        </template>
      </PhoneMapPage>
    </form>

    <template v-else>
      <!-- A Shift-click places a free point; left to itself the browser would
           also select the card's text up to it. -->
      <div
        ref="mapPanel"
        class="absolute inset-0"
        data-testid="map-panel"
        @mouseleave="hovered = null"
        @mousedown.shift.prevent
      >
        <MapView
          v-bind="mapProps"
          zoom-control
          :covered="covered"
          :fit-to="fitCorners"
          :placement-armed="drawing"
        >
          <template #attribution>
            <RouterLink to="/attribution">
              Map credits
            </RouterLink>
          </template>
        </MapView>

        <!-- What a click would follow, beside the pointer that would click it. -->
        <div
          v-if="hovered && drawing && !following && !touch"
          :class="[TOOLTIP_PANEL_CLASS, 't-small pointer-events-none absolute z-2 flex max-w-64 items-center gap-2 text-ink']"
          :style="{ left: `${hovered.x + 16}px`, top: `${hovered.y + 16}px` }"
          aria-hidden="true"
          data-testid="rail-hover"
        >
          <span class="truncate">{{ hovered.name ?? 'Unnamed railway' }}</span>
          <span
            v-if="HOVER_STATE[hovered.state]"
            class="shrink-0 text-ink-muted"
          >{{ HOVER_STATE[hovered.state] }}</span>
        </div>

        <RouteDrawStatus
          v-if="statusShown"
          :class="[CUE_CLASS, 'top-2.5 left-[380px]']"
          v-bind="statusProps"
          @retry="editor.retry()"
          @undo="editor.undo()"
          @draw-by-hand="drawByHand"
        />
      </div>

      <!-- As far from the map's corner as the map's own buttons are from theirs. -->
      <form
        ref="card"
        :class="[TILE_CLASS, 'absolute top-2.5 left-2.5 z-3 flex max-h-[calc(100%-1.25rem)] w-[360px] flex-col gap-4 shadow-(--shadow-panel)']"
        data-testid="route-panel"
        @submit.prevent="submit"
      >
        <!-- The scroller, since a fieldset does not shrink to scroll its own. -->
        <div class="-m-1 min-h-0 overflow-y-auto overscroll-contain p-1">
          <fieldset
            class="flex min-w-0 flex-col gap-4"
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

            <h1 :class="pointCount === 0 ? TILE_HEADING_CLASS : 'sr-only'">
              {{ slug ? 'Edit route' : 'New route' }}
            </h1>

            <template v-if="pointCount === 0">
              <p class="t-body -mt-2 text-ink-muted">
                {{ press }} a railway on the map, then {{ press.toLowerCase() }} where you want to go. Your route follows the railway between them.
              </p>
              <RouteStarter
                @select="goTo"
                @start="showStart"
              />
            </template>
            <RouteSummary
              v-else
              v-model:name="name"
              :point-count="pointCount"
              :length-m="lengthM"
              :followed-names="followedNames"
              :straight-count="straightCount"
              @show-all="showWholeRoute"
              @name-blur="touchName"
            />

            <Notice
              v-if="geometryLocked"
              tone="caution"
              size="inline"
              data-testid="geometry-locked"
            >
              {{ geometryLockMessage }}
            </Notice>

            <template v-else>
              <div
                v-if="railAvailable"
                class="flex flex-col gap-1"
              >
                <span :class="FIELD_LABEL_CLASS">How to draw</span>
                <SegmentedControl
                  v-model="drawMode"
                  class="self-start"
                  :options="DRAW_MODES"
                  :format-option="drawModeLabel"
                  label="How to draw"
                  name="editor-mode"
                  testid="editor-mode"
                />
              </div>
              <div
                v-if="pointCount > 0 || !drawing"
                class="grid grid-cols-2 gap-2"
              >
                <button
                  v-if="!drawing || pointCount >= 2"
                  type="button"
                  :class="[PLACEMENT_TOGGLE_CLASS, 'col-span-2']"
                  data-testid="toggle-draw"
                  :aria-pressed="drawing"
                  @click="toggleDrawing"
                >
                  {{ drawing ? 'Done drawing' : drawLabel }}
                </button>
                <button
                  type="button"
                  :class="SECONDARY_BUTTON_CLASS"
                  data-testid="route-undo"
                  aria-keyshortcuts="Control+Z Meta+Z"
                  :disabled="!canUndo"
                  @click="editor.undo()"
                >
                  Undo
                </button>
                <button
                  type="button"
                  :class="SECONDARY_BUTTON_CLASS"
                  data-testid="clear-route"
                  :disabled="pointCount === 0"
                  @click="startOver"
                >
                  Clear
                </button>
              </div>
            </template>

            <details
              :open="importNote !== '' || importError !== '' || undefined"
              data-testid="route-options"
            >
              <summary class="t-small cursor-pointer text-ink-muted hover:text-ink">
                {{ pointCount === 0 ? 'Import a line or set options' : 'Options' }}
              </summary>
              <RouteOptions
                v-model:mode="mode"
                v-model:bidirectional="bidirectional"
                v-model:description="description"
                v-model:simplify-on-save="simplifyOnSave"
                class="mt-3"
                v-bind="optionProps"
              />
            </details>
          </fieldset>
        </div>

        <div
          v-show="pointCount > 0 || hasChanges || editing"
          class="flex shrink-0 flex-col gap-2 border-t border-border pt-4"
          data-testid="save-bar"
        >
          <div class="flex items-center justify-between gap-3">
            <p
              class="t-small flex items-center gap-2 text-ink"
              role="status"
              data-testid="save-status"
            >
              <StatusDot :tone="saveStatus.tone" />
              {{ saveStatus.label }}
            </p>
            <!-- A saved route is the start of a line, so that is what comes next. -->
            <RouterLink
              v-if="saved"
              :to="lineTo"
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
            class="t-small text-error"
            role="alert"
            data-testid="validation-error"
          >
            {{ validationMessage }}
          </p>
          <p
            v-if="submitError"
            class="t-small text-error"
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
