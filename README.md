# Helpnear (working name)
US home-services marketplace, nationwide (ZIP + radius matching). See docs/nationwide-update.md for how requests, accepting, agreeing, done and confirm work, and for the deploy checklist.

US home-services marketplace. Vite + React + TS + Tailwind, Firebase Spark (Auth + Firestore), Cloudflare Pages.

## Run
1. `npm install`
2. Copy `.env.example` to `.env` and fill the Firebase web config. Set `.firebaserc` project id.
3. `npm run dev`

## Firebase
- Deploy rules + indexes: `npx firebase deploy --only firestore`
- Seed (skips existing docs): `GOOGLE_APPLICATION_CREDENTIALS=<sa.json> GCLOUD_PROJECT=<id> npm run seed`
- Rules tests (needs Java + emulator download): `npm run test:rules`
- Local emulators: `npm run emulators`, then `VITE_USE_EMULATORS=true npm run dev`
- First admin: create `admins/{uid}` by hand in the Firebase console.

## Checks
`npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run test:worker`; `npm run test:rules` needs Java and the Firebase emulator. The same checks run in GitHub Actions (`.github/workflows/ci.yml`).

## Monitoring
`monitoring/` is a ready Docker Compose stack (Prometheus, Grafana, Loki, Alloy, Alertmanager). See `monitoring/README.md`.

## Error reports
Optional Sentry error reporting (free plan): set `VITE_SENTRY_DSN` at build time. See `docs/sentry.md`.

## Prices, negotiation and ratings
Clients set a required price and photos; workers accept in one tap or negotiate; both sides rate each other. See `docs/offers-and-ratings.md`.

## Docs
`docs/decisions.md`, `docs/rules-explanation.md`, `docs/read-budget.md`, `docs/open-questions.md`, `docs/user-tasks.md`.
