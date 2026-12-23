import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableEmbeddedApp, resetEmbeddedApp } from '../../../web/src/lib/app-hash.ts'
import { clearActiveProfile, setActiveProfile } from '../../../web/src/lib/profile.ts'
import { proxyFetch } from '../src/client/proxy.ts'
import { scopeProductCss } from '../src/client/scope-css.ts'

describe('DSH workspace isolation', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('scopes width rules to the panel, keeps motion preferences and isolates animation names', () => {
    const css = scopeProductCss(`
      /* layout */
      @media (max-width: 900px) { .aside-panel { width: 100% } }
      @media (prefers-reduced-motion: reduce) { * { animation: none } }
      @keyframes spin { to { transform: rotate(360deg) } }
      .loader { animation: spin 1s infinite }
      body.has-tree-session-overlay { overflow: hidden }
    `)
    expect(css).toContain('@container (max-width: 900px) { .ra-product .aside-panel')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).toContain('@keyframes ra-spin')
    expect(css).toContain('animation: ra-spin')
    expect(css).toContain('.ra-product.has-tree-session-overlay')
    expect(css).not.toContain('.ra-product @')
  })

  it('pins requests to the mounted learner but leaves account polling independent', async () => {
    const requests: RequestInit[] = []
    vi.stubGlobal('fetch', async (_url: string, options: RequestInit) => {
      requests.push(options)
      return new Response('{}')
    })
    vi.stubGlobal('localStorage', { removeItem: vi.fn() })
    enableEmbeddedApp()
    try {
      setActiveProfile({ id: 'dsh-account-A', displayName: 'A' })
      await proxyFetch('/api/users/current')
      await proxyFetch('/api/users/profile', { method: 'POST' })
      await proxyFetch('/api/session/message/stream', { method: 'POST' })
      await proxyFetch('/api/aside/ask/stream', { method: 'POST' })
      await proxyFetch('/api/domain/build/from-source', { method: 'POST', body: new FormData() })
      expect(new Headers(requests[0].headers).has('x-regulus-learner')).toBe(false)
      for (const request of requests.slice(1)) {
        expect(new Headers(request.headers).get('x-regulus-learner')).toBe('dsh-account-A')
      }
    } finally {
      resetEmbeddedApp()
      clearActiveProfile()
    }
    expect(requests.every((request) => request.signal?.aborted)).toBe(true)
  })

  it('only sends explicit Academy requests through the plugin proxy', async () => {
    const host = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', host)
    await proxyFetch('/api/users/current')
    await proxyFetch('/api/aside/ask/stream', { method: 'POST', body: '{}' })
    await fetch('/api/users/current')
    expect(host).toHaveBeenNthCalledWith(
      1,
      '/api/regulus-academy/proxy?path=%2Fapi%2Fusers%2Fcurrent',
      expect.objectContaining({ method: 'GET' }),
    )
    expect(host).toHaveBeenNthCalledWith(
      2,
      '/api/regulus-academy/aside-stream',
      expect.objectContaining({ method: 'POST', body: '{}' }),
    )
    expect(host).toHaveBeenNthCalledWith(3, '/api/users/current')
  })
})
