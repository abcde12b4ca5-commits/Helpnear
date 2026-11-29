# Google sign-in on phones and in the installed app

**The problem.** On a phone (and inside the installed app) Google sign-in through a popup can end on a blank page and never sign the person in: the phone can reload the page while the popup is open, the installed app has no real popups, and browsers keep Firebase's helper page from sharing storage with the site. On computers the popup works.

**The fix in the code (automatic, no setting).** On phones, tablets and the installed app, sign-in now goes to Google in the same window and comes back (the "redirect" flow). Firebase's helper page is served from the site's own address (`functions/__/auth`, `functions/__/firebase`), which is what makes this work in every browser. Computers keep the popup. `src/lib/firebase.ts` picks the address, `src/lib/googleFlow.ts` decides the flow, `src/lib/auth.tsx` finishes the sign-in when the person comes back.

## The one thing to do (once), in Google Cloud
1. Open **console.cloud.google.com**, pick the project of the site, then *APIs & Services* > *Credentials*.
2. Open the OAuth client named **Web client (auto created by Google Service)**.
3. Under **Authorized JavaScript origins** add `https://helpnear.pages.dev` (the real site address).
4. Under **Authorized redirect URIs** add `https://helpnear.pages.dev/__/auth/handler`.
5. Save, wait a few minutes.

The page `/auth-check` shows these two exact values for your address (with copy buttons) and tells you, on the phone itself, how sign-in will behave and whether the helper address answers.

## The installed app on a phone
Inside the installed app on a phone, Android opens Google's page in a separate tab, so the state Firebase saved before leaving is gone when the person returns (the page says it cannot process the request because the initial state is missing). Neither the popup nor the redirect can work there, so Google sign-in is **not started** in that case: the person gets a message to open Helpnear in the phone's browser, sign in with Google there, and open the app again (the browser and the installed app usually share the sign-in), or to use email and password. Phone browser tabs and computers are not affected.

## Check it
On a phone: open the site in the browser and in the installed app, *Sign in* > *Sign in with Google* > choose the account. The page should go to Google and come back signed in.

## If it fails
- A Google page saying `redirect_uri_mismatch`: step 4 is missing or has a typo (compare with `/auth-check`).
- `/auth-check` shows the helper pages as failing: the site was not deployed with the new `functions/__` folder.
- Back on the login page with a message: the message says what happened (for example no account exists for that Google address).
