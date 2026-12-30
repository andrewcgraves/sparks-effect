---
name: verify-crayoning
description: Verify custom crayoning end to end in a real browser, from tracing railways to a travel zone on the new line, with screenshots, a film and a report. Use after changing the route builder, the rail overlay or tiles, src/rail/, stops placed on a route, or the API's /api/me/routes, and before calling the change done.
---

# Verify custom crayoning

The verify-website skill visits pages; it does not draw. This one draws: it opens the
route builder in Chromium, clicks along real railways the way an author would, saves
the route, builds a line on it, places stops and plots the line's travel zone. The
site, API, database, queue, worker and railway file are the real ones. Options are in
the headers of `website/scripts/verify-crayoning.sh` and
`website/scripts/verify-crayoning.ts`.

## Steps

1. **Get Docker running.** RabbitMQ and Postgres are started as containers and removed
   afterwards. Without Docker, set `VERIFY_AMQP_URL` to a RabbitMQ and choose a
   database as in step 1 of the verify-api skill. Done when `docker info` answers.

2. **Run it.** It takes about five minutes.

   ```bash
   make -C website verify-crayoning
   ```

   In a cloud session, prefix `VERIFY_CHROMIUM=/opt/pw-browsers/chromium` if Playwright
   finds no browser of its own. Done when it ends `verify-crayoning: passed`.

3. **Look at every screenshot** in `website/node_modules/.tmp/verify-crayoning/` with
   Read. A check knows a route is 75 km long; it does not know it looks wrong. The
   route should sit on the railway, the town names should read over it, and nothing
   should cover a control. Done when you have seen each one.

4. **Add a check for what you changed.** Each step is a `check(issue, what, run, page,
   shot)` in `verify-crayoning.ts`; it returns what it saw, for the report, and throws
   through `expect` when that is wrong. Put yours beside the step it follows. Done when
   it fails without your change and passes with it.

5. **Attach the evidence to the pull request.** Put `report.md`'s table in the body,
   with the screenshots, and `tour.webm` as a GIF, which GitHub shows in place:

   ```bash
   ffmpeg -i tour.webm -vf "fps=8,scale=960:-1,split[a][b];[a]palettegen=128[p];[b][p]paletteuse" tour.gif
   ```

   Say which commit was run. Done when the images show on the pull request.

## Reading a failure

- Every check runs even after one fails, and `report.md` lists them all. A run that
  stops part way lost something the rest depends on, such as the saved route.
- `drawn straight` means a click found no railway or no way along one. `failed.png` is
  the page at that moment. No railway drawn on it: the tiles or the overlay. Railway
  drawn: `src/rail/`.
- `would land on something else` is the script's own fault: the panel or the toolbar
  covers the place it wants to click. Move the view with `show`.
- Logs are in `website/node_modules/.tmp/verify-crayoning-state/` (`worker.log`,
  `site.log`) and `api/bin/verify`. The run also fails when the API gave an answer
  `openapi.yaml` does not allow.

## What this does not cover

- **Place names** come from a fixed list, not the geocoder, which needs a key.
- **Travel zones** are the worker's synthetic circles, not Valhalla's.
- **The deployed site.** It runs Vite's dev server, not the build, and no
  Content-Security-Policy applies. A new host still has to be tried on the preview.
