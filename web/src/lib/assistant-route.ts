import { currentHash } from './app-hash'

export function isAssistantRoute(hash = currentHash().slice(1) || '/'): boolean {
  return /^\/assistant(?:\/|$|\?)/.test(hash)
}
