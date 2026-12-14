# Known issues

## Plans / commissions (`feesEnabled`) cannot be switched on yet

Status: **keep Admin > Settings > "الباقات مفعّلة" OFF.** With it off (the default) nothing is counted and nobody is paused, and everything else works.

The plans feature (`docs/commission.md`) was written without the Firestore emulator. The first real run (GitHub Actions, 14 Dec 2026) showed two problems in `firebase/firestore.rules`. Six tests in `tests/rules.test.ts` ("plans: counters, ...") are marked `it.skip` until they are fixed.

1. **A counted accept can never succeed.** `acceptRequest` reads `billing/{clientId}` inside its transaction (it has to add 1 to the client's counter), but `match /billing/{userId}` allows `get` only for the owner and admins (rules line 528), and the test "others cannot read them" asserts that on purpose. The two designs contradict each other. Result with plans on: a worker's accept is refused with `permission-denied`.
2. **Posting a request exceeds the rules limit of 1000 expressions** when plans are on (the emulator reports "maximum of 1000 expressions to evaluate has been reached", rules line 214), so a client could not post.

Ways out (needs a decision, then an emulator run before deploying):
- Let a worker read a client's counters (changes a privacy rule and the test that forbids it), or
- Move the client-side counter update to the edge worker so the browser only touches its own counter, and
- shorten the request-create rule (for example by checking the pause in one place) to get back under the expression limit.

Re-enable the six tests with `npm run test:rules` and only then turn `feesEnabled` on.
