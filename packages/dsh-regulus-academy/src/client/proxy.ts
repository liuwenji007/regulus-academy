const PREFIXES = [
  '/api/users',
  '/api/domains',
  '/api/domain',
  '/api/session',
  '/api/sessions',
  '/api/user/',
  '/api/learning/',
  '/api/llm/',
  '/api/cloud/',
  '/api/gateway/',
  '/api/aside/',
  '/api/planning/',
  '/api/coach/',
  '/api/search/',
  '/api/channel/',
]

function regulusPath(url: string): string | null {
  const parsed = new URL(url, location.origin)
  if (
    !PREFIXES.some((prefix) => parsed.pathname === prefix || parsed.pathname.startsWith(prefix))
  ) {
    return null
  }
  return `${parsed.pathname}${parsed.search}`
}

export function installApiProxy(): () => void {
  const original = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = regulusPath(raw)
    if (!path) return original(input, init)
    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const headers = new Headers(
      init?.headers || (input instanceof Request ? input.headers : undefined),
    )
    headers.set('x-regulus-method', method)
    const body = init?.body ?? (input instanceof Request ? await input.clone().blob() : undefined)
    if (path.startsWith('/api/session/message/stream')) {
      return original('/api/regulus-academy/session-stream', {
        method: 'POST',
        headers,
        body: typeof body === 'string' || body instanceof Blob ? body : undefined,
      })
    }
    if (path.startsWith('/api/aside/ask/stream')) {
      return original('/api/regulus-academy/aside-stream', {
        method: 'POST',
        headers,
        body: typeof body === 'string' || body instanceof Blob ? body : undefined,
      })
    }
    if (body instanceof FormData) {
      return original(`/api/regulus-academy/upload?path=${encodeURIComponent(path)}`, {
        method: 'POST',
        headers,
        body,
      })
    }
    const target = `/api/regulus-academy/proxy?path=${encodeURIComponent(path)}`
    return original(target, {
      method: method === 'GET' || method === 'HEAD' ? 'GET' : 'POST',
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
    })
  }
  return () => {
    window.fetch = original
  }
}
