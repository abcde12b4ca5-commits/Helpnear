# Commission (stage 1: counting and pausing)

Everything here is switched off until the admin turns on **Admin > Settings > العمولة مفعّلة** (`feesEnabled`). With it off nothing is counted and nobody is paused.

## What is counted
- A job is counted **when a worker accepts a request**: +1 for the worker and +1 for the client, with the price at acceptance (`quotedCents`, kept on the claim as `billCents`).
- A **cancellation** (by the worker, the client, an admin, or the scheduled worker) takes that job back out of both counters. Never below zero.
- Counters live in `billing/{userId}`: `wCount`/`wCents` (as a worker) and `cCount`/`cCents` (as a client). `wKey`/`cKey` hold the id of the last claim that changed the counter (`a:requestId:workerId` accepted, `x:...` cancelled); the rules use it to tie each change to exactly one claim.

## When an account is paused
- Admin sets, separately for workers and clients: the number of jobs (`billingWorkerEvery`, `billingClientEvery`), the type (`percent` of the agreed prices, or `fixed` dollars) and the value.
- A worker whose count reached the number cannot accept new requests. A client whose count reached the number cannot post new requests.
- The pause applies even when some of their jobs are not finished. Chat and jobs already running stay available.
- A cancellation that brings the count under the number lifts the pause by itself.
- Enforced in `firebase/firestore.rules` (not only in the screens): see `match /billing/{userId}`, the claim create rule and the request create rule.

## Maths (`src/lib/billingMath.ts`)
- percent: `jobs total x percent / 100`. fixed: the dollar value. Money is kept in cents.
- One invoice covers one cycle (the first `every` jobs). After payment one cycle is removed, so extra jobs carry over (`afterPayment`).

## Not built yet (stage 2 and 3)
- Dodo Payments: checkout session, webhook (`payment.succeeded`), automatic un-pause. The webhook must verify the signature, fetch the payment from Dodo's API, and be idempotent (no double credit).
- "My commission" page (counter, amount due, pay button, invoices) and the admin invoices tab.
- Until stage 2 exists, an admin can lower a counter by hand in `billing/{userId}` (Firebase console) to lift a pause.

## Before you deploy
1. `npm run test:rules` (needs the Firestore emulator; the new `commission counters` tests were written without being able to run it).
2. Deploy `firebase/firestore.rules` and the worker together, **before** turning `feesEnabled` on.
3. Rule reads: accepting a job now runs about 17 document reads inside one transaction (limit 20). If the emulator or production reports "too many document access calls", tell the developer; the fix is to drop the config read from the billing rules.
4. Try it on a test project first: accept, cancel, reach the number, and check the pause message.
