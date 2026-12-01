---
name: verify-website
description: Verify a website change in a real browser against the real API, with screenshots. Use after changing anything under website/ a visitor can see or trigger (a view, a component, routing, styling, an API call) and before calling the change done.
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

4. **Drive anything interactive yourself.** The run loads pages; it does not click
   through a flow your change adds. For that, leave the API up
   (`make -C api verify-up`), run `make -C website verify VERIFY_API_URL=http://127.0.0.1:18081`
   so the built site sits in `node_modules/.tmp/verify/dist`, then serve it with
   `npx vite preview --outDir node_modules/.tmp/verify/dist` and script the flow with
   Playwright against it. Finish with `make -C api verify-down`, which reports any
   answer the spec did not allow.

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
