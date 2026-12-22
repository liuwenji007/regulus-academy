import { currentHash, isEmbeddedApp, setEmbeddedHash } from './app-hash'

export function navigateHash(hash: string, opts?: { reload?: boolean }): void {
  const next = hash.startsWith('#') ? hash : `#${hash}`
  if (isEmbeddedApp()) {
    if (currentHash() === next) {
      if (opts?.reload) setEmbeddedHash(next, true)
      return
    }
    setEmbeddedHash(next, true)
    return
  }
  if (location.hash === next) {
    if (opts?.reload) window.dispatchEvent(new HashChangeEvent('hashchange'))
    return
  }
  location.hash = next
}

export function replaceCoachHashSession(sessionId: string): void {
  const next = `#/coach/${sessionId}`
  replaceAppHash(next)
}

export function replaceAppHash(next: string): void {
  if (currentHash() === next) return
  if (isEmbeddedApp()) {
    setEmbeddedHash(next, false)
    return
  }
  history.replaceState(null, '', `${location.pathname}${location.search}${next}`)
}

export function navigateToCoach(sessionId: string): void {
  const next = `#/coach/${sessionId}`
  const same = currentHash() === next
  navigateHash(next, { reload: same })
}
