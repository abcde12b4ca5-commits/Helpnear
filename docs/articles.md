# Blog articles (AI drafts, schedule, admin editor)

## What it does
- **Admin > Articles**: write an article by hand, or give a topic and get several *different* angles (different search questions), each saved as a **draft**. Edit, check the list "Before you publish", then publish.
- **Automatic**: the worker (it already ticks every 15 minutes) writes articles from a **title queue** you paste in the panel (see below). **Every automatic article is saved as a DRAFT.** Nothing the AI writes is published until a person reads it, checks the facts and presses "Save and publish" in the editor. This follows Google's guidance: using generative AI to produce many pages without adding value for readers can violate its spam policy on *scaled content abuse*, and Google asks that AI output is fact-checked by a person before publishing. The old "publish if checks pass" and "publish everything" modes were removed; a setting saved with one of them is treated as Draft.
- **Who reviewed it**: publishing records the time and, when the variable `EDITOR_NAME` is set (worker and Pages), the reviewer's name. The article page then shows "Reviewed and edited by NAME" and adds `editor` to its structured data. `EDITOR_TITLE` (optional) adds a real credential after the name. Write only what is true: with no `EDITOR_NAME`, no name is shown. A page at `/blog/editorial-policy` explains how articles are made (set `SUPPORT_EMAIL` on Pages to show a real address for corrections).
- **Public pages**: `/blog` and `/blog/<search-phrase>`. They are rendered at the edge from Firestore (published articles only) by `functions/`, cached 5 minutes, and listed in `/sitemap-blog.xml` (already in `robots.txt`). Publishing also pings Bing (IndexNow) when `INDEXNOW_KEY` is set.
- Pictures: free Pexels photos with the photographer credit; video: a YouTube link (privacy-enhanced embed).

## One-time setup
1. **Worker** (`worker/`): deploy it with `wrangler deploy`, or without a terminal: Cloudflare dashboard > Workers & Pages > helpnear-worker > Settings > Build > connect the GitHub repo (root directory `worker`, deploy command `npx wrangler deploy`); every push then updates the worker. Variables stay as they are (`keep_vars`). The `[ai]` binding is already in `wrangler.toml`. Workers AI has a free daily allowance (10,000 "neurons"; about 20 articles a day with the default model). Optional: `wrangler secret put PEXELS_API_KEY` (free key at pexels.com/api) and set `INDEXNOW_KEY` in `wrangler.toml` to the key in `public/<key>.txt`.
2. **Firestore rules**: `firebase deploy --only firestore:rules` (new `articles` and `articleSettings` rules).
3. **Cloudflare Pages**: nothing to configure. The `functions/` folder is picked up on the next deploy. If your Firebase project id is not `helpnear-48ff5`, add the Pages variable `FIREBASE_PROJECT_ID`.
4. Open Admin > Articles > Automatic articles, choose the mode, how many articles per day, paste your titles, Save.

## The title queue (Admin > Articles > Automatic articles)
- **Titles**: one per line, English, worked through from the top (up to 300). Each line may add a search phrase and a count: `Gutter cleaning before winter | gutter cleaning | x2`. Without a search phrase the AI picks one. Lines that cannot be used (too short, not English) are dropped when you save, and the panel says how many.
- **Articles per day**: 1 to 5 (or 1 to 5 per 2 days, 3 days, week). They are spread evenly: 3 per day is one every 8 hours, because the worker writes one article per tick.
- **Articles per title**: 1 to 3 (default in the panel, or `x1` to `x3` on a line). The first article uses your title as written; the extra ones are new angles on the same subject (a different search question each), never the same article reworded.
- **Modes**: *Off* or *Draft*. The checklist in the editor ("Before you publish") is for you: 900+ words, the search phrase in the title, first paragraph and a heading, 5+ different headings, 2+ links to your service pages, no stock AI phrases, no claims of personal experience ("I", "in my years"), no dollar amounts, not too similar to an existing article. A missing photo or a title/description a few characters off is only a warning.
- **Write one article now** runs the next title immediately (save your changes first).
- A title that fails 3 times (for example the AI is busy) is skipped so it cannot block the list; the panel shows the reason. After a failure the worker retries within about 2 hours.
- If the Cloudflare free plan reports too many subrequests, lower the worker variable `CRON_SUBREQUEST_LIMIT` to 30.

## Why several articles on one topic are different articles
Two articles on the same search question compete with each other and look like copied content. The generator therefore plans *angles* (cost drivers, how to prepare, mistakes, how to choose...) and warns when a title is too close to an existing one.

## What the prompt will not do
The AI is told it is an AI drafting for a human editor: it must not claim a past career or personal experience, must not present an example as a real customer (examples are labeled as hypothetical), must not invent numbers or sources, and must leave out any fact it is unsure of. Your review is still the real safeguard.

## Honest limits
- Nobody can guarantee a ranking. Following Google's policies keeps the site eligible and healthy; position depends on how useful the content is compared with everything else.
- The model writes decent drafts, not finished work: always read before publishing. The checklist catches missing keywords, stock AI phrases, dollar amounts and near-duplicates; it cannot judge truth.
- Search volume is not known: the AI proposes natural search phrases. After a few weeks look at Search Console > Performance > Queries and write more about what already gets impressions.
- Change the AI model with the `AI_MODEL` variable (default `@cf/meta/llama-3.3-70b-instruct-fp8-fast`).
