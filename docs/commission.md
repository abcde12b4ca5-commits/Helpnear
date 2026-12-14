# Plans (free jobs, then packages), payment and notifications

Everything here is off until the admin turns on **Admin > Settings > الباقات مفعّلة** (`feesEnabled`). With it off nothing is counted and nobody is paused. (The file keeps its old name because code comments point to it.)

## The model
- Every person starts with a **free allowance of jobs**, once per person (not monthly). The admin sets it separately for workers and clients (`freeJobsWorker`, `freeJobsClient`).
- A job is **counted when a worker accepts a request**: +1 for the worker and +1 for the client. A **cancellation** (by the worker, the client, an admin or the scheduled worker) gives it back to both. Never below zero.
- The limit of a person = free allowance + jobs bought. When their count reaches the limit they are **paused**: a worker cannot accept new requests, a client cannot post new ones. This holds even when some of their jobs are not finished. Chat and jobs already running stay available.
- A **plan** (package) adds its number of jobs to the limit and lifts the pause. Plans can be bought at any time, and they stack.
- Counters live in `billing/{userId}`: `wCount`/`wBought` (as a worker) and `cCount`/`cBought` (as a client). `wKey`/`cKey` hold the id of the last claim that changed the count (`a:requestId:workerId` accepted, `x:...` cancelled); the rules use it to tie each change to exactly one claim.
- The pause is enforced in `firebase/firestore.rules` (not only in the screens): `match /billing/{userId}`, the claim create rule and the request create rule. Only the edge worker (payments) and admins can change `wBought`/`cBought`.

## Plans (packages)
- Admin > **الباقات**: add, edit, switch off or delete plans. Each plan has a name, who it is for (workers or clients), the number of jobs, and the price in US dollars. They are stored in `packages/{id}`. Signed-in people can read them; only admins write.
- The price charged is the price saved there: the edge worker reads it from Firestore, never from the browser. Prices must be at least $1.00 and not below the minimum of your Dodo product (`DODO_MIN_CENTS`); a cheaper plan cannot be bought.
- People see the plans of their own role on **Plans** (`/plans`), with a counter of jobs used and left.

## Payment (Dodo Payments)
- The Dodo product must be a **one-time "Pay What You Want" product**: the worker passes the exact amount in cents for each checkout. A normal fixed-price product ignores the amount.
- Flow: the person taps **Buy** on a plan -> `POST /billing/checkout` (the worker reads the plan and the person's role itself) -> Dodo's payment page -> Dodo calls `POST /webhooks/dodo` -> the worker verifies the signature, asks Dodo's API for the payment, checks the amount, and in one atomic commit marks the invoice paid and adds the plan's jobs to the limit. The pause lifts by itself; the page updates within seconds.
- Safe against: double payment (one invoice, paid at most once through an update-time precondition; a second tab reuses the same unpaid invoice), a cheaper payment through a payment link with copied metadata (the amount really paid must cover the price, otherwise nothing is credited and the admin is alerted), replays (signature + 5 minute timestamp window), and a worker buying a client plan (the plan's role must match the person's role).
- No refunds: a refund or chargeback does not take jobs away.
- Invoices live in `invoices/{id}` (written by the worker only). People read their own on `/plans`; admins see them in **Admin > الفواتير**.

### Dodo setup (once)
1. Dodo dashboard > Products > create a **one-time** product, turn **Pay What You Want** on, set the minimum price (for example $1.00). Copy its product id (`pdt_...`). Turn off static payment links for it if you do not need them.
2. Developer > API Keys: create a key. Developer > Webhooks: add an endpoint `https://YOUR-WORKER/webhooks/dodo` for `payment.succeeded`, and copy its signing secret (`whsec_...`).
3. In Cloudflare (worker > Settings > Variables and secrets), add secrets **DODO_API_KEY** and **DODO_WEBHOOK_SECRET** (never put them in the repo or in chat), and variables **DODO_PRODUCT_ID**, **DODO_ENV** (`test` first, `live` when ready) and **DODO_MIN_CENTS** (the product minimum in cents, default 100). Deploy the worker.
4. Admin > الباقات: add at least one plan for workers and one for clients.
5. Test mode: use up the free jobs of a test account, buy a plan with Dodo's test card, and watch the account come back.

## Phone notifications and sound
- **Admins:** Admin > لوحة المعلومات has a card to turn notifications on for that phone or computer. From then on the admin's devices get a push for: a new member, a new request, an accepted job, an agreed price, a finished/confirmed job, a cancellation, a re-opened job, a new dispute, and a bought plan (and a payment that needs a look). Each event is sent once. The worker caps admin pushes to 3 admins x 2 devices so one event stays inside the free plan's 50 subrequests.
- **Everyone else:** people who turn push on in Notifications get pushes for their requests and jobs (as before) plus "payment received".
- **Sound:** while the site is open a push plays the site's own three-note chime and shows the notification. People can mute it or test it on the Notifications page. In the background the phone uses its own sound (browsers do not allow a custom sound there); Helpnear notifications use their own vibration pattern. On iPhone, notifications work only after the site is added to the Home Screen.

## Before you deploy
1. `npm run test:rules` (needs the Firestore emulator). **Do not turn plans on yet:** the first emulator run found two problems, and six tests in the section "plans: counters, pause, packages, invoices" are skipped until they are fixed. See `docs/known-issues.md`.
2. Deploy `firebase/firestore.rules` and the worker together, **before** turning `feesEnabled` on. Do the Dodo setup above.
3. Rule reads: accepting a job runs about 15 document reads inside one transaction (limit 20). If the emulator or production reports "too many document access calls", tell the developer.
4. Try it on a test project first: accept, cancel, use up the free jobs, see the pause message, buy a plan.

## Not built
- Subscriptions that renew by themselves, a "free jobs per month" option, receipts by e-mail, and a way for an admin to give a person free jobs from the screen (for now edit `bought` in `billing/{userId}`).

## Payment currency (added after the launch review)

Dodo reports `total_amount` in the **payer's** currency (smallest unit) and gives `currency` separately; with Adaptive Currency a customer can pay in EGP, JPY and so on.
The Worker therefore credits a plan only when `currency` is `USD` **and** `total_amount >= chargeCents`. Any other currency is never credited automatically:
the admins get a push ("عملة الدفع ليست الدولار") and decide by hand. So **keep Adaptive Currency switched off for the plan product** in the Dodo dashboard,
otherwise every Egyptian buyer who is offered local pricing will pay and not be credited until an admin reviews it.

Known limits that remain (not fixed in code, on purpose):
- A refund or chargeback at Dodo does not take the jobs back (the webhook event names were not verified against a live account, so no guess was coded).
- Dodo's fee is 4% + 40 cents per transaction, so keep the cheapest pack at $5 or more (the Worker default `DODO_MIN_CENTS` is 100; set it to 500 as a variable).
- Cancelling after the price was agreed gives the job back but also creates a `late_cancel` strike (see `worker/src/policy.ts`); this deters, it does not make cheating impossible.
