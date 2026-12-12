// POST /categories: the service list, read from Firestore at most once per 10 minutes per worker instance instead of once per visitor.
// Why: the list is the same for everybody and rarely changes, but every new browser used to read ALL category documents (62 in the seed file)
// from Firestore. On the free Spark plan (50,000 reads a day) that alone could use up the whole day with about a thousand new visitors.
// The data is public anyway (the Firestore rules let anyone read categories). If this route fails the app reads Firestore directly, as before.
import { docsUrl, fsBool, fsFetch, fsString, fsStrings, parseServiceAccount, type Env, type FsFields } from './google'

const TTL_MS = 10 * 60_000
let memo: { at: number; body: string } | null = null
export const resetCategoriesCache = (): void => { memo = null }

interface DocRow { name: string; fields?: FsFields }

async function readAll(env: Env): Promise<string | null> {
  const sa = parseServiceAccount(env)
  const rows: DocRow[] = []
  let token = ''
  for (let page = 0; page < 3; page++) { // 300 per page: the list is far smaller, the loop only guards against a runaway
    const res = await fsFetch(sa, `${docsUrl(env.FIREBASE_PROJECT_ID)}/categories?pageSize=300${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`)
    if (!res.ok) return null
    const json = (await res.json()) as { documents?: DocRow[]; nextPageToken?: string }
    rows.push(...(json.documents ?? []))
    token = json.nextPageToken ?? ''
    if (!token) break
  }
  return JSON.stringify(rows.map((d) => ({
    id: d.name.split('/').pop() ?? '',
    name: fsString(d.fields, 'name'),
    enabled: fsBool(d.fields, 'enabled'),
    riskLevel: fsString(d.fields, 'riskLevel') || 'low',
    requiresLicenseCheck: fsBool(d.fields, 'requiresLicenseCheck'),
    allowedServices: fsStrings(d.fields, 'allowedServices'),
    blockedKeywords: fsStrings(d.fields, 'blockedKeywords'),
    notes: fsString(d.fields, 'notes'),
    disabledStates: fsStrings(d.fields, 'disabledStates'),
  })))
}

const upstreamError = (cors: Record<string, string>): Response => new Response(JSON.stringify({ error: 'upstream error' }), { status: 502, headers: { 'content-type': 'application/json', ...cors } })

export async function handleCategories(env: Env, cors: Record<string, string>): Promise<Response> {
  const now = Date.now()
  if (!memo || now - memo.at >= TTL_MS) {
    const body = await readAll(env).catch(() => null)
    if (body) memo = { at: now, body }
    else if (!memo) return upstreamError(cors)
    // else: Firestore is busy or its daily allowance is used up: keep serving the last list instead of failing
  }
  if (!memo) return upstreamError(cors)
  return new Response(memo.body, { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=60', ...cors } })
}
