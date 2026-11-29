# Google sign-in on phones and in the installed app

**The problem.** On a phone (and inside the installed app) Google sign-in through a popup can end on a blank page and never sign the person in: the phone may reload the page while the popup is open, and the installed app has no real popups. On computers it works.

**The fix in the code.** On phones and in the installed app, sign-in now goes to Google in the same window and comes back (the "redirect" flow). That flow only works when Firebase's helper page has the site's own address, so the site serves it itself (`functions/__/auth`, `functions/__/firebase`). **Until the three steps below are done nothing changes**: the popup is used everywhere, as before, and the installed app shows a short hint under the Google button.

## Steps (once)
1. **Google Cloud Console** (console.cloud.google.com), project of the site > *APIs & Services* > *Credentials* > open the OAuth client named **Web client (auto created by Google Service)**:
   - *Authorized JavaScript origins*: add `https://helpnear.pages.dev` (your real site address).
   - *Authorized redirect URIs*: add `https://helpnear.pages.dev/__/auth/handler`.
   - Save. It can take a few minutes to apply.
2. **Firebase console** > *Authentication* > *Settings* > *Authorized domains*: `helpnear.pages.dev` must be in the list.
3. **Cloudflare Pages** > the project > *Settings* > *Variables*: set `VITE_FIREBASE_AUTH_DOMAIN` to `helpnear.pages.dev` (the address only, no `https://`). Then redeploy.

## Check it
On a phone, open the site (and also the installed app): *Sign in* > *Sign in with Google* > choose the account. The page should go to Google and come back signed in. Computers keep using the popup.

## If it fails
- A Google page saying `redirect_uri_mismatch`: step 1 is missing the redirect address or has a typo.
- Back on the login page with a message: the message says what happened (for example no account exists for that Google address).
- To go back to how it was: set `VITE_FIREBASE_AUTH_DOMAIN` back to the `...firebaseapp.com` address and redeploy.
