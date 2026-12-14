// @vitest-environment node
// Guards against the drift this project suffered before: stray copies of files, empty stubs, documented-but-missing config.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'
import { describe, expect, it } from 'vitest'

const SKIP = new Set(['node_modules', 'dist', '.git', '.wrangler', 'zip'])
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p)
  }
  return out
}
const files = walk('.').map((p) => p.replace(/^\.\//, ''))
const code = files.filter((f) => ['.ts', '.tsx', '.mjs'].includes(extname(f)))

describe('repository hygiene', () => {
  it('has no two files whose names differ only by upper/lower case (breaks Windows and macOS checkouts)', () => {
    const seen = new Map<string, string>()
    const clashes: string[] = []
    for (const f of files) { const k = f.toLowerCase(); const prev = seen.get(k); if (prev) clashes.push(`${prev} <-> ${f}`); else seen.set(k, f) }
    expect(clashes).toEqual([])
  })

  it('has no empty or placeholder source files', () => {
    const stubs = code.filter((f) => { const t = readFileSync(f, 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '').trim(); return t === '' || /^export\s*\{\s*\}\s*;?$/.test(t) })
    expect(stubs).toEqual([])
  })

  it('keeps source code out of the project root (it belongs in src/, worker/, scripts/ or tests/)', () => {
    const allowed = new Set(['vite.config.ts', 'vitest.config.ts', 'playwright.config.ts', 'playwright.live.config.ts', 'eslint.config.js', 'postcss.config.js', 'tailwind.config.js'])
    const stray = files.filter((f) => !f.includes('/') && /\.(tsx?|mjs|jsx?)$/.test(f) && !allowed.has(f))
    expect(stray).toEqual([])
  })

  it('documents every VITE_ variable the app reads in .env.example', () => {
    expect(existsSync('.env.example')).toBe(true)
    const example = readFileSync('.env.example', 'utf8')
    const used = new Set<string>()
    for (const f of code.filter((x) => x.startsWith('src/'))) for (const m of readFileSync(f, 'utf8').matchAll(/import\.meta\.env\.(VITE_[A-Z0-9_]+)/g)) used.add(m[1])
    expect([...used].filter((v) => !example.includes(v)).sort()).toEqual([])
  })

  it('keeps the integration-test mock of src/lib/firebase.ts complete (a missing export only shows up on the emulator, in CI)', () => {
    const real = [...readFileSync('src/lib/firebase.ts', 'utf8').matchAll(/export\s+(?:async\s+)?(?:const|let|function|class)\s+([A-Za-z0-9_]+)/g)].map((m) => m[1])
    const test = readFileSync('tests/integration/data-layer.test.ts', 'utf8')
    const mock = test.slice(test.indexOf("vi.mock('../../src/lib/firebase'"), test.indexOf('\n', test.indexOf("vi.mock('../../src/lib/firebase'")))
    expect(real.filter((n) => !new RegExp(`\\b${n}\\b`).test(mock))).toEqual([])
  })

  it('has the config files the documentation relies on', () => {
    for (const f of ['.gitignore', '.env.example', '.firebaserc', '.github/workflows/ci.yml', 'firebase/firestore.rules', 'firebase/firestore.indexes.json']) expect(existsSync(f), f).toBe(true)
  })
})
