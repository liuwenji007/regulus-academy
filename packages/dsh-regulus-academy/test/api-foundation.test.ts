import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { scopeProductCss } from '../src/client/scope-css.ts'
import { Academy } from '../src/host/academy.ts'
import { handleApi } from '../src/host/api.ts'
import { AcademyDb } from '../src/host/db.ts'
import { extractPdfText } from '../src/host/pdf.ts'
import { zipStore } from '../src/host/zip.ts'

const assets = join(import.meta.dirname, '../assets')

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'regulus-api-'))
  const academy = new Academy(new AcademyDb(join(dir, 'academy.db')), assets)
  return {
    academy,
    deps: {
      academy,
      assetsDir: assets,
      complete: () => async () => 'ok',
      modelName: () => 'test-model',
    },
  }
}

describe('foundation api', () => {
  it('seeds builtin courses for a new profile', async () => {
    const { academy, deps } = setup()
    const created = await handleApi(
      deps,
      new Request('http://regulus.local/api/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ displayName: '小林' }),
      }),
      '/api/users',
      'POST',
    )
    const user = (await created.json()) as { id: string }
    const listed = await handleApi(
      deps,
      new Request('http://regulus.local/api/domains', { headers: { 'x-user-id': user.id } }),
      '/api/domains',
      'GET',
    )
    const body = (await listed.json()) as { domains: { slug: string }[] }
    expect(body.domains.map((item) => item.slug).sort()).toEqual([
      'go-concurrency',
      'prompt-design',
      'python-quickstart',
      'rust-quickstart',
    ])
    expect(academy.listDomains(user.id)).toHaveLength(4)
  })

  it('extracts text from a simple PDF and scopes product CSS', async () => {
    const pdf = Buffer.from('%PDF-1.1\nBT (Hello PDF) Tj ET\n%%EOF')
    expect(await extractPdfText(pdf)).toContain('Hello PDF')
    const scoped = scopeProductCss(':root{--brand:red} body{margin:0} .card{padding:8px}')
    expect(scoped).toContain('.ra-product')
    expect(scoped).toContain('.ra-product .card')
    expect(scoped.includes('} body{') || scoped.includes('}body{')).toBe(false)
    const zip = zipStore([{ name: 'a.txt', data: 'hi' }])
    expect(Buffer.from(zip).subarray(0, 2).toString()).toBe('PK')
  })
})
