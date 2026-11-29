# Google sign-in on phones and in the installed app

**The problem.** On a phone (and inside the installed app) Google sign-in through Firebase's popup, or through Firebase's own redirect, can end on a blank page or on "missing initial state" and never sign the person in: the phone can reload the page while a popup is open, the installed app has no real popups, and Android does not carry Firebase's temporary state from the app to Google's page and back. Computers are not affected.

**The fix (the same on every phone, in the installed app and in a browser tab).** The site runs the sign-in itself:
1. Pressing *Sign in with Google* saves a random code and what the person was doing (sign in, or sign up as client/worker) in `localStorage`, then opens Google's account chooser in the same window.
2. Google returns to `https://<site>/auth/google` with an access token in the address (after the `#`).
3. The page checks the code matches, signs in to Firebase with the token, creates the profile for a new sign-up (the same steps as the popup flow, shared in `src/lib/auth.tsx`), and moves on (`/onboarding` or `/post` after sign-up, `/` after sign-in). On any problem the person lands back on the sign-in or sign-up form with a message.

`localStorage` is shared by every tab and window of the site, so this works however the phone hands the person back from Google. Computers keep Firebase's popup. Code: `src/lib/googleFlow.ts` (the flow), `src/lib/auth.tsx` (finishing it), `src/pages/GoogleReturn.tsx` (the page shown for a moment).

## The one thing to do (once), in Google Cloud
1. Open **console.cloud.google.com**, pick the project of the site, then *APIs & Services* > *Credentials*.
2. Open the OAuth client whose **Client ID** matches the one on the page `/auth-check` (the one Firebase created, named "Web client (auto created by Google Service)").
3. Under **Authorized JavaScript origins** make sure `https://helpnear.pages.dev` is there.
4. Under **Authorized redirect URIs** add `https://helpnear.pages.dev/auth/google`.
5. Save, wait a few minutes.

The page `/auth-check` shows these two exact values for your address (with copy buttons) and how sign-in will behave on the device you open it on.

**The old Cloudflare variable.** `VITE_FIREBASE_AUTH_DOMAIN` can go back to the Firebase address (`...firebaseapp.com`): phones no longer need the site's own address for Firebase's helper page. If you leave it as the site's address, computers keep working only while the redirect URI `https://helpnear.pages.dev/__/auth/handler` stays registered (the `functions/__` folder serves that helper page).

## Check it
On a phone, in the installed app and in a browser tab: *Sign in* > *Sign in with Google* > choose the account. The page goes to Google, comes back to "Signing you in…", and lands signed in.

## If it fails
- A Google page saying `redirect_uri_mismatch`: step 4 is missing or has a typo. The request details on that page show the address Google received; it must be exactly `https://helpnear.pages.dev/auth/google`.
- A Google page about an invalid request or a blocked flow: tell the developer; the sign-in uses Google's standard browser flow with an access token, and may need to switch to the ID-token flow.
- Back on the form with a message: it says what happened (cancelled, took too long, no account for that Google address, and so on).
