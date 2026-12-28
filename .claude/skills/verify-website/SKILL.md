---
name: verify-website
description: Verify a website change in a real browser against the real API, with screenshots, then explore (fuzz) the behavior no script covers. Use after changing anything under website/ a visitor can see or trigger (a view, a component, routing, styling, an API call) and before calling the change done, or when asked to explore, fuzz or bug-hunt a page.
---

# Verify the website

`make dev-workflow` proves the site typechecks, tests and builds. Verifying proves it
works in Chromium: the site is built against a local API (the one the verify-api skill
starts, behind the proxy that checks every answer against `openapi.yaml`), served with
`vite preview`, and visited page by page, signed out and then signed in through
`/login`. Options and modes are in the headers of `website/scripts/verify.sh` and
`website/scripts/verify.ts`.

## Steps

1. **Get a database** for the API, as in step 1 of the verify-api skill. Without one
   the signed-in pages fail to sign in.

2. **Run it, with the pages your change touches.** The default pages cover the
   common surface. Add each page your change affects, with a selector your change
   should make visible:

   ```bash
   make -C website verify PAGES='/routes/foo|[data-testid="route-map"]' SIGNED_IN_PAGES='/authoring/services/new|form'
   ```

   Done when it ends `verify: passed`.

3. **Look at the screenshots.** A page can pass every check and still be wrong.
   Open each screenshot of a page your change touches
   (`website/node_modules/.tmp/verify/screenshots/`) with Read and check that it
   shows what the change intended. Done when you have seen each one.

4. **Explore each feature your change touches.** A script proves what somebody
   wrote down; the bugs left are in what nobody did. The script does the first
   part, and you do the rest in the browser it leaves open:

   ```bash
   make -C website verify-up
   cd website
   node scripts/explore.ts                  # the features and every command
   node scripts/explore.ts start <feature>  # runs its script, then prints what is left
   ```

   No feature covers your change? Add one first (below). If the script fails,
   that is the finding: go to step 5.

   Spend about 12 actions on what `start` printed: the pages not visited, then
   the untouched controls and the goals, varied as it suggests. Do not repeat
   what is already proven or known.

   - `snapshot` gives the refs that actions take. Take one per page, and again
     when a ref is refused.
   - Read what each action prints: do the heading, the focus and the
     announcements fit what you just did?
   - A map is a canvas. Look at it with `shot <name>` and Read, and press it with
     `click <ref> --at x,y`.
   - Prefer the combination nobody tried (keyboard, then Back, then a phone) to
     one more ordinary click.
   - Read `problems` once at the end. It also lists the 4xx answers and console
     warnings that only you can judge.

   When something breaks, go over the 12 to find the shortest steps that show it,
   then finish. Use no other browser: only this one is watched.

5. **Finish.** Answer every rule in a JSON file (`node scripts/explore.ts` prints
   its shape), then:

   ```bash
   node scripts/explore.ts finish <answers.json>
   make verify-down
   ```

   `not run` is an honest answer; `pass` for a rule you did not try is not. For
   one you tried in part, say in `did` what you left out. Done
   when you have a verdict for each feature and `verify-down` reports no spec
   violations. Paste each `report.md` into the pull request under "How it was
   checked", and never commit it.

   A finding you can state as an exact value becomes a check in the feature's
   script, in the change that fixes it. One you will not fix now goes in the
   feature's `known`.

## Adding a feature

Copy the shape of `website/scripts/features/travelZone.ts` and list it in
`features/index.ts`. The script holds only results with an exact right answer.
Everything else is a goal, and each rule must be decidable from a snapshot, a URL
or the state an action prints. When a change adds behavior to a feature that
exists, add its check there. Never weaken a check to make it pass.

## Reading the output

- `FAILED:` lists what fails the run: uncaught exceptions, console errors, API calls
  that failed or answered 5xx, missing assets, and expected selectors that never
  appeared.
- API answers in the 4xx range are listed but do not fail the run. Check each one is
  one the page expects (a 401 before sign-in is; a 404 on a page's own data is not).
- Third-party failures (map tiles, fonts) are counted and never fail the run. In a
  cloud session the tile hosts are blocked, so the map shows its "couldn't load"
  fallback; the rest of the page still has to be right.
- No Chromium: `npx playwright install chromium` in `website/`, or set `VERIFY_CHROMIUM`
  to an installed Chromium (in a cloud session, `/opt/pw-browsers/chromium`).
- `explore.ts` verdicts: `works`; `problem found` (a failed check or rule, a finding,
  or a recorded problem you did not list as `expected`); `incomplete` (nothing
  explored, a rule not run, or a page not visited). Only `works` exits 0.
- Another checkout may hold the default ports. Set `VERIFY_DB_PORT`,
  `VERIFY_API_PORT`, `VERIFY_PORT` and `VERIFY_SITE_PORT` for `verify-up`.
- There is no routing worker, so plotting a visitor's own travel zone answers 503.
