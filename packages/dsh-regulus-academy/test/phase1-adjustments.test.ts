import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Academy } from '../src/host/academy.ts'
import { handleApi } from '../src/host/api.ts'
import { looksLikeLearningSignal, recordChatSignal } from '../src/host/chat-signals.ts'
import { Coach } from '../src/host/coach.ts'
import { AcademyDb } from '../src/host/db.ts'
import { IdentityStore } from '../src/host/identity.ts'
import { loadTriggers } from '../src/host/triggers.ts'
import { assertPublicHttpUrl } from '../src/host/url-guard.ts'

const assets = join(import.meta.dirname, '../assets')

function setup(
  complete: () => (
    system: string,
    messages: { role: string; text: string }[],
  ) => Promise<string> = () => async () => 'ok',
) {
  loadTriggers(assets)
  const dir = mkdtempSync(join(tmpdir(), 'regulus-phase1-'))
  const academy = new Academy(new AcademyDb(join(dir, 'academy.db')), assets)
  return {
    academy,
    deps: {
      academy,
      assetsDir: assets,
      complete,
      modelName: () => 'test-model',
    },
  }
}

describe('phase 1 correctness', () => {
  it('does not light a node when mastery JSON cannot be parsed', async () => {
    const { academy } = setup()
    const user = academy.createUser('测试')
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const session = academy.createSession(user.id, domain, 'goroutine_basics')
    const coach = new Coach(academy, assets, async (system) => {
      if (system.includes('是否已经掌握')) return 'not-json'
      return '讲解'
    })
    await coach.begin(session)
    const result = await coach.handle(academy.getSession(session.id)!, '已经掌握')
    expect(result.phase).not.toBe('completed')
    expect(academy.progress(user.id, domain.id).some((item) => item.status === 'completed')).toBe(
      false,
    )
  })

  it('writes plan_ready and treats legacy planned as ready', async () => {
    const { academy, deps } = setup(() => async (system) => {
      if (system.includes('生成行动规划')) {
        return JSON.stringify({
          situation_summary: '先把今天的学习收成一件事',
          focus: { today_learning: { title: 'goroutine' } },
        })
      }
      return JSON.stringify({ reply: '继续说', ready_to_plan: false })
    })
    const user = academy.createUser('测试')
    const started = await handleApi(
      deps,
      new Request('http://regulus.local/api/planning/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ forceNew: true }),
      }),
      '/api/planning/start',
      'POST',
    )
    const session = (await started.json()) as { sessionId: string }
    const planned = await handleApi(
      deps,
      new Request('http://regulus.local/api/planning/message', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ sessionId: session.sessionId, content: '请整理方案' }),
      }),
      '/api/planning/message',
      'POST',
    )
    const body = (await planned.json()) as { phase: string }
    expect(body.phase).toBe('plan_ready')

    academy.db.run(`UPDATE planning_sessions SET phase = 'planned' WHERE id = ?`, [
      session.sessionId,
    ])
    const active = await handleApi(
      deps,
      new Request('http://regulus.local/api/planning/active', {
        headers: { 'x-user-id': user.id },
      }),
      '/api/planning/active',
      'GET',
    )
    expect(((await active.json()) as { phase: string }).phase).toBe('plan_ready')
  })

  it('keeps chatting after a plan unless the user asks to update it', async () => {
    let synthesize = 0
    const { academy, deps } = setup(() => async (system) => {
      if (system.includes('生成行动规划')) {
        synthesize += 1
        return JSON.stringify({ situation_summary: `方案${synthesize}`, focus: {} })
      }
      return JSON.stringify({ reply: '我在听', ready_to_plan: false })
    })
    const user = academy.createUser('测试')
    const started = await handleApi(
      deps,
      new Request('http://regulus.local/api/planning/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ forceNew: true }),
      }),
      '/api/planning/start',
      'POST',
    )
    const session = (await started.json()) as { sessionId: string }
    await handleApi(
      deps,
      new Request('http://regulus.local/api/planning/message', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ sessionId: session.sessionId, content: '请整理方案' }),
      }),
      '/api/planning/message',
      'POST',
    )
    const chat = await handleApi(
      deps,
      new Request('http://regulus.local/api/planning/message', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ sessionId: session.sessionId, content: '今天有点累' }),
      }),
      '/api/planning/message',
      'POST',
    )
    const body = (await chat.json()) as { phase: string; synthesized?: boolean; content: string }
    expect(body.phase).toBe('plan_ready')
    expect(body.synthesized).toBeFalsy()
    expect(body.content).toContain('我在听')
    expect(synthesize).toBe(1)
  })

  it('rejects loopback and private ingest URLs', async () => {
    await expect(assertPublicHttpUrl('http://127.0.0.1/secret')).rejects.toThrow(/内网|本机/)
    await expect(assertPublicHttpUrl('http://192.168.1.8/admin')).rejects.toThrow(/内网|本机/)
    await expect(assertPublicHttpUrl('http://localhost/x')).rejects.toThrow(/内网|本机/)
  })
})

