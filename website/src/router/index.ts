import { createRouter, createWebHistory, START_LOCATION, type Router } from 'vue-router'
import CoverPage from '../views/CoverPage.vue'
import NotFoundView from '../views/NotFoundView.vue'
import { trackPageView } from '../analytics/index'
import { redactPath } from '../analytics/redact'
import { SIGN_IN_CALLBACK_PATH } from '../auth/signInAttempt'
import { formatPageTitle } from '../share/pageTitle'
import { useAuthStore } from '../stores/auth'

declare module 'vue-router' {
  interface RouteMeta {
    requiresAuth?: boolean
    requiresAdmin?: boolean
    title?: string
    // false leaves off the site header, footer and skip link, for a page
    // another site frames.
    chrome?: boolean
    // A page built around a map or a table takes the wide column.
    wide?: boolean
  }
}

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    if (to.hash) return { el: to.hash }
    // A plot writes its query to the URL on the same path; jumping to the top
    // there would scroll the map away from under the visitor.
    if (to.path !== from.path) return { top: 0 }
    return false
  },
  routes: [
    {
      path: '/',
      name: 'cover',
      component: CoverPage,
    },
    {
      path: '/scenario/:slug',
      name: 'scenario',
      component: () => import('../views/ScenarioView.vue'),
      props: true,
      meta: { wide: true, title: 'Network' },
    },
    {
      path: '/how-it-works',
      name: 'how-it-works',
      component: () => import('../views/HowItWorksView.vue'),
      meta: { title: 'How it works' },
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('../views/LoginView.vue'),
      meta: { title: 'Sign in' },
    },
    // Registered with WorkOS as the redirect and "Initiate login" URI, so the
    // path changes there too (sparks-effect-api README, "Signing in").
    {
      path: SIGN_IN_CALLBACK_PATH,
      name: 'auth-callback',
      component: () => import('../views/AuthCallbackView.vue'),
      meta: { title: 'Signing in' },
    },
    // Invite and reset links sent before sign-in moved to WorkOS. The token in
    // one goes no further than here.
    {
      path: '/welcome/:token',
      redirect: { path: '/login', query: {} },
    },
    {
      path: '/set-password',
      redirect: { path: '/login', query: {} },
    },
    {
      path: '/authoring',
      name: 'authoring',
      component: () => import('../views/AuthoringView.vue'),
      meta: { requiresAuth: true, title: 'My authoring' },
    },
    {
      path: '/account',
      name: 'account',
      component: () => import('../views/AccountView.vue'),
      meta: { requiresAuth: true, title: 'Account' },
    },
    {
      path: '/authoring/services/new',
      name: 'new-service',
      component: () => import('../views/ServiceAuthoringView.vue'),
      meta: { wide: true, requiresAuth: true, title: 'New line' },
    },
    {
      path: '/authoring/scenarios/new',
      name: 'new-scenario',
      component: () => import('../views/ScenarioBuilderView.vue'),
      meta: { requiresAuth: true, title: 'New network' },
    },
    {
      path: '/authoring/services/:slug/edit',
      name: 'edit-service',
      component: () => import('../views/ServiceAuthoringView.vue'),
      props: true,
      meta: { wide: true, requiresAuth: true, title: 'Edit line' },
    },
    {
      path: '/authoring/scenarios/:slug/edit',
      name: 'edit-scenario',
      component: () => import('../views/ScenarioBuilderView.vue'),
      props: true,
      meta: { requiresAuth: true, title: 'Edit network' },
    },
    {
      path: '/authoring/services/:slug',
      name: 'service-detail',
      component: () => import('../views/AuthoredServiceView.vue'),
      props: true,
      meta: { wide: true, requiresAuth: true, title: 'My line' },
    },
    {
      path: '/authoring/scenarios/:slug',
      name: 'scenario-detail',
      component: () => import('../views/AuthoredScenarioView.vue'),
      props: true,
      meta: { wide: true, requiresAuth: true, title: 'My network' },
    },
    // A route has no page of its own apart from its editor, so the slug
    // path opens the builder directly.
    {
      path: '/authoring/routes/new',
      name: 'new-route',
      component: () => import('../views/RouteBuilderView.vue'),
      meta: { wide: true, requiresAuth: true, title: 'New route' },
    },
    {
      path: '/authoring/routes/:slug',
      name: 'edit-route',
      component: () => import('../views/RouteBuilderView.vue'),
      props: true,
      meta: { wide: true, requiresAuth: true, title: 'Edit route' },
    },
    {
      path: '/admin',
      name: 'admin',
      component: () => import('../views/AdminView.vue'),
      meta: { wide: true, requiresAuth: true, requiresAdmin: true, title: 'Admin' },
    },
    // A publication, which anyone may read. The owner's draft stays behind
    // sign-in at /authoring/services/:slug (ADR-0005 in sparks-effect-api).
    {
      path: '/services/:slug',
      name: 'published-service',
      component: () => import('../views/PublishedServiceView.vue'),
      props: true,
      meta: { wide: true, title: 'Line' },
    },
    {
      path: '/routes/:slug',
      name: 'route',
      component: () => import('../views/RouteView.vue'),
      props: true,
      meta: { wide: true, title: 'Route' },
    },
    {
      path: '/about',
      name: 'about',
      component: () => import('../views/AboutView.vue'),
      meta: { title: 'About' },
    },
    {
      path: '/privacy',
      name: 'privacy',
      component: () => import('../views/PrivacyView.vue'),
      meta: { title: 'Privacy policy' },
    },
    {
      path: '/terms',
      name: 'terms',
      component: () => import('../views/TermsView.vue'),
      meta: { title: 'Terms of use' },
    },
    {
      path: '/attribution',
      name: 'attribution',
      component: () => import('../views/AttributionView.vue'),
      meta: { title: 'Attribution' },
    },
    // Framed by other sites, so these paths and their query are a public
    // contract once pasted into a post: they are not renamed.
    {
      path: '/embed/scenario/:slug',
      name: 'embed-scenario',
      component: () => import('../views/EmbedScenarioView.vue'),
      props: true,
      meta: { title: 'Travel zone map', chrome: false },
    },
    {
      path: '/embed/services/:slug',
      name: 'embed-service',
      component: () => import('../views/EmbedServiceView.vue'),
      props: true,
      meta: { title: 'Travel zone map', chrome: false },
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: NotFoundView,
      meta: { title: 'Page not found' },
    },
  ],
})

