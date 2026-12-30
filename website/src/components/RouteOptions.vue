<script setup lang="ts">
import { ref } from 'vue'
import { ROUTE_MODES, type RouteMode } from '../api/authoring/types'
import { SIMPLIFY_TOLERANCE_M } from '../routeGeometry'
import { SECONDARY_BUTTON_CLASS } from './buttonStyles'
import { CHECKBOX_CLASS, FIELD_INPUT_CLASS, FIELD_LABEL_CLASS, FIELD_TEXTAREA_CLASS } from './fieldStyles'

const props = defineProps<{
  geometryLocked: boolean
  importError: string
  importNote: string
  simplifyNote: string
  pointsLabel: string
  // Reads a line into the draft; false when it could not be read.
  importLine: (text: string, fileName?: string) => boolean
}>()

const mode = defineModel<RouteMode>('mode', { required: true })
const bidirectional = defineModel<boolean>('bidirectional', { required: true })
const description = defineModel<string>('description', { required: true })
const simplifyOnSave = defineModel<boolean>('simplifyOnSave', { required: true })

const pastedGeoJson = ref('')

async function handleFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  props.importLine(await file.text(), file.name)
  // Cleared so choosing the same file again, after fixing it, fires change.
  input.value = ''
}

function handlePaste(): void {
  if (props.importLine(pastedGeoJson.value)) pastedGeoJson.value = ''
}
</script>

<template>
  <div class="flex flex-col gap-4">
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
    <label class="t-small flex items-center gap-2 text-ink">
      <input
        v-model="bidirectional"
        type="checkbox"
        :class="CHECKBOX_CLASS"
        data-testid="route-bidirectional"
      >
      Lines can run it in both directions
    </label>
    <label :class="FIELD_LABEL_CLASS">
      Description (optional)
      <textarea
        v-model="description"
        :class="FIELD_TEXTAREA_CLASS"
        data-testid="route-description"
        rows="3"
      />
    </label>
    <div
      class="flex flex-col gap-3"
      data-testid="import-controls"
    >
      <label :class="FIELD_LABEL_CLASS">
        Import a GeoJSON line
        <input
          :class="[FIELD_INPUT_CLASS, 'w-full leading-[30px] pointer-coarse:leading-[42px] file:mr-2 file:cursor-pointer file:border-0 file:bg-transparent file:p-0 file:t-action file:text-ink']"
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
          :class="FIELD_TEXTAREA_CLASS"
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
        class="t-small text-error"
        role="alert"
        data-testid="import-error"
      >
        {{ importError }}
      </p>
      <p
        v-else-if="importNote"
        class="t-small text-ink-muted"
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
      <label class="t-small flex items-start gap-2 text-ink">
        <input
          v-model="simplifyOnSave"
          type="checkbox"
          :class="[CHECKBOX_CLASS, 'mt-0.5 shrink-0']"
          data-testid="simplify-on-save"
        >
        Simplify on save: drop points within {{ SIMPLIFY_TOLERANCE_M }} m of a straight run
      </label>
      <p class="t-small pl-6 text-ink-muted">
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
      class="t-small text-ink-muted"
      data-testid="physics-note"
    >
      Run times assume a straight, level route, so they will be optimistic on curves and hills.
    </p>
  </div>
</template>
