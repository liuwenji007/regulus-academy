import { currentHash } from './app-hash'

export function isCoachRoute(hash = currentHash().slice(1) || '/'): boolean {
  return /^\/coach\/[^/]+/.test(hash)
}
