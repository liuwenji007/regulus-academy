let scope: AbortController | undefined

let hash = '#/'
const listeners = new Set<() => void>()

/** Captured by work that may outlive a DSH account switch or panel close. */
export function embeddedSignal(): AbortSignal | undefined {
  return scope?.signal
}

export function enableEmbeddedApp(): void {
  scope?.abort()
  scope = new AbortController()
  hash = '#/'
}

export function isEmbeddedApp(): boolean {
  return !!scope
}

export function currentHash(): string {
  return scope ? hash : location.hash
}

export function setEmbeddedHash(next: string, notify: boolean): void {
  hash = next.startsWith('#') ? next : `#${next}`
  if (notify) {
    for (const listener of listeners) listener()
  }
}

export function onEmbeddedHash(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function resetEmbeddedApp(): void {
  listeners.clear()
  hash = '#/'
  scope?.abort()
  scope = undefined
}
