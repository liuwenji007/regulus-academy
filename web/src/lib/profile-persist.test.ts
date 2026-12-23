import { afterEach, describe, expect, it } from 'vitest'
import { enableEmbeddedApp, resetEmbeddedApp } from './app-hash'
import { getActiveProfile, setActiveProfile } from './profile'

function installStorage() {
  const store = new Map<string, string>()
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
  }
  Object.defineProperty(globalThis, 'localStorage', { value: localStorage, configurable: true })
  return store
}

describe('embedded profile persistence', () => {
  afterEach(() => {
    resetEmbeddedApp()
  })

  it('does not write the embed learner into shared localStorage', () => {
    const store = installStorage()
    enableEmbeddedApp()
    setActiveProfile({ id: 'dsh-account-a', displayName: '本地学习者' })
    expect(getActiveProfile()?.id).toBe('dsh-account-a')
    expect(store.has('regulus:activeProfile')).toBe(false)
    expect(store.has('regulus:knownProfiles')).toBe(false)
  })
})