router.beforeEach(async (to) => {
  // Only a page these rules are about opens the auth store, which reads the
  // persisted session: an embed, framed by any site, must not.
  if (!to.meta.requiresAuth && !to.meta.requiresAdmin && to.name !== 'login') return
  const auth = useAuthStore()

  if (to.meta.requiresAuth && !auth.isAuthenticated) {
    return { path: '/login', query: { redirect: to.fullPath } }
  }

  // Only a convenience: the API refuses a non-admin on every admin endpoint.
  // After a reload the token is back before /api/auth/me has said whose it is,
  // so this waits for that rather than turning an admin away.
  if (to.meta.requiresAdmin) {
    if (!auth.user) await auth.restoreSession()
    if (!auth.user?.is_admin) return { path: '/' }
  }

  if (to.name === 'login' && auth.isAuthenticated) {
    return { path: '/authoring' }
  }
})

// Sends the user to sign in after their session expired under them, bringing
// them back to the page they were on once they have. Only a page that needs a
// session is left: a public page still works signed out, so a visitor there
// just sees the header switch to "Sign in".
export async function redirectAfterSessionExpiry(target: Router): Promise<void> {
  const current = target.currentRoute.value
  if (!current.meta.requiresAuth) return
  await target.push({ path: '/login', query: { redirect: current.fullPath } })
}

router.afterEach((to, from) => {
  // A query change on the same page — a plotted isochrone written to the URL —
  // is not a new page: it would reset the title the page named itself, and
  // count a page view per plot. The first navigation's `from` is also '/'.
  if (from !== START_LOCATION && to.path === from.path) return
  document.title = formatPageTitle(to.meta.title)
  trackPageView(redactPath(to.path))
})
