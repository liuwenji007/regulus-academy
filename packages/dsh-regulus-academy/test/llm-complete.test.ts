import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Academy } from '../src/host/academy.ts'
import { handleApi } from '../src/host/api.ts'
import { AcademyDb } from '../src/host/db.ts'
import { completer, type LlmRuntime, type LlmStreamChunk } from '../src/host/llm.ts'
import { loadTriggers } from '../src/host/triggers.ts'

const assets = join(import.meta.dirname, '../assets')
const model = { provider: 'deepseek-account', model: 'deepseek-flash' }

function streamOf(chunks: LlmStreamChunk[]): LlmRuntime {
  return {
    async *stream() {
      for (const chunk of chunks) yield chunk
    },
  }
}

describe('dsh completer', () => {
  it('sends a user turn when the coach history is empty', async () => {
    let seen: unknown[] = []
    const llm: LlmRuntime = {
      async *stream(options) {
        seen = options.messages
        yield { type: 'text-delta', text: '开场讲解' }
      },
    }
    const text = await completer(llm, model)('先讲解这个节点', [])
    expect(text).toBe('开场讲解')
    expect(seen.length).toBeGreaterThan(0)
    expect(seen[0]).toMatchObject({ role: 'user' })
  })

  it('surfaces the provider finish error instead of an empty-content message', async () => {
    const llm = streamOf([
      {
        type: 'finish',
        reason: {
          kind: 'error',
          failure: {
            message: 'DeepSeek Messages messages must not be empty',
            code: 'INVALID_REQUEST',
          },
        },
      },
    ])
    await expect(completer(llm, model)('先讲解这个节点', [])).rejects.toThrow(
      'DeepSeek Messages messages must not be empty',
    )
  })

  it('reads assembled block-end text when the adapter omitted deltas', async () => {
    const llm = streamOf([
      { type: 'block-end', block: { type: 'text', text: '节点讲解' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ])
    await expect(
      completer(llm, model)('先讲解这个节点', [{ role: 'user', text: '开始' }]),
    ).resolves.toBe('节点讲解')
  })
})

describe('empty coach session recovery', () => {
  function setup(
    complete: () => (system: string, messages: { role: string; text: string }[]) => Promise<string>,
  ) {
    loadTriggers(assets)
    const dir = mkdtempSync(join(tmpdir(), 'regulus-llm-'))
    const academy = new Academy(new AcademyDb(join(dir, 'academy.db')), assets)
    return {
      academy,
      deps: {
        academy,
        assetsDir: assets,
        complete,
        modelName: () => 'm',
      },
    }
  }

  it('rebuilds the opening explanation when a previous start left an empty session', async () => {
    let calls = 0
    const { academy, deps } = setup(() => async () => {
      calls += 1
      if (calls === 1) throw new Error('模型没有返回内容')
      return '补上的开场讲解'
    })
    const user = academy.createUser('测试')
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const first = await handleApi(
      deps,
      new Request('http://regulus.local/api/session/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ domainId: domain.id, nodeKey: 'goroutine_basics' }),
      }),
      '/api/session/start',
      'POST',
    )
    expect(first.status).toBe(400)

    const active = await handleApi(
      deps,
      new Request('http://regulus.local/api/sessions/active', {
        headers: { 'x-user-id': user.id },
      }),
      `/api/sessions/active?domainId=${domain.id}&nodeKey=goroutine_basics`,
      'GET',
    )
    expect(await active.json()).toEqual({ sessionId: null })

    const retry = await handleApi(
      deps,
      new Request('http://regulus.local/api/session/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ domainId: domain.id, nodeKey: 'goroutine_basics' }),
      }),
      '/api/session/start',
      'POST',
    )
    expect(retry.status).toBe(200)
    const body = (await retry.json()) as { content?: string; resumed?: boolean }
    expect(body.content).toBe('补上的开场讲解')
    expect(body.resumed).not.toBe(true)
    expect(calls).toBe(2)
  })

  it('rebuilds the opening explanation when the coach page opens an empty session', async () => {
    let calls = 0
    const { academy, deps } = setup(() => async () => {
      calls += 1
      if (calls === 1) throw new Error('模型没有返回内容')
      return '补上的开场讲解'
    })
    const user = academy.createUser('测试')
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const first = await handleApi(
      deps,
      new Request('http://regulus.local/api/session/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ domainId: domain.id, nodeKey: 'goroutine_basics' }),
      }),
      '/api/session/start',
      'POST',
    )
    expect(first.status).toBe(400)
    const empty = academy.latestSession(user.id, domain.id, 'goroutine_basics')
    expect(empty).toBeTruthy()
    expect(academy.messages(empty!.id)).toEqual([])

    const opened = await handleApi(
      deps,
      new Request(`http://regulus.local/api/session/${empty!.id}`, {
        headers: { 'x-user-id': user.id },
      }),
      `/api/session/${empty!.id}`,
      'GET',
    )
    expect(opened.status).toBe(200)
    const body = (await opened.json()) as { messages?: { role: string; content: string }[] }
    expect(body.messages).toEqual([
      expect.objectContaining({ role: 'assistant', content: '补上的开场讲解' }),
    ])
    expect(calls).toBe(2)
  })

  it('does not offer continue-practice for an empty unfinished session', async () => {
    const { academy, deps } = setup(() => async () => {
      throw new Error('模型没有返回内容')
    })
    const user = academy.createUser('测试')
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const first = await handleApi(
      deps,
      new Request('http://regulus.local/api/session/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ domainId: domain.id, nodeKey: 'goroutine_basics' }),
      }),
      '/api/session/start',
      'POST',
    )
    expect(first.status).toBe(400)

    const shortcuts = await handleApi(
      deps,
      new Request('http://regulus.local/api/learning/shortcuts', {
        headers: { 'x-user-id': user.id },
      }),
      '/api/learning/shortcuts',
      'GET',
    )
    const body = (await shortcuts.json()) as {
      lastLesson: { canResume: boolean; sessionId: string } | null
    }
    expect(body.lastLesson?.canResume).toBe(false)
  })
})