describe('phase 1 identity and signals', () => {
  it('opens a default learner when the embed request has no user header', async () => {
    const { academy, deps } = setup()
    const identity = new IdentityStore(academy)
    identity.bind({ learnerId: 'dsh-local', displayName: '本地学习者', listening: true })
    const listed = await handleApi(
      { ...deps, defaultUserId: () => identity.learnerId() },
      new Request('http://regulus.local/api/domains'),
      '/api/domains',
      'GET',
    )
    const body = (await listed.json()) as { domains: { slug: string }[] }
    expect(body.domains.length).toBeGreaterThan(0)
    expect(academy.getUser('dsh-local')).toBeTruthy()
  })

  it('ignores a stale x-user-id when the host has a default learner', async () => {
    const { academy, deps } = setup()
    const identity = new IdentityStore(academy)
    identity.bind({ learnerId: 'dsh-account-b', displayName: '账号B', listening: true })
    academy.ensureUser('dsh-account-a', '账号A')
    academy.seedBuiltins('dsh-account-a')
    recordChatSignal(academy, {
      userId: 'dsh-account-a',
      concept: 'GMP',
      sessionId: 's1',
    })
    const listed = await handleApi(
      { ...deps, defaultUserId: () => identity.learnerId() },
      new Request('http://regulus.local/api/learning/shortcuts', {
        headers: { 'x-user-id': 'dsh-account-a' },
      }),
      '/api/learning/shortcuts',
      'GET',
    )
    const body = (await listed.json()) as {
      recommendations: { source: string; reason?: string }[]
    }
    expect(body.recommendations.some((item) => item.reason?.includes('GMP'))).toBe(false)
  })

  it('hides the previous learner courses and signals after an identity switch', async () => {
    const { academy, deps } = setup()
    const identity = new IdentityStore(academy)
    identity.bind({ learnerId: 'dsh-account-a', displayName: '账号A', listening: true })
    academy.seedBuiltins('dsh-account-a')
    recordChatSignal(academy, {
      userId: 'dsh-account-a',
      concept: 'GMP',
      sessionId: 's1',
    })
    identity.bind({ learnerId: 'dsh-account-b', displayName: '账号B', listening: true })
    const listed = await handleApi(
      { ...deps, defaultUserId: () => identity.learnerId() },
      new Request('http://regulus.local/api/learning/shortcuts'),
      '/api/learning/shortcuts',
      'GET',
    )
    const body = (await listed.json()) as {
      recommendations: { source: string; reason?: string }[]
    }
    expect(body.recommendations.some((item) => item.reason?.includes('GMP'))).toBe(false)
    expect(
      academy.listDomains('dsh-account-b').every((item) => item.userId === 'dsh-account-b'),
    ).toBe(true)
  })

  it('does not write a chat signal when the local filter misses', async () => {
    const { academy } = setup()
    const user = academy.createUser('测试')
    expect(looksLikeLearningSignal('今天天气不错')).toBe(false)
    const wrote = await recordChatSignal(academy, {
      userId: user.id,
      concept: '',
      sessionId: 's1',
      sourceText: '今天天气不错',
    })
    expect(wrote).toBe(false)
    expect(academy.db.all('SELECT * FROM chat_signals WHERE user_id = ?', [user.id])).toHaveLength(
      0,
    )
  })
})
