# CLAUDE.md

Use the Makefile for all build/test tasks (npm project).

- `make dev-workflow` — run before pushing: lint, generate-check, typecheck, test, build (non-interactive, no server)
- `make dev` — `npm run dev` (long-running Vite dev server with hot reload; avoid in automation)
- `make build` — `npm run build` (output in `dist/`)
- `make run` — build then `npm run preview` (long-running server; avoid in automation)
- `make test` — `npm run test`
- `make lint` — `npm run lint`
- `make verify` — build the site against the real API, serve it and visit its
  pages in Chromium, failing on exceptions, console errors and failed API calls;
  screenshots in `node_modules/.tmp/verify/screenshots`. See the
  `verify-website` skill
- `make verify-up` / `make verify-down` — keep that site and API running for
  `node scripts/explore.ts`, which runs a feature's script and then hands you the
  open browser to explore what it did not cover. It films both, and `publish`
  shows the video on the pull request
- `make verify-crayoning` — draw routes on real railways, build a line on one and
  plot its travel zone, with a report, screenshots and a film in
  `node_modules/.tmp/verify-crayoning`. Needs Docker. See the
  `verify-crayoning` skill
- `make clean` — remove `node_modules` and `dist`
- `make generate` — regenerate `src/api/openapi.gen.ts` from `../api/openapi.yaml`
- `make generate-check` — fail if `src/api/openapi.gen.ts` is not what the spec generates

The site's API types in `src/api/` are built from the generated schemas
(`src/api/spec.ts`), never written by hand: `Pick` the fields the site reads,
and `Narrow` a field only where the site relies on more than the spec promises.
Never edit `openapi.gen.ts`; change `../api/openapi.yaml` and regenerate.

Deps install automatically via `make install`; targets depend on it.

## Domain vocabulary

[`CONTEXT.md`](CONTEXT.md) defines this repository's own words — travel zone, the
route map's ridden / unridden / unfinished line states, and the time-remaining
graph's view / row / lane / through / fork. Shared domain vocabulary (scenario,
service, station, node, edge, dwell, boarding wait, mode vs costing, the error
codes, the job statuses) is defined once in
[the API's `CONTEXT.md`](../api/CONTEXT.md),
and chain vocabulary in
[the worker's](../worker/CONTEXT.md).
Use those words; do not mint synonyms. Visitor copy follows the Product
vocabulary table in `CONTEXT.md`: product words (line, network, route, travel
zone) in anything a person reads, domain words in identifiers, test ids, router
names, URLs and API fields.

Declaration-level comments were deliberately removed from this source in SPA-307
because they restated their declarations. Domain meaning belongs in `CONTEXT.md`;
rationale belongs in in-function comments and the README. Do not reintroduce
comments that only repeat a declaration.

## Issues

Issues live in Linear, team `Sparks Effect` (`SPA-` prefix). Commits and PR titles
must include the identifier in the subject, e.g. `SPA-84: add authoring API client, domain types, and job-polling helper`.

## Branching

One trunk: `main`, shared with the API (`../api`) and the worker (`../worker`).
Branch from it, PR into it. No `prd` branch here — production is promoted by
pushing a `website/vX.Y.Z` tag on a commit that is already on `main`, which
promotes the Vercel build of the website that commit already had. The workflows
are `.github/workflows/website.yml` and `website-release.yml` at the repository
root. See `docs/releases.md`.
