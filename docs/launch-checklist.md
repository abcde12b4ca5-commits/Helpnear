# Launch checklist (what only the owner can do)

Order matters. Nothing here can be done from the code.

## A. Before any public launch (about one week)
1. **Firebase project id**: replace `REPLACE_WITH_FIREBASE_PROJECT_ID` in `.firebaserc`.
2. **Run the rules tests on your own computer** (they need Java and the emulator download, which is blocked in the review sandbox): `npm run test:rules`. Fix anything that fails before publishing the rules.
3. **Browser tests**: `tests/e2e/journey.spec.ts` is **out of date** (its `post()` helper fills `#zip` and `#phone`, which no longer exist in the Post form, and the form now needs a city, a map pin, an address and a landmark). Update it before using `npm run test:e2e` as a gate.
4. **Bot protection** (this is what stops people farming the free jobs with many accounts): set `VITE_TURNSTILE_SITE_KEY` and the worker's `TURNSTILE_SECRET`, test, then switch App Check to *Enforced* in the Firebase console.
5. **Decide about email verification.** `verified()` in `firebase/firestore.rules` currently means "signed in". If you want verified emails only, change it and the sign-up flow together, then re-run step 2.
6. **Support email**: `supportEmail` in `src/config/brand.json` is still `TODO_SUPPORT_EMAIL`. Put a real mailbox in it and in the legal texts.
7. **Legal texts** (`firebase/seed/data.mjs`, version `0.1-draft`): have a lawyer complete every `[TO BE COMPLETED BY ATTORNEY]` block, then publish them from the admin Legal editor.

## B. Before turning payments on (`feesEnabled`)
1. **Ask Dodo support, in writing, whether a new merchant from Egypt can be approved and paid out.** Their docs list Egypt as a grandfathered country. If the answer is no, a different provider is needed and `worker/src/billing.ts` must change.
2. Create the "pay what you want" product, switch **Adaptive Currency off** for it, set the Worker variables (`DODO_API_KEY`, `DODO_WEBHOOK_SECRET`, `DODO_PRODUCT_ID`, `DODO_ENV`, `DODO_MIN_CENTS=500`).
3. Do a full purchase in `test` mode: checkout, webhook, jobs added, a second webhook delivery (must say `already`).
4. Do one small live purchase and one refund, and look at what happens to the balance.
5. Only then set `feesEnabled` to true.

## C. After launch
- Watch the admin push "دفعة باقة تحتاج مراجعة" (amount, currency or session mismatch).
- Re-check PageSpeed on mobile. The Firebase chunk is loaded on every page (Auth is mounted globally); lazy-loading it is a possible later change that needs the e2e suite to be run afterwards.
