let embedded = false
let hash = '#/'
const listeners = new Set<() => void>()

export function enableEmbeddedApp(): void {
  embedded = true
  hash = '#/'
}

export function isEmbeddedApp(): boolean {
  return embedded
}

export function currentHash(): string {
  return embedded ? hash : location.hash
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
  embedded = false
}
