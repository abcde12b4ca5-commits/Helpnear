# Security review (white-box penetration test)

Scope: this repository only (code, Firestore rules, Worker, Pages Functions, headers). The live site was **not** attacked: the review sandbox cannot reach it.
Firestore rules were reviewed by reading, **not executed**: the emulator cannot be downloaded there. Run `npm run test:rules` before publishing the rules.

## Found and fixed
| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | Medium | `POST /push` accepted `event: "__proto__"`: `EVENTS[event]` returned `Object.prototype`, so the caller/owner/claim-status checks were skipped and a push (with title `undefined`) was sent to a worker and to the admins by any signed-in user. | Own keys only (`hasOwnProperty`). Test: `tests/pentest-worker.test.ts`. |
| 2 | Medium | Notification `message` was stored and shown to the other side with no contact guard: a worker or client could write a phone number straight into Firestore, bypassing `noContact`. | `noContact(message)` in `firestore.rules` (+ rules test, not executed). |
| 3 | Medium | `budgetRange` (shown to every nearby worker in the feed) and `categoryName` had no contact guard. | `noContact` on both in `firestore.rules`, Budget added to the client check in `NewRequest.tsx` (+ rules test, not executed). |
| 4 | Medium | Payment webhook compared `total_amount` without checking the currency (it is in the payer's currency). | Only `USD` is credited automatically, anything else alerts the admin (`billing.ts`). |
| 5 | Low | A token with a random `kid` made the Worker download Google's keys again on every request. | Refetch for an unknown kid at most once a minute (`google.ts`). |
| 6 | Low | `null`, arrays or huge bodies made handlers throw (HTTP 500). | `readJson`: plain objects only, 100 KB cap, otherwise `{}` (400). |
| 7 | Low | Blog image URL starting with `//` passed the "local path" check. | Rejected (`functions/_lib/blog.ts`). The CSP already blocked it. |
| 8 | Low | The payment redirect followed any URL the Worker returned. | Only `https://` is followed (`Plans.tsx`). |

## Tested and held
No token / junk `Authorization` / forged tokens (`alg=none`, HS256 key confusion, attacker key with the real `kid`, no `exp`, future `iat`, wrong audience) on all 10 protected routes; ordinary user on admin routes (403);
path-traversal ids; prototype pollution bodies; CORS look-alike origins; 17 XSS payloads against the Markdown renderer (all neutralised);
secret scan (none); the CSP (no `unsafe-inline`, no `eval`, `frame-ancestors 'none'`, `object-src 'none'`, HSTS preload); Pages Functions (fixed upstream host, constant-time secret compare).

## Not fixed (needs a decision or cannot be tested here)
- **Dependencies:** `npm audit` reports 33 advisories (2 critical, 8 high). None of the vulnerable packages (`websocket-driver`, `ws`, `cross-spawn`, `tar`, `miniflare`) is in the browser bundle (checked in `dist/`); they are server or tooling code. `npm audit fix` is safe to try, `--force` is not (it downgrades wrangler).
- **Email is not verified** (`verified()` means "signed in") and bot protection is off by default: one person can open many accounts and take many free jobs. Turn on Turnstile and App Check, and decide about verification.
- **Google sign-in on phones uses the OAuth implicit flow** (`response_type=token`). The `state` check is correct, but this flow is the older pattern. Moving to the ID-token or code+PKCE flow needs a real test with Google.
- **Reviews and referrals can be farmed with fake accounts** (a client confirms a job for a worker he controls). Only bot protection and admin review limit it.
- **Photos can carry a phone number drawn on the image**; text guards cannot see it.
- **Refund/chargeback does not take jobs back** (see `docs/commission.md`).
- **Worker profiles** (zip, coordinates of the base zip) are readable by every signed-in user; this looks intentional, confirm it.

## Round 2 (December 2026): full read of the worker, the Pages Functions, the rules, the renderer, the headers and the workflows

Method: every file under `worker/src`, `functions/`, `firebase/firestore.rules`, `scripts/csp.mjs`, `scripts/headers.mjs`, `public/_headers`, `.github/` and the article renderer was read; `npm audit`, `knip` (dead code) and a search for dangerous browser APIs were run; each fix has a test that fails without it.
Not done: the live site was not attacked, and the Firestore rules were **read, not executed** (the emulator cannot be downloaded in the review sandbox): run `npm run test:rules`.

### Found and fixed
| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | High (needs a token from another site) | The phone sign-in uses Google's implicit flow and signs in to Firebase with the **access token**. `state` proves the page was opened by this device, not that the token was issued to Helpnear, so an access token obtained by any other "Sign in with Google" site could be injected into `/auth/google` and used to sign in as its owner. | `assertTokenIsForThisSite` asks Google's `tokeninfo` who the token was issued to and refuses anything but this site's client id; it fails closed. `oauth2.googleapis.com` added to `connect-src`. Tests: `tests/unit/google-flow.test.ts`, `auth-provider.test.tsx`. |
| 2 | Medium | Article links like `[x](/\evil.example)` passed the "site link" check (no backslash was refused) and browsers read `/\host` as `//host`: a link to another site without `rel="nofollow ugc"`. Text comes from an AI, so this is reachable by prompt injection. | Backslash refused in site links. |
| 3 | Low | Article text could contain the renderer's private placeholder character and make it repeat or reorder generated tags. | The character is stripped from the text first. Test: `tests/unit/markdown-xss.test.ts` (19 XSS payloads, output parsed with a DOM and checked against an allow-list of tags and attributes). |
| 4 | Medium | The AI could publish articles on its own (also a Google spam-policy problem). | Drafts only; a person publishes (see `docs/articles.md`). |
| 5 | Medium | The two workflows had no `permissions:` block (the repository default applies). | `permissions: {}` and a concurrency group. A CI workflow (`lint`, `typecheck`, unit and worker tests, rules tests, `npm audit --omit=dev`) and `dependabot.yml` were added. |
| 6 | Low | `readJson` read a body of any size before refusing it. | A declared length over 100 KB is refused without reading. |
| 7 | Info | 32 advisories in dependencies (1 critical, 8 high). | `npm audit fix`: the production tree has **0**; what remains (15) is inside `firebase-tools`, a command-line tool that is never deployed. |
| 8 | Info | Three documents (`SECURITY-AUDIT-DEC-2026.md`, `SECURITY-REVIEW.md`, `PROMO.md`) described code that is not in this repository (lease contracts, Cloudinary, `admin-delete-user`, `securityEvent`) and marked it "OK". They gave a false sense of coverage and were deleted. |

### Reviewed and found sound
Token verification (RS256 only, key id, signature, `exp`, `iat`, issuer, audience; bounded key refetch), every worker route (identifiers validated with regular expressions before they reach a URL, events checked with own-key lookup, the claim and the owner checked with the service account), the billing webhook (HMAC with constant-time compare, replay window, payment re-read from Dodo, currency and amount, one-time invoice lock), the sign-in proxy (fixed upstream host, no redirect following), the HTML shell (replacements use callbacks, JSON-LD escapes `<`), the CSP (no `unsafe-inline`, no wildcard host), CORS (exact origin list), no `innerHTML` anywhere except the admin preview of the safe renderer.

### Open: needs your decision or the emulator (nothing below was changed)
1. **E-mail verification is off on purpose** (`verified()` in the rules equals `signedIn()`): anyone can open an account with an e-mail address that is not theirs. To turn it on, follow the comment above `verified()` and set `REQUIRE_VERIFIED_EMAIL=true` on the worker.
2. **Write spam**: any signed-in person can write unlimited `reports` and `users/{uid}/tokens` documents (each costs a write on the free plan). A fix is a deterministic document id (for example `reporterId_targetType_targetId`) plus the matching change in `src/lib/reports.ts`; it needs `npm run test:rules` to verify, so it was not applied blind.
3. The phone sign-in still uses the implicit grant (now audience-checked). The durable fix is the authorization-code flow with PKCE, which needs a Google Cloud client change.
4. There is no per-user rate limit on the worker routes beyond the one-per-event `pushLog` locks. Add a Cloudflare WAF rate-limiting rule for `/api/*`.
