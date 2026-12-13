// readJson is the first thing every worker route does with a request body: it must never crash and must not read a body that is declared too big.
import { describe, expect, it, vi } from 'vitest'
import { readJson } from '../../worker/src/google'

const req = (body: string, headers: Record<string, string> = {}) => new Request('https://x/api', { method: 'POST', body, headers })

describe('readJson', () => {
  it('returns a plain object, and {} for anything else (bad JSON, null, arrays, strings)', async () => {
    expect(await readJson(req('{"a":1}'))).toEqual({ a: 1 })
    for (const bad of ['{', 'null', '[1]', '"s"', '', '42']) expect(await readJson(req(bad))).toEqual({})
  })
  it('does not even read a body whose declared length is over 100 KB', async () => {
    const r = req('{"a":1}', { 'content-length': '100001' })
    const text = vi.spyOn(r, 'text')
    expect(await readJson(r)).toEqual({})
    expect(text).not.toHaveBeenCalled()
  })
  it('still caps a body that does not declare its length', async () => {
    expect(await readJson(req(JSON.stringify({ a: 'x'.repeat(100_001) })))).toEqual({})
  })
})
