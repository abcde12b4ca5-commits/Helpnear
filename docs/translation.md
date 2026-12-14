# Browser translation and the blank page

**What happened.** Chrome's automatic translation (it was translating the English site into Arabic) rewrites the text on the page and moves nodes. React then failed with `NotFoundError: Failed to execute 'removeChild' on 'Node'` and the whole page went blank. It showed after signing in with Google, because that is when the page changes the most at once.

**The fix.** `src/lib/translateSafety.ts` (imported first in `src/main.tsx`) makes `removeChild` and `insertBefore` tolerate a node that was moved. Translation keeps working. A test shows the failure and the fix (`tests/unit/translate-safety.test.ts`).

**An alternative if you ever want it:** `<meta name="google" content="notranslate">` in `index.html` stops Chrome from translating the app pages at all (the blog and service pages are separate static pages and are not affected). It also stops visitors who read other languages from translating the app, so it is not used.

**Not a bug:** the console lines "Cross-Origin-Opener-Policy policy would block the window.closed call" come from Firebase's popup sign-in on computers; the popup still works. "Banner not shown: beforeinstallpromptevent.preventDefault()" is the install helper doing its job. The blocked stylesheet from `gstatic.com/translate_http` is Chrome's translator; the translation still works.
