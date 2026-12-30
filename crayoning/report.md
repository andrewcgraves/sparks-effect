# Custom crayoning, end to end

25 of 25 checks passed. Run on 2026-12-30 06:42 UTC with `make -C website verify-crayoning`.

| | Issue | Check | What it saw | Screenshot |
| --- | --- | --- | --- | --- |
| pass | SPA-90 | tells a new author a route from a line, and leads to drawing one | Route, then Line, then Network |  |
| pass | SPA-90 | a plain scroll zooms the map, with nothing dropped over it | zoom 8.8 to 8.3 |  |
| pass | SPA-90 | draws the railways at every zoom | at zooms 5, 7, 9, 11, 13 |  |
| pass | SPA-90 | names the railway under the pointer | Caltrain Peninsula Subdivision | [2-hover.jpg](2-hover.jpg) |
| pass | SPA-90 | follows the railway between two clicks: San Francisco to San José | 446 points, 75.2 km from 2 clicks |  |
| pass | SPA-90 | and on across the state in one more: to Los Angeles | 1693 points, 701.9 km from one more click |  |
| pass | SPA-406 | names the route after the towns at its ends | San Francisco to Los Angeles | [3-san-francisco-los-angeles.jpg](3-san-francisco-los-angeles.jpg) |
| pass | SPA-90 | advanced mode keeps a long route in sight and offers its points once zoomed in | "Zoom in to move, add or remove points", then "Drag a point to move it, click a midpoint to add one, right-click a point to remove it" | [4-advanced-points.jpg](4-advanced-points.jpg) |
| pass | SPA-90 | follows a proposed railway: Brightline West, Hesperia to Las Vegas | 358 points, 294.2 km from 2 clicks | [5-brightline-west.jpg](5-brightline-west.jpg) |
| pass | SPA-90 | follows a railway under construction: California High-Speed Rail | 146 points, 68.3 km from 2 clicks |  |
| pass | SPA-90 | away from any railway, draws straight, says so and offers to draw by hand | "No railway here, so this part is a straight line. Undo Draw it by hand" | [6-no-railway.jpg](6-no-railway.jpg) |
| pass | SPA-90 | advanced mode places, adds, moves, removes and undoes points | 3 placed, 4 with a midpoint, 3.6 to 3.9 km when dragged, 3 after a removal, 4 after undo | [7-by-hand.jpg](7-by-hand.jpg) |
| pass | SPA-407 | imports a GeoJSON file | 3 points, 67.6 km |  |
| pass | SPA-407 | saves the route and comes back to the line with it picked | Peninsula my9rn3ie is picked, and the line kept its name |  |
| pass | SPA-90 | simplifies the shape on save, with no point repeated | 446 points drawn, 78 saved, none repeated |  |
| pass | SPA-406 | names each stop after the town it is dropped in | San Francisco, San Mateo, Palo Alto, San Jose; none off the route | [8-stops.jpg](8-stops.jpg) |
| pass | SPA-407 | builds the line and plots a travel zone on it | the line compiled, and all four stops are reached within the hour | [9-travel-zone.jpg](9-travel-zone.jpg) |
| pass | SPA-481 | counts the line against its route, and refuses to reshape or delete it | used by 1 line; the same shape saves, a new shape and a delete both answer 409 |  |
| pass | SPA-407 | lists the route in My authoring with the lines that use it | rail · 75.2 km · Used by 1 line → | [10-my-routes.jpg](10-my-routes.jpg) |
| pass | SPA-407 | keeps the route out of another author's sight | a second author is not offered it, and opening it answers 404 |  |
| pass | SPA-407 | shows a route in use without letting it be drawn on | "Used by 1 line — the shape can't change while lines are built on it. Name and details can." | [11-in-use.jpg](11-in-use.jpg) |
| pass | SPA-90 | works on a phone: two taps, nothing off the side of the screen | 448 points, 75.2 km; the map has 66% of the screen | [12-phone.jpg](12-phone.jpg) |
| pass | SPA-90 | on a phone, goes from Done to a saved route to a line on it | saved, and picked on the new line | [14-phone-line.jpg](14-phone-line.jpg) |
| pass | SPA-90 | keeps terra-draw and pmtiles out of the entry chunk | both are in chunks of their own |  |
| pass | all | no uncaught exception and no 5xx from the API in the whole run | none |  |

Real in this run: the site, the API and its database, the queue, the worker and the railway data, and the basemap.
The gesture itself is filmed in [tour.webm](tour.webm).

Stand-ins: place names come from a fixed list instead of the geocoder, and travel zones are synthetic circles instead of Valhalla's.
