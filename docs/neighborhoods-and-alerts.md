# Neighborhoods, the new map and phone alerts

## Neighborhoods ("areas")
- A client picks a **city**, then an **area** of that city (or "My area is not listed"). The request stores `area` ('' = whole city). Workers see the area, never the street.
- A worker in "cities" mode picks cities and, per city, any number of areas. **No area picked = the whole city.** Stored in `workers/{id}.areas` as `ST|City|Area` (max 60).
- A request reaches a worker when the city is theirs and, if they listed areas for it, the request's area is one of them. A request for the whole city reaches everyone in that city. One rule in two places, kept equal: `cityAreaMatches` (`src/lib/geo.ts`, the feed) and `workerWantsRequest` (`worker/src/areas.ts`, the phone push).
- Radius workers are unchanged (a circle around their base city).
- Data: `scripts/areas-source.txt` (49 big cities, 730 areas) -> `npm run areas` -> `public/areas.json` (loaded only when a city is picked). The script refuses a city that is not in `cities.json` or an area more than 25 miles from the city center. Coordinates are approximate and only move the map; matching is by name. A city without a list simply has no area step.
- To add a city: add `== ST|City` and `Name|lat|lng` lines (City spelled exactly as in `public/cities.json`), run `npm run areas`, commit both files.

## Map
`MapPicker` (request pin) and `CoverageMap` (worker profile): street/satellite switch, full screen, recenter, neighborhood dots, wheel-zoom only after the first click. Tiles: OpenStreetMap and Esri World Imagery (both free, no key, both named in `scripts/csp.mjs`). If traffic grows a lot, move to a tile provider with a free tier (MapTiler, Stadia): one URL in `src/components/mapKit.ts` plus the CSP host.

## Phone alerts
Web push (free), installed like an app. Events: new matching request (names the area), accepted, price changed, agreed, done, confirmed, reopened, review received, dispute opened, cancelled, auto-confirmed, released, free jobs added, account limited, and a reminder about 24 h and 2 h before an agreed job (both sides).
- The bar "Get alerts on your phone" shows after sign-in until alerts are on (hidden for a week with "Not now"). On iPhone/iPad in Safari it explains Add to Home Screen first (Apple only allows alerts for installed sites).
- Allowed devices refresh their token on every visit; the installed app's icon shows the unread count where the phone supports it.
- Reminders and server-side alerts run in the 15-minute cron. They share its 40-call budget (`CRON_SUBREQUEST_LIMIT`), a push counts as 3.
- Deploy order: `firebase deploy --only firestore` (rules + the new `claims` index), then `npm run worker:deploy`, then the site.
