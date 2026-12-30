<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { refusedSessionLogoutUrl, SIGN_IN_FAILED_FAULT, signInFault } from '../api/signInFault'
import { SIGNED_IN_HOME, safeRedirect } from '../auth/safeRedirect'
import { readSignInCallback, SIGN_IN_CALLBACK_PATH, takeSignInAttempt } from '../auth/signInAttempt'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../components/buttonStyles'
import PageHeader from '../components/PageHeader.vue'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const fault = ref('')
const logoutUrl = ref<string | null>(null)
const returnTo = ref(SIGNED_IN_HOME)

async function attempt(signIn: () => Promise<void>): Promise<void> {
  fault.value = ''
  logoutUrl.value = null
  try {
    await signIn()
  } catch (err: unknown) {
    logoutUrl.value = refusedSessionLogoutUrl(err)
    fault.value = signInFault(err)
  }
}

function startAgain(): Promise<void> {
  return attempt(() => auth.beginSignIn(returnTo.value))
}

onMounted(async () => {
  const stored = takeSignInAttempt()
  const callback = readSignInCallback(route.query, stored)
  returnTo.value = stored?.returnTo ?? SIGNED_IN_HOME
  // Out of the address bar and the history before anything can fail and
  // report the page it was on.
  await router.replace({ path: SIGN_IN_CALLBACK_PATH, query: {} })

  if (callback.kind === 'restart') {
    await startAgain()
  } else if (callback.kind === 'failed') {
    fault.value = SIGN_IN_FAILED_FAULT
  } else {
    await attempt(async () => {
      await auth.completeSignIn(callback.code, callback.codeVerifier)
      await router.replace(safeRedirect(callback.returnTo))
    })
  }
})
</script>

<template>
  <main class="flex-1 p-(--page-padding)">
    <div class="mx-auto flex max-w-[360px] flex-col gap-2">
      <PageHeader :title="fault ? 'Sign-in failed' : 'Signing in'" />

      <p
        v-if="!fault"
        class="t-small text-ink-muted mt-4"
        role="status"
        data-testid="signing-in"
      >
        One moment…
      </p>

      <template v-else>
        <p
          class="t-small text-error mt-4"
          role="alert"
          data-testid="sign-in-error"
        >
          {{ fault }}
        </p>
        <div class="mt-4 flex flex-wrap gap-3">
          <a
            v-if="logoutUrl"
            :href="logoutUrl"
            :class="PRIMARY_BUTTON_CLASS"
            data-testid="other-address"
          >
            Use a different address
          </a>
          <button
            type="button"
            :class="logoutUrl ? SECONDARY_BUTTON_CLASS : PRIMARY_BUTTON_CLASS"
            data-testid="try-again"
            @click="startAgain"
          >
            Try again
          </button>
        </div>
      </template>
    </div>
  </main>
</template>
