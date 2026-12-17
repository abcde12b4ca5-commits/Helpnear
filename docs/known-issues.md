# Known issues

None open.

## Fixed: plans / commissions (`feesEnabled`) could not work
Found by the first real emulator run (GitHub Actions, 14 Dec 2026); the plans tests had been written without the emulator.

1. A worker's accept reads `billing/{clientId}` inside its transaction (it adds 1 to the client's counter), but the rules let only the owner and admins read it, so a counted accept was always refused. Fix: `match /billing/{userId}` now also allows `get` (not `list`) for a signed-in person who has a worker profile (accept, and cancel by the worker, read the client's counters) and for anyone signed in when the document belongs to a worker (cancel by the client reads the worker's counters). A client still cannot read another client's counters.
2. Posting a request with plans on went over the rules limit of 1000 expressions per request. Fix, with no change in what is checked: `noContact` lower-cases the text once, the request-create checks use a short name for the document and read `config/app` once (`validNewRequest`), and `userDoc()` is read once (`clientActive`).

Before turning plans on in Admin > Settings: `npm run test:rules` must pass (CI runs it on every push), then deploy the rules (`npx firebase deploy --only firestore`), then switch it on.
