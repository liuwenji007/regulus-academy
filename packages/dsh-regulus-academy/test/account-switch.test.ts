import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { apply } from '../src/index.ts'

it('ignores out-of-order bindings, rejects stale page submissions and retries failed reads', async () => {
  const old = Promise.withResolvers<{ userId: string }>()
  const read = vi.fn(async () => ({ userId: 'new' })).mockReturnValueOnce(old.promise)
  const account = {
    getState: async () => ({ status: 'credential-stored' }),
    getDeviceIdentity: read,
  }
  type Host = Parameters<typeof apply>[0]
  type Route = { path: string; fetch(request: Request): Promise<Response> }
  const routes = new Map<string, Route>()
  let rebind: () => void = () => {}
  const host: Host = {
    llm: {
      stream: async function* () {
        yield { type: 'done' }
      },
    },
    get: (name) => (name === 'deepseekAccount' ? account : undefined),
    effect: (run) => {
      run()
    },
    inject: ([name], run) => {
      if (name === 'deepseekAccount') rebind = () => run(host)
      else run(host)
    },
    connection: {
      fetch: {
        register: (route) => {
          const endpoint = route as Route
          routes.set(endpoint.path, endpoint)
          return () => routes.delete(endpoint.path)
        },
      },
    },
  }
  const current = () => {
    const proxy = routes.get('/api/regulus-academy/proxy')
    if (!proxy) throw new Error('missing proxy')
    return proxy.fetch(new Request('http://local/proxy?path=/api/users/current'))
  }
  vi.stubEnv('DSH_HOME', mkdtempSync(join(tmpdir(), 'regulus-account-')))
  try {
    apply(host)
    await Promise.resolve()
    rebind()
    expect(await (await current()).json()).toMatchObject({ id: 'dsh-account-new' })
    old.resolve({ userId: 'old' })
    await new Promise((resolve) => setImmediate(resolve))
    expect(await (await current()).json()).toMatchObject({ id: 'dsh-account-new' })
    expect(routes.size).toBe(4)
    for (const route of routes.values()) {
      const response = await route.fetch(
        new Request(`http://local${route.path}`, {
          headers: { 'x-regulus-learner': 'dsh-account-old' },
          method: 'POST',
        }),
      )
      expect(response.status).toBe(409)
    }
    read.mockRejectedValueOnce(new Error('temporary'))
    rebind()
    expect((await current()).status).toBe(503)
    expect(await (await current()).json()).toMatchObject({ id: 'dsh-account-new' })
  } finally {
    vi.unstubAllEnvs()
  }
})
