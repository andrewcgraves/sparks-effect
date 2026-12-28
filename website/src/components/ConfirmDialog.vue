<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useConfirmHost } from '../composables/useConfirm'
import { FIELD_INPUT_CLASS, FIELD_LABEL_CLASS, FIELD_TEXTAREA_CLASS } from './fieldStyles'
import { DESTRUCTIVE_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from './buttonStyles'

const { pending, note, settle } = useConfirmHost()

const dialog = ref<HTMLDialogElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)
const noteField = ref<HTMLTextAreaElement | null>(null)
const emailField = ref<HTMLInputElement | null>(null)

// Only the shape the API would refuse outright: whether the address belongs to
// anyone is the API's to know, and it never says.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+$/

const awaitingEmail = computed(() => !!pending.value?.emailLabel && !EMAIL_SHAPE.test(note.value.trim()))

function confirmIfReady(): void {
  if (!awaitingEmail.value) settle(true)
}

watch(pending, (now, before) => {
  const el = dialog.value
  if (!el) return
  if (now) {
    if (!el.open) el.showModal()
    // Whatever is asked must be chosen deliberately, so Enter on open lands on
    // the safe choice, or in the note, where Enter only starts a new line. An
    // address is typed before anything can be chosen, so it takes focus too.
    ;(noteField.value ?? emailField.value ?? cancelButton.value)?.focus()
    return
  }
  if (el.open) el.close()
  before?.returnFocus?.focus()
}, { flush: 'post' })

// A modal <dialog> makes the page inert in browsers, but Tab can still leave
// for the browser's own chrome; this keeps it cycling through the dialog.
function trapTab(event: KeyboardEvent): void {
  const focusable = [...(dialog.value?.querySelectorAll<HTMLElement>('textarea, input, button:not([disabled])') ?? [])]
  if (focusable.length === 0) return
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

// Escape is handled here rather than left to the dialog's native cancel so the
// answer and the close happen together, in every browser and in tests.
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    settle(false)
  } else if (event.key === 'Tab') {
    trapTab(event)
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="m-auto w-[min(440px,calc(100vw-32px))] rounded-(--radius-card) border border-border bg-white p-6 text-ink max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none shadow-(--shadow-panel) backdrop:bg-ink/40"
    aria-labelledby="confirm-dialog-title"
    aria-describedby="confirm-dialog-body"
    data-testid="confirm-dialog"
    @keydown="onKeydown"
    @cancel.prevent="settle(false)"
    @close="settle(false)"
  >
    <template v-if="pending">
      <h2
        id="confirm-dialog-title"
        class="t-title text-ink"
      >
        {{ pending.title }}
      </h2>
      <p
        id="confirm-dialog-body"
        class="t-body mt-3 text-ink-muted"
      >
        {{ pending.body }}
      </p>
      <label
        v-if="pending.noteLabel"
        :class="['mt-4', FIELD_LABEL_CLASS]"
      >
        {{ pending.noteLabel }}
        <textarea
          ref="noteField"
          v-model="note"
          rows="3"
          :class="FIELD_TEXTAREA_CLASS"
          data-testid="confirm-dialog-note"
        />
      </label>
      <label
        v-else-if="pending.emailLabel"
        :class="['mt-4', FIELD_LABEL_CLASS]"
      >
        {{ pending.emailLabel }}
        <input
          ref="emailField"
          v-model="note"
          type="email"
          autocomplete="email"
          required
          :class="FIELD_INPUT_CLASS"
          data-testid="confirm-dialog-email"
          @keydown.enter.prevent="confirmIfReady"
        >
      </label>
      <div class="mt-5 flex flex-wrap justify-end gap-3">
        <button
          ref="cancelButton"
          type="button"
          :class="SECONDARY_BUTTON_CLASS"
          data-testid="confirm-dialog-cancel"
          @click="settle(false)"
        >
          {{ pending.cancelLabel ?? 'Cancel' }}
        </button>
        <button
          type="button"
          :class="pending.destructive ? DESTRUCTIVE_BUTTON_CLASS : PRIMARY_BUTTON_CLASS"
          data-testid="confirm-dialog-confirm"
          :disabled="awaitingEmail"
          @click="confirmIfReady"
        >
          {{ pending.confirmLabel }}
        </button>
      </div>
    </template>
  </dialog>
</template>
