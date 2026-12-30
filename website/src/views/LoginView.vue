<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { SESSION_EXPIRED_FAULT } from '../api/authoringFault'
import { signInFault } from '../api/signInFault'
import { safeRedirect } from '../auth/safeRedirect'
import { PRIMARY_BUTTON_CLASS } from '../components/buttonStyles'
import PageHeader from '../components/PageHeader.vue'
import { TILE_CLASS } from '../components/tileStyles'

const error = ref('')
const leaving = ref(false)

const auth = useAuthStore()
const route = useRoute()

// The expiry notice explains this one visit; a later, unrelated visit to sign
// in should not still be told its session expired.
onBeforeUnmount(() => { auth.sessionExpired = false })

async function signIn(): Promise<void> {
  leaving.value = true
  error.value = ''
  try {
    await auth.beginSignIn(safeRedirect(route.query.redirect))
  } catch (err: unknown) {
    error.value = signInFault(err)
  } finally {
    // Also on the way out: a browser that keeps this page and shows it again
    // on Back would otherwise show a button that no longer works.
    leaving.value = false
  }
}
</script>

<template>
  <main class="flex-1 p-(--page-padding)">
    <div class="mx-auto flex max-w-[360px] flex-col gap-2">
      <PageHeader
        title="Sign in"
        subtitle="Invite-only · accounts are provisioned by an admin"
      />

      <p
        v-if="auth.sessionExpired"
        class="t-small text-error mt-4"
        role="status"
        data-testid="session-expired"
      >
        {{ SESSION_EXPIRED_FAULT }}
      </p>

      <div :class="[TILE_CLASS, 'mt-6 flex flex-col gap-4']">
        <p class="t-small text-ink-muted">
          You'll sign in on a separate page, run for us by WorkOS, and come back here.
        </p>
        <button
          type="button"
          :class="PRIMARY_BUTTON_CLASS"
          data-testid="sign-in"
          :disabled="leaving"
          @click="signIn"
        >
          Sign in
        </button>
        <p
          v-if="error"
          class="t-small text-error"
          role="alert"
          data-testid="login-error"
        >
          {{ error }}
        </p>
      </div>
    </div>
  </main>
</template>
