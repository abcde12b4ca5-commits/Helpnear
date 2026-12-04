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
