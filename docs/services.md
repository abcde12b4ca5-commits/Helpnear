# Services: how they are defined and opened

**One list.** `firebase/seed/data.mjs` defines every service (open and closed). At the start of each build, `scripts/sync-starter.mjs` copies it to `src/config/starter-categories.json`, which the home page tiles and the admin "update services" button read.

**Two separate switches.**
- **The app** (who can post a request or pick the service as a worker) follows the service's `enabled` flag in the database. Change it in **Admin > الخدمات** (tick *مفعّلة*, save). New services are added there with the button **تطبيق التحديث**.
- **The public pages** (the service page, the services list, the sitemap, the city pages and the home page tile) follow `enabled` in `firebase/seed/data.mjs` and appear at the next deploy. To open a service publicly, change its `false` to `true` there and commit. Every open service needs its guidance in `scripts/service-guides.mjs` (all current services already have it; a test fails if one is missing).

**Merged services.** Old addresses redirect (`public/_redirects`); workers who picked an old service are moved automatically (`src/lib/categoryAliases.ts`).

**Licensed trades.** They are defined (closed) so you can open them one at a time. The site does not check licenses: a worker may type a license number, and it is shown as self-reported and not verified. The pages tell clients to check the license themselves.
