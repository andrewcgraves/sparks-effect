# sparks-effect-website

Vue (Vite) frontend for the Sparks Effect isochrone map — visualizing "travel zones" reachable by
walking, biking, transit, and driving with a new rail line as part of the trip, talking to a Go API proxy.

## Branching and releases

This directory is the website's part of the `sparks-effect` monorepo, next to
the API (`../api`) and the worker (`../worker`). One trunk: `main`. Branch from
it, PR into it. Production is promoted in Vercel from an existing build by a
`website/vX.Y.Z` tag — see [`docs/releases.md`](docs/releases.md).

## Prerequisites

- Node.js (version pinned in [`.nvmrc`](.nvmrc); if you use [nvm](https://github.com/nvm-sh/nvm), run `nvm use`)
- `make`

## Getting started

```sh
make run
```

This installs dependencies, builds the app, and serves the production build locally (default:
http://localhost:4173).

For active development with hot module reloading instead, run the dev server:

```sh
make dev
```

## Available commands

| Command      | Description                                       |
| ------------ | -------------------------------------------------- |
| `make install` | Install dependencies                              |
| `make dev`     | Start the Vite dev server with hot module reloading |
| `make test`    | Run unit tests (Vitest)                           |
| `make lint`    | Run ESLint                                        |
| `make build`   | Type-check and build the app for production        |
| `make run`     | Build, then serve the production build locally     |
| `make dev-workflow` | Lint, test, and build — the full non-interactive check (no server started) |
| `make clean`   | Remove `node_modules` and `dist`                    |

Each target installs dependencies automatically if needed, so `make test`, `make lint`, `make build`,
and `make run` all work from a clean checkout. `make dev-workflow` is the target to run for an
end-to-end check (e.g. from an agent or pre-push hook) since it doesn't start a long-running server.

## Styling

The look is the shared theme, [`@andrewcgraves/a-theme`](https://github.com/andrewcgraves/a-theme),
which Agenda Wire uses too. It brings the fonts, colours, radii, text roles and the class strings
for buttons, fields, tabs, badges and cards. The files in `src/components/*Styles.ts` re-export
those class strings, with the few additions this site needs.
[`src/theme.css`](src/theme.css) holds only what is this site's own: the map data colours, the page
width and the `t-page-title` role.

Text uses one of the `t-*` roles (`t-body`, `t-small`, `t-label` and so on), with a separate colour
utility. Colours, radii and shadows use the theme's tokens, e.g. `rounded-(--radius-field)` or
`shadow-(--shadow-panel)`, and `bg-white/92` is the one translucent overlay.
[`src/designScheme.spec.ts`](src/designScheme.spec.ts) enforces this. A raw size, radius, shadow,
weight, tint or hex colour anywhere in `src` fails the test, and so does a role or token name from
before the shared theme. Hex is allowed only in the few files it names, where MapLibre paint or an
SVG fill needs a literal colour.

Pages sit in a 56rem column. A route with `meta: { wide: true }` gets 80rem, for pages built around
a map, a form or a table. To change the look itself, change the shared theme and raise its version
in `package.json`.

## Signing in

People sign in on WorkOS's hosted pages, not here. `/login` has one button. It
makes a state and a PKCE code verifier (`src/auth/signInAttempt.ts`), asks the
API where to go, keeps the attempt in session storage and leaves the site.
WorkOS sends the browser back to `/auth/callback`, which hands the code and the
verifier to the API and gets the session token this site has always used.

`/auth/callback` spends a code only when this browser asked for it. WorkOS also
sends people there on its own account, after an accepted invite or a password
reset, with a code and no state. Those codes are dropped and a new sign-in
begins, which passes straight through because they are already signed in at
WorkOS. So a visit with no attempt stored is normal, not an error.

Signing out ends the session here, then sends the browser to WorkOS to end its
session too, and WorkOS sends it back to the front page. Without that second
step the next sign-in would not ask who it is, so it does not wait on our API
succeeding: the address to go to comes with the session at sign-in and is stored
beside the token. A session that expires by itself leaves WorkOS's alone.

The WorkOS dashboard settings, and how to sign in on your own machine, are in
[the API's README](../api/README.md#signing-in).

## Analytics

Page views come from `<Analytics />` (`@vercel/analytics/vue`, mounted in
`src/App.vue`), which reports one per route change on its own. Our own events go
through `src/analytics/`: the `track*()` helpers hand an `AnalyticsEvent` to
whichever sink is configured — the console in dev, `vercelSink` in production
builds (see `src/main.ts`). `vercelSink` deliberately drops `page_view` so
navigations are not counted twice.

The page WorkOS sends people back to (`/auth/callback`, see
[Signing in](#signing-in)) has a sign-in code and state in its query, and the old
set-password links (`/welcome/:token`, `/set-password?token=`) have a one-time
token. Both page-view paths strip them through `src/analytics/redact.ts`: the
router records the path alone, and `<Analytics />` is given a `beforeSend` that
rewrites the URL the same way.

Collection needs Web Analytics enabled for the project in the Vercel dashboard
(Analytics → Enable), which is what serves `/_vercel/insights/*`.

`package.json`'s `overrides` points `@vercel/analytics`'s optional `vue-router`
peer at our own `vue-router`. Released `@vercel/analytics` (2.0.1) still peers
`vue-router@^4`, and the `npm install` Vercel's build runs refuses the conflict
with ERESOLVE once we are on vue-router 5 (SPA-472). The component only calls
`useRoute()`, which vue-router 5 keeps. Drop the override once a stable
`@vercel/analytics` accepts `^5` (its canaries already do).

An embed sends one `embed_load` event as it opens, carrying only the host of
`document.referrer` (the page framing it), so we can see who embeds us. Embed
views are page views too; filter `/embed/` out when counting visits to the site.

Custom events (`track()`) are a Pro/Enterprise feature. On a Hobby project, set
`VITE_VERCEL_CUSTOM_EVENTS=off` so `vercelSink` stops them locally instead of
posting to an endpoint that will not keep them; page views are unaffected.

## Error reports

Errors go to Grafana Cloud Frontend Observability through the Faro Web SDK
(`src/errorReporting/`, SPA-380), next to the API's error reports. Like
analytics, this only switches on in a production build, and only when
`VITE_FARO_URL` is set. Dev keeps errors in the console.

The SDK is imported after the app mounts, so first render does not wait on it
(SPA-493). Until it starts, reports, uncaught errors and unhandled rejections
are queued and handed to it when it does; if its chunk fails to load, the queue
is dropped.

What is reported:

- any error a Vue component throws (`app.config.errorHandler`), and any uncaught
  error or unhandled rejection (Faro's own instrumentation);
- every 5xx the API answers, from `apiRequest`, tagged with the `trace_id` it
  sent as `X-Trace-Id`. Search the API's reports and the worker's logs for that
  id. A 4xx is an answer, not a fault, and is not reported.

Each report carries the route pattern (`/scenario/:slug`, never the path), the
release (the short commit SHA, `__BUILD_VERSION__`) and an environment.
Staging and production serve one and the same build (`docs/releases.md`), so
the environment is decided in the browser: `production` on `sparks-effect.app`
and `www.sparks-effect.app`, `staging` anywhere else.

Nothing leaves without passing `scrubItem` (`src/errorReporting/scrub.ts`), the
`beforeSend` hook. It walks every string in the item and removes bearer tokens,
the session token held in `sparks-effect.auth`, `token=`, `code=`, `state=` and
`code_verifier=` query values, a `code_verifier` in a quoted request body,
`/welcome/<token>` links and the `/api/auth/tokens/<token>` path. It also blanks
any field whose name contains `password`, `token`, `authorization`, `cookie`,
`secret` or `verifier`. Console capture and
performance timings are off.

### Source maps

Stack traces are de-minified in Grafana from source maps uploaded at build time
by `@grafana/faro-rollup-plugin`. They are built `hidden`, so no bundle points
to one. They are uploaded, then deleted from `dist/` even if the upload failed,
so none is ever served. With the upload variables unset, no source maps are
built at all.

### Configuration

Set in Vercel for the Production environment, which `main` (staging) is built
with as well. Values come from the app's page in Frontend Observability:

| Variable | Where it is used |
|---|---|
| `VITE_FARO_URL` | the collector URL, in the browser |
| `FARO_SOURCEMAP_ENDPOINT` | build only: Settings → Source Maps → Configure source map uploads |
| `FARO_SOURCEMAP_API_KEY` | build only: an access policy token with `sourcemaps:write` |
| `FARO_APP_ID`, `FARO_STACK_ID` | build only: same page |

The collector's host, `https://faro-collector-prod-us-west-0.grafana.net` for
this stack, is in `connect-src` of `vercel.json`'s Content Security Policy.

## Address search

The address box and "use my location" geocode with
[Stadia Maps Geocoding v2](https://docs.stadiamaps.com/geocoding-search-autocomplete/),
called straight from the browser (SPA-369 chose it; Stadia's terms forbid
proxying or caching it). `src/api/geocoding.ts` is the only module that knows
the provider:

- `fetchSuggestions` calls `/autocomplete`, limited to the US and a
  California–Nevada box. Its matches carry no coordinates, so `lookupPlace`
  calls `/place_details` for the one the user picks.
- `reverseGeocode` calls `/reverse` for "use my location". A failure returns
  `null`, and the form keeps the coordinates without a name.
- Any failure (an HTTP error, a 429, the free quota running out, a network
  error or a malformed body) throws `GeocoderUnavailableError`, and the box
  says "Address search is unavailable. Click the map to choose a point."
  instead of "No results found".
- To save credits, the box waits for three characters and 300 ms of quiet,
  and aborts a search the next keystroke supersedes.

Authentication depends on the host:

| Where | How it authenticates |
|---|---|
| `sparks-effect.app`, `dev.sparks-effect.app` | Stadia **domain auth**: list both hosts under the Stadia property's Authentication Configuration. No key ships, and `VITE_STADIA_API_KEY` stays unset in Vercel's Production scope. |
| Vercel previews (`*.vercel.app`) | `VITE_STADIA_API_KEY` in Vercel's **Preview** scope only. That key is public in preview bundles; rotate it if abused. It also switches previews to Stadia tiles. |
| `localhost` | Autocomplete and place details work keyless. Reverse geocoding doesn't, so "use my location" needs `VITE_STADIA_API_KEY` in `.env.local`. |

The geocoder sends `api_key` only when that variable is set. The account is on
Stadia's free, non-commercial plan, which **stops serving** at its monthly
credit cap (autocomplete is 1 credit, place details and reverse are 20 each)
instead of billing overage, so keep a usage alert at about 70% in the Stadia
dashboard. Move to Starter if usage stays near the cap or the site starts
earning money.

Stadia's terms ask for a credit wherever its results are used; the footer's
"Search by Stadia Maps" links to its attribution page, which lists the data
sources. `api.stadiamaps.com` is in the CSP's `connect-src`.

## Route builder

An author draws their own routes at `/authoring/routes/new` and edits them at
`/authoring/routes/<slug>` (`RouteBuilderView.vue`, `useRouteDraft.ts`), against
the API's `/api/me/routes`. The map fills the page, and one card floating over its left side holds
everything else: before there is a route, a place search and a few places to
start; after, its name, length and the railways it follows. What the next click
does is said in the cue every other map uses. Below 48rem it is a phone map page
(`PhoneMapPage.vue`) with a Route and an Options tab, and drawing keeps the panel
short. The mode, direction, description and import are behind Options. A shape is imported
from a `.geojson`/`.json` file or pasted GeoJSON: a bare `LineString`, a
`Feature` holding one, or a `FeatureCollection` holding exactly one
(`normaliseImportedGeoJson` in `src/routeGeometry.ts`). Altitude and consecutive
repeated points are dropped, since the API refuses a zero-length span; a
`MultiLineString` is refused for now with "Only a single line can be imported."

A new route is ready for its first click when the page opens; a saved one waits
for Draw. Its name is filled in from the towns at each end
(`useSuggestedRouteName`) and kept up with the route until the author types one.

**The ground.** Every other map on the site is Positron, grey on purpose so a
travel zone's colour stands out. A route is drawn against the land, so this map
(`terrain` on `MapView`, `src/terrainStyle.ts`) puts the colour back into the
same style: water, woods, parks and peaks, over hill shading from
[Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/). It is
always the OpenFreeMap style, on previews too, since the recolouring is written
against its layer names. A plain scroll zooms it.

**Drawing.** The builder's `MapView` carries three modules of its own (`modules`
prop). `useRailOverlay` draws OSM railways from our own PMTiles, at every zoom,
and lights up the one under the pointer. `useRouteSketch` draws the route.
`useRouteEditor` wraps one terra-draw instance (`terra-draw` 1.37 with
`terra-draw-maplibre-gl-adapter` 1.5), which takes the clicks and draws the line
only while its points can be dragged.

In **easy mode** ("Follow railways") each click snaps to the nearest railway
within 30 px and the railway itself is filled in between clicks:

- From zoom 12 the click snaps on a `RailGraph` of the viewport's z14 tiles.
  Further out it lands on the railway as drawn (`src/rail/seenRail.ts`), and the
  z14 tiles round it are fetched to place it on the track itself.
- `RailGraph.trace` walks between the clicks, within three times the straight
  run. Where the graph has a gap, the z14 tiles along the way are loaded: 4 km
  either side, then 15 km for a span up to 40 km, and none past 120 km.
- From 10 km, unless that found a way within 1.5 times the straight run,
  `TrunkRouter` looks on z11 tiles (z10 past 250 km) out to 30% of the span
  either side, without yards and spurs, and the shorter wins. San Francisco to
  Los Angeles takes a second or two.
- A walk keeps to one network: main line, metro or tram (`railNetwork`). The
  tracks run a few metres apart in places, and no train changes between them.

Where there is no railway the span is drawn straight, dashed and flagged, with
Undo and advanced mode offered. In **advanced mode** a click snaps but appends a
straight span, Shift places a free point, and terra-draw's select mode lets the
author drag a point, pull a midpoint out into a new one, or right-click a point
to remove it. Switching mode keeps the shape.

One point drawn in easy mode after another is the editor's own gesture, not
terra-draw's drawing mode: terra-draw's line-string mode can only start lines of
its own and resets its drawing state when a line it is drawing is rewritten, so
the editor takes the click through the mode's `pointerEvents.leftClick` gate,
snaps it through `snapping.toCustom`, and rewrites one committed feature with
`updateFeatureGeometry`. Escape finishes drawing, as it does stop placement.
**Undo** (or Ctrl+Z / Cmd+Z outside a text field) takes back the last action — an
easy-mode click and the whole span it walked, a drag, a midpoint, a removed
point, an import or a Clear — from a history of the last 50. A route that lines
are built on is shown but cannot be drawn on. terra-draw, its adapter and
`pmtiles` are imported inside the modules' `attach`, so they land in the
builder's chunk and nowhere else.

**Simplify on save.** A traced railway carries a point at every bend and the
API splits physics per span, so a changed shape is simplified on save with
Douglas–Peucker at 10 m (`simplifyRoute` in `src/routeGeometry.ts`); the page
says "N points → M points on save" beforehand under Options, with a checkbox to
turn it off. A rename never re-vertexes a saved shape.

**`VITE_RAIL_TILES_URL`.** The URL of a PMTiles file of OSM railways
(source-layer `rail`, z4–14, `railway=rail|construction|proposed|…` with
`name` and `maxspeed`, OSM way id as the feature id; building and hosting it
is SPA-482). Until then, dev and build default it to a demo file in this
repository, `public/rail/ca-nv.pmtiles` (about 10 MB, z4–14, California and Nevada), set in
`vite.config.ts`. It is built the way SPA-482 describes, with osmium and
tippecanoe, from the OpenStreetMap extracts of 2026-12-21 (ODbL), so it has
existing, under-construction and proposed railways, Brightline West included.
If the site's host does not answer Range requests, `DemoRailSource` reads
the demo whole instead. Delete the file, the default and
`src/rail/demoRail*.ts` when SPA-482 lands. The hosted file is read with HTTP Range requests straight from wherever the
file is hosted, never through the API, so the host must send `Accept-Ranges`
and CORS headers. With no URL at all, as in the unit tests, the overlay is inert, easy mode is not offered, with
"Railway snapping isn't configured here — drawing freely." and advanced mode
works. To try another file locally, serve it from a folder
with CORS, for example:

```sh
npx serve --cors /path/to/folder-holding-canv-rail.pmtiles   # http://localhost:3000
echo 'VITE_RAIL_TILES_URL=http://localhost:3000/canv-rail.pmtiles' >> .env.local
```

Its origin has to be in the CSP's `connect-src` as well (Security headers,
below).

The builder checks the same rules the API does before submitting
(`validateRouteInput` mirrors `route.Validate` field for field), and words the
faults through the same `authoringFault` table, so "The route needs at least
two points." reads identically whether it was caught here or sent back as a
422.

**The in-use rule.** Every stop of a line is a chainage along its route, so
moving a route under its lines would move their stops. A route the API reports
as used by lines (`dependents.services + dependents.user_services > 0`) keeps
its shape: the import controls are disabled with "Used by N lines — the shape
can't change while lines are built on it. Name and details can.", and the body
sent is always the shape as read, never the draft's. The API's own 409
`route_in_use`, on a delete or on a PUT that changes the shape, is
still worded ("Used by 2 lines. Move them to another route first."). A route
whose `dependents` the API did not send reads as "Use unknown" on the authoring
page and leaves the shape editable.

**Telling a route from a line.** My authoring lists routes, lines and networks
in the order they are made, each with its icon (`AuthoredIcon.vue`: a path, the
path with stops, two meeting at a stop), its one-sentence definition from
`src/copy/authoring.ts` and its own "New …" button. A new author's page shows
the three side by side and leads with "Draw a route"; the first route drawn is
then offered its first line.

**The picker and the round trip.** The line editor's route picker lists the
author's own routes under "Your routes" above the curated ones under "Curated
routes", omitting an empty group; one list failing only loses its group, and
the error state appears only when both fail. "Draw a new route" beside the
picker opens the builder with `?return=<the editor's path>`. On a create the
builder goes back to that path with `?route=<slug>` instead of on to the
route's editor; the line editor picks that route once its draft has started
and drops the query, so a reload or a shared link does not pick it again over
whatever was chosen since. Only a path on this site is followed back.

## Legal pages

`/privacy`, `/terms` and `/attribution` (SPA-420) are static Vue views
(`src/views/PrivacyView.vue`, `TermsView.vue`, `AttributionView.vue`) on the
shared `ProsePage` shell, which dates each one. Every page holds an `UPDATED`
constant; bump it whenever that page's copy changes, since the date is the
only thing that tells a reader the text moved. The one address all three ask
people to write to is `CONTACT_EMAIL` in `src/legal/contact.ts`.

`/about` (SPA-525) sits on the same shell: where the name comes from, what the
site is for, who builds and maintains Sparks Effect, Californians for Electric Rail's own description of
itself (quoted word for word from calelectricrail.org/about, so re-check it
there before editing), and their website and Bluesky.

`/how-it-works` sits on the same shell and is dated the same way. It explains
where the numbers come from but leaves every credit to `/attribution`. Its
tour (`src/components/MapTour.vue`) draws a real plot, 90 minutes by Transit
from Little Tokyo on California High-Speed Rail, frozen in
`src/fixtures/tourSample.json` by `make tour-fixture`, through the same layer
modules the network page uses (`splashZoneModules` in
`src/composables/siteMap.ts`); its key swatches are the map key's own
(`src/components/KeySwatch.vue`). The fixture's lines are simplified to keep it
small, so the script re-measures each unfinished leg on the simplified line and
fails if the point its budget ran out moves more than 50 m. Re-run it when the network or the
router changes what a plot looks like; the tour's captions read their station
names and minutes from the fixture, so they follow it.

What each page says follows the code, so a change to the code is a change to
the copy:

- The privacy policy names every third party that receives data: Vercel
  (hosting, analytics), Railway (API, database), Stadia Maps (address search,
  tiles on previews), OpenFreeMap (tiles), Amazon (AWS, the route builder's hill
  shading) and Grafana Cloud (error reports,
  cluster logs). Adding a processor, a custom analytics event, or anything
  kept in `localStorage` means adding it there.
- The terms link How it works and Report a problem only once those routes
  exist, the same rule as the footer.
- The attribution page carries the wording SPA-419 found each licence to
  require. Its tile credit follows `resolveTileCredit`, like the footer's. Two
  things it cannot yet state are offered on request instead: the per-build
  Geofabrik extract dates and Valhalla version (the ODbL §4.6 "method of
  making the alterations"), and the full agency list from the serving
  generation's `gtfs-manifest.csv`, which lives in the private cluster config.
  Both become static text once the API exposes generation metadata.

The map itself credits only OpenStreetMap (`MAP_CREDITS` in
`src/composables/siteMap.ts`, SPA-507). `createSiteMap` loads the style through
`withoutSourceCredits`, which blanks each source's `attribution` so the tile
host, OpenMapTiles and OpenStreetMap entries in the style's TileJSON don't show.
Every provider credit (511, San Joaquin RTD, the tile host, OpenMapTiles,
Stadia, MapLibre) lives in the footer and on `/attribution` instead, even where
SPA-419 found a licence asking for a credit next to the data.

## Link previews

Link-unfurl crawlers (Slackbot, Discordbot, iMessage, …) run no JavaScript, so a
shared link's title and description have to be in the HTML. `middleware.ts` is
Vercel Routing Middleware for the public pages only — `/`, `/how-it-works`,
`/about`, `/scenario/:slug`, `/services/:slug`, `/routes/:slug`. It fetches the
deployment's own `/index.html` and the page's public read (both within 1.5 s,
side by side), and splices that page's `<title>`, `description`, `og:*` and
`twitter:card` tags into the head. `/how-it-works` and `/about` read nothing:
their cards are fixed copy (`STATIC_PAGES`). The tag building lives in
`src/share/linkPreview.ts`.

- `og:url` comes from the request's host, never the build, so a build promoted
  from staging names production.
- A failed or slow read, a 404 and an unpublished service all give the
  site-wide card, the same one the built `index.html` carries for every other
  page. Nothing tells "unpublished" apart from "never existed".
- The middleware reads `VITE_API_BASE_URL` at runtime, so the variable must be
  set for the deployment's runtime as well as its build.
- On a deployment behind Deployment Protection the shell fetch gets a 401 and
  the middleware steps aside: the page loads as built, with the default card.
  Check a real unfurl on staging, not on a pull-request preview.

## Search engines

- `/robots.txt` lets crawlers in, keeps them out of `/authoring`, `/login`,
  `/auth/`, `/account`, `/admin`, `/welcome`, `/set-password` and `/api/` (the functions
  behind these two paths), and names the sitemap.
  Its `Sitemap:` line must be absolute, and a build cannot know its host, so it
  is served by a function (`api/robots.ts`) rather than a file in `public/`.
- `/sitemap.xml` (`api/sitemap.ts`) lists `/`, every curated scenario
  (`/scenario/:slug`) and curated route (`/routes/:slug`), and every published
  service (`/services/:slug`, with `lastmod` from `published_at`), read from the
  API's public lists. The CDN keeps it for an hour. A list the API cannot answer
  in time (all reads share one 8-second deadline) is left out, or cut short, and
  the rest is kept for five minutes instead; with nothing read it is `/` alone.
  Like the middleware, it needs `VITE_API_BASE_URL` at runtime.
- `/` and every public page the middleware finds in the API carry
  `<link rel="canonical">` on the requesting host, with no query string or
  trailing slash. An unknown or unpublished slug, or a failed read, gets none.
- Every response from any host but `sparks-effect.app` (or `www.`) carries
  `X-Robots-Tag: noindex` — staging, previews, and the `vercel.app` alias of
  production alike. It is a host rule in `vercel.json`, not `VERCEL_ENV`:
  production and staging can be the very same deployment (a promotion moves
  domains, it does not rebuild — `docs/releases.md`), so the host is the only
  thing that tells them apart. Vercel adds the header to `*.vercel.app`
  previews itself, but not to a custom domain on a non-production branch, which
  is what staging is. If production's domain changes, change it there.
- Both rewrites sit ahead of the SPA catch-all in `vercel.json`, which also
  excludes the two paths, so neither can be answered with the shell.

Production's sitemap lists published services only once production's API runs
a tag that serves `/api/published-services` (SPA-358, paged by SPA-434; not in
`v0.3.0`). Until then that list is left out and the sitemap is kept for five
minutes; check `/sitemap.xml` after promoting the API.

After a deploy, `curl -sI https://dev.sparks-effect.app/robots.txt` shows
`x-robots-tag: noindex`, and `curl -sI https://sparks-effect.app/` does not.

Once production serves this, submit `https://sparks-effect.app/sitemap.xml` in
Google Search Console (and Bing Webmaster Tools, if wanted). That is a manual,
one-time step; nothing here does it.

## Security headers

`vercel.json` sends these on every path but the embeds (`/((?!embed/).*)`),
beside the `Cache-Control` rules — different keys, so the rules compose rather
than compete:

- `Content-Security-Policy-Report-Only` — scripts only from this origin, no
  inline or `eval`; styles may be inline (Tailwind, Vue `:style`, MapLibre);
  `connect-src` names the API (staging and production Railway hosts), the tile
  hosts (OpenFreeMap, and Stadia when `VITE_STADIA_API_KEY` is set) and the
  geocoder (Stadia, `api.stadiamaps.com`); `worker-src 'self'` for MapLibre's worker, which
  `MapView.vue` loads from `/assets/`; `img-src data: blob:` for MapLibre's
  control icons and images.
- `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, and
  `Permissions-Policy` — geolocation for this origin only ("use my location"),
  no camera or microphone.
- `X-Frame-Options: DENY`. `frame-ancestors 'none'` is in the CSP too, but a
  Report-Only policy enforces nothing, `frame-ancestors` included, so this is
  what stops framing today.

`/embed/(.*)` has a rule of its own, because Vercel cannot unset a header
another matching rule set and `X-Frame-Options` has no "anyone" value. It
repeats the headers above under the same CSP key, with `frame-ancestors *` and
no `X-Frame-Options`, and adds `X-Robots-Tag: noindex` on every host. A drift
test in `src/securityHeaders.spec.ts` holds the two CSPs to differing only in
`frame-ancestors`, and the other headers to matching. See [Embeds](#embeds).

The pages `middleware.ts` answers are responses it builds itself, and Vercel
may not apply `vercel.json`'s headers to those. So the middleware copies the
security headers (and only those — not the shell's caching) from the
`/index.html` shell it already fetches, which is an ordinary static hit that
carries them. `vercel.json` stays their one source; `src/securityHeaders.ts`
holds the list of keys copied, and its spec fails if the catch-all rule gains
a header the list lacks.

The CSP only reports for now, and no reports are collected: there is no
`report-uri` until the error tracker lands (SPA-380). So the watch week means
opening DevTools' console on staging (`dev.sparks-effect.app`) and looking for
`[Report Only]` violations across the main pages: `/`, a `/scenario/<slug>`, a
`/services/<slug>`, a `/routes/<slug>`, the authoring pages, login, an address
search, and "use my location". `curl -sI https://dev.sparks-effect.app/` and a
`/scenario/<slug>` page (served by `middleware.ts`) should both show the
headers.

Staging and pull-request previews are preview deployments, so the Vercel
Toolbar loads there, and its requests (`vercel.live` and the like) will be
blocked once the CSP is enforced. Before the watch week, turn the Toolbar off
for preview deployments in the Vercel project settings, rather than
allowlisting `vercel.live` in `vercel.json`: that file cannot vary per
environment, so the allowance would ship to production on promotion.

After a clean week, enforce it: set `ENFORCING` to true in
`src/securityHeaders.spec.ts` and rename the key to `Content-Security-Policy`
in both of `vercel.json`'s rules (the catch-all and `/embed/`). What guards the policy meanwhile:

- `src/securityHeaders.spec.ts` fails CI when the map style URL's origin or the
  geocoder changes without the CSP following. It checks the style URL's
  origin only; sprite, glyph and tile URLs inside the remote style JSON are not
  covered, so a style that moves those to another host needs a manual check.
- The API hosts come from Vercel's `VITE_API_BASE_URL`, which the repository
  cannot see. `vite.config.ts` reads `vercel.json` on a Vercel build (where
  `VERCEL` is set) and fails it when that variable's origin is not in the CSP's
  `connect-src`, so a misconfigured preview fails visibly instead of the
  enforced CSP silently blocking every API call. Local and CI builds skip it.
- The rail tiles host comes from `VITE_RAIL_TILES_URL` the same way and gets
  the same build-time check (`railTilesOriginMissingFromCsp`). The policy is
  static, so the origin is added to `connect-src` by hand when the hosting
  lands (SPA-482; the demo file is same-origin and needs nothing): the PMTiles file is read with Range requests by the page's
  `RailGraph` and by MapLibre's `pmtiles` protocol handler on the main thread,
  so `connect-src` is the one directive it needs.

The route builder's hill shading is read from `s3.amazonaws.com`
(`src/terrainStyle.spec.ts` checks the policy names it).

Hosts still to add when they land: the error tracker's ingest host, plus its
`report-uri` (SPA-380). MapLibre's RTL text
plugin, or anything loaded through `importScriptInWorkers`, would need
`script-src` changes if ever adopted.

## Embeds

A curated scenario or a published service can be framed by another site:

```html
<iframe src="https://sparks-effect.app/embed/scenario/ca-hsr?at=37.79549,-122.39374&mode=transit&mins=180"
  width="100%" height="480" loading="lazy" style="border:0"
  title="California High-Speed Rail travel zone on Sparks Effect"></iframe>
```

- `/embed/scenario/:slug` and `/embed/services/:slug` draw the map with no site
  header, footer or title (`meta.chrome: false`), and a small
  `sparks-effect.app ↗` link back to the full page with the same `at`, `mode`
  and `mins`.
- Without `controls`, the map plots what `at`, `mode` and `mins` name, or, with
  no `at`, shows the line and a scenario's example travel zones as a row of chips.
  `controls=1` adds the site's plot panel, floating and minimizable.
- "Copy embed code" on the scenario and service pages copies either snippet for
  the host it is on, with the plot on screen. Until embeds launch to everyone it
  shows only to signed-in accounts (SPA-563); the `/embed/` routes stay open.
- These paths and parameters are a public contract once pasted into someone's
  post: do not rename them.
- A host page that runs JavaScript can drive an embed by changing the iframe's
  `src`. There is no widget, package or `postMessage` API.
- Anyone can frame these routes (`frame-ancestors *`), so they never act as the
  visitor: `src/main.ts` boots an `/embed/` page with `installStores(app,
  { anonymous: true })`, which sends no session token and restores none, and
  `src/embed/embedImports.spec.ts` fails if an embed view's imports reach for
  anything but the public reads. There is no per-site revocation short of
  unpublishing; plots from the controls cost routing jobs (repeats are served
  from the stored result, SPA-331), and tiles count against our Stadia domain.
- "Use my location" needs `allow="geolocation"` on the iframe, which the
  snippet leaves out, so in an embed that button reports that it can't locate.

## Project structure

- `middleware.ts` — Vercel Routing Middleware for link previews, carrying the security headers onto the pages it answers (above)
- `api/` — Vercel Functions for `/robots.txt` and `/sitemap.xml` (above)
- `src/` — Vue application source
- `../.github/workflows/website.yml` — CI, at the repository root: a production-dependency `npm audit`, lint + test, then build, on every push/PR that changes `website/`
- `../.github/workflows/website-release.yml` — promotes a `website/vX.Y.Z` tag to production
- `scripts/vercel-ignore-build.sh` — Vercel's Ignored Build Step: skips the build for a commit that changed nothing under `website/`
