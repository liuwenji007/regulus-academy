import type { ApiFetch } from '../../../../web/src/lib/api-fetch.ts'
import { embeddedSignal } from '../../../../web/src/lib/app-hash.ts'
import { getActiveUserId } from '../../../../web/src/lib/profile.ts'

export const proxyFetch: ApiFetch = async (path, init) => {
  const method = (init?.method || 'GET').toUpperCase()
  const headers = new Headers(init?.headers)
  headers.set('x-regulus-method', method)
  const learner = getActiveUserId()
  if (learner && path !== '/api/users/current') {
    headers.set('x-regulus-learner', encodeURIComponent(learner))
  }
  const scope = embeddedSignal()
  const signal =
    scope && init?.signal ? AbortSignal.any([scope, init.signal]) : (scope ?? init?.signal)
  const body = init?.body
  if (path.startsWith('/api/session/message/stream')) {
    return fetch('/api/regulus-academy/session-stream', {
      method: 'POST',
      headers,
      signal,
      body: typeof body === 'string' || body instanceof Blob ? body : undefined,
    })
  }
  if (path.startsWith('/api/aside/ask/stream')) {
    return fetch('/api/regulus-academy/aside-stream', {
      method: 'POST',
      headers,
      signal,
      body: typeof body === 'string' || body instanceof Blob ? body : undefined,
    })
  }
  if (body instanceof FormData) {
    return fetch(`/api/regulus-academy/upload?path=${encodeURIComponent(path)}`, {
      method: 'POST',
      headers,
      signal,
      body,
    })
  }
  const target = `/api/regulus-academy/proxy?path=${encodeURIComponent(path)}`
  return fetch(target, {
    method: method === 'GET' || method === 'HEAD' ? 'GET' : 'POST',
    headers,
    signal,
    body: method === 'GET' || method === 'HEAD' ? undefined : body,
  })
}
