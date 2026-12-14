// Keeps src/config/starter-categories.json (the list the admin "update services" button and the home page tiles read) identical to the services in firebase/seed/data.mjs.
// Runs at the start of every build, so opening or closing a service for the public site is one edit: change `enabled` in firebase/seed/data.mjs.
import { writeFile } from 'node:fs/promises'
import { categories } from '../firebase/seed/data.mjs'

await writeFile(new URL('../src/config/starter-categories.json', import.meta.url), JSON.stringify(categories))
console.log(`synced ${categories.length} services (${categories.filter((c) => c.enabled).length} open)`)
