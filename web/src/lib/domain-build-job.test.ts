import { afterEach, expect, it, vi } from 'vitest'
import { enableEmbeddedApp, resetEmbeddedApp } from './app-hash'
import { setActiveProfile } from './profile'
import { isAppBusy } from './app-busy'
import { pollDomainJob } from './api'
import {
  getDomainBuildJob,
  resetDomainBuildJob,
  resumePendingDomainBuildJob,
  savePendingBuild,
  tryStartDomainBuildJob,
} from './domain-build-job'

function mount(id: string) {
  resetEmbeddedApp()
  resetDomainBuildJob()
  enableEmbeddedApp()
  setActiveProfile({ id, displayName: id })
}

afterEach(() => {
  resetEmbeddedApp()
  resetDomainBuildJob()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('resumes a saved build only when the original learner returns', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key),
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  vi.stubGlobal('window', globalThis)
  vi.useFakeTimers()
  const request = vi.fn(async () => Response.json({ status: 'failed', error: 'test' }))
  vi.stubGlobal('fetch', request)
  mount('A')
  tryStartDomainBuildJob('topic A')
  savePendingBuild({ jobId: 'a', topic: 'topic A' })
  mount('B')
  await resumePendingDomainBuildJob()
  expect(isAppBusy()).toBe(false)
  expect(getDomainBuildJob()).toBeNull()
  expect(request).not.toHaveBeenCalled()
  mount('A')
  await resumePendingDomainBuildJob()
  expect(request).toHaveBeenCalledOnce()
  expect(getDomainBuildJob()?.topic).toBe('topic A')
  expect(storage.size).toBe(0)
})

it('ignores a response received after a switch, even if the transport ignores abort', async () => {
  const response = Promise.withResolvers<Response>()
  vi.stubGlobal('fetch', () => response.promise)
  const update = vi.fn()
  mount('A')
  const polling = pollDomainJob('a', update)
  mount('B')
  response.resolve(Response.json({ status: 'done' }))
  await expect(polling).rejects.toMatchObject({ name: 'AbortError' })
  expect(update).not.toHaveBeenCalled()
})

it('does not poll again after the panel closes between requests', async () => {
  vi.useFakeTimers()
  const request = vi.fn(async () => Response.json({ status: 'running' }))
  vi.stubGlobal('fetch', request)
  mount('A')
  const polling = pollDomainJob('a', () => resetEmbeddedApp())
  const stopped = expect(polling).rejects.toMatchObject({ name: 'AbortError' })
  await vi.runAllTimersAsync()
  await stopped
  expect(request).toHaveBeenCalledOnce()
})
