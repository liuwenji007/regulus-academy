import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ProgressStore } from '../src/host/store.ts'

describe('progress store', () => {
  it('round-trips and replaces an unreadable file', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'regulus-store-')), 'state.json')
    const store = new ProgressStore(file)
    store.update((state) => {
      state.workspaceId = 'ws'
      state.progress['go-concurrency'] = {
        goroutine_basics: { status: 'completed', layer: 'entry' },
      }
    })
    expect(store.load().workspaceId).toBe('ws')
    writeFileSync(file, '{')
    expect(store.load().workspaceId).toBe('')
    expect(store.load().version).toBe(1)
  })
})
