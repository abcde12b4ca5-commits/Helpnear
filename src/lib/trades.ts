import starter from '../config/starter-categories.json'

// Every trade that is open today (enabled in firebase/seed/data.mjs). The JSON is rewritten from the seed at the start of every build (scripts/sync-starter.mjs),
// so the home page tiles always match the public service pages. Each tile links to its own public page, which also gives search engines a link to every service.
export const TRADES: [string, string][] = (starter as { id: string; name: string; enabled: boolean }[]).filter((c) => c.enabled).map((c) => [c.id, c.name])
