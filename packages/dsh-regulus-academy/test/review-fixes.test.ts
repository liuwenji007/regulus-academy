import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Academy } from '../src/host/academy.ts'
import {
  bindCurrentLearner,
  noteCredentialGeneration,
  resolveLearner,
} from '../src/host/account-watch.ts'
import { handleApi } from '../src/host/api.ts'
import { loadCourses } from '../src/host/course.ts'
import { AcademyDb } from '../src/host/db.ts'
import { IdentityStore } from '../src/host/identity.ts'
import { loadTriggers } from '../src/host/triggers.ts'
import { captureTurnSignals } from '../src/host/turn-signals.ts'
import { assertPublicHttpUrl, fetchPublicPage } from '../src/host/url-guard.ts'

const assets = join(import.meta.dirname, '../assets')

function setup(
  complete: () => (
    system: string,
    messages: { role: string; text: string }[],
  ) => Promise<string> = () => async () => 'ok',
) {
  loadTriggers(assets)
  const dir = mkdtempSync(join(tmpdir(), 'regulus-review-'))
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

describe('account identity resolution', () => {
  it('loads the stable account id through getProfile when device identity is empty', async () => {
    let profileReads = 0
    const learner = await resolveLearner({
      getState: async () => ({ status: 'credential-stored' }),
      getDeviceIdentity: async () => ({}),
      getProfile: async () => {
        profileReads += 1
        return { status: 'ready', value: { id: 'acct-42' } }
      },
    })
    expect(profileReads).toBe(1)
    expect(learner).toEqual({
      learnerId: 'dsh-account-acct-42',
      displayName: '本地学习者',
      listening: true,
    })
  })

  it('splits unknown signed-in identities by credential generation', async () => {
    const account = {
      getState: async () => ({ status: 'credential-stored' }),
      getDeviceIdentity: async () => ({}),
    }
    const first = await resolveLearner(account)
    noteCredentialGeneration()
    const second = await resolveLearner(account)
    expect(first.listening).toBe(false)
    expect(second.listening).toBe(false)
    expect(first.learnerId).not.toBe('dsh-pending')
    expect(second.learnerId).not.toBe(first.learnerId)
  })

  it('starts unbound and not listening until the host binds a learner', () => {
    const { academy } = setup()
    const identity = new IdentityStore(academy)
    expect(identity.listening()).toBe(false)
    expect(identity.learnerId()).not.toBe('dsh-local')
  })
})

describe('chat signal identity freeze', () => {
  it('does not write a signal onto the learner that appears after extraction', async () => {
    const { academy } = setup()
    const identity = new IdentityStore(academy)
    identity.bind({ learnerId: 'dsh-account-a', displayName: 'A', listening: true })
    await captureTurnSignals({
      academy,
      identity,
      complete: () => async () => {
        identity.bind({ learnerId: 'dsh-account-b', displayName: 'B', listening: true })
        return '{"concepts":["GMP"]}'
      },
      agent: {
        session: {
          id: 's1',
          deriveMessages: () => [
            { role: 'user', content: [{ type: 'text', text: 'GMP 是什么？' }] },
          ],
        },
      },
    })
    expect(
      academy.db.all('SELECT * FROM chat_signals WHERE user_id = ?', ['dsh-account-a']),
    ).toHaveLength(0)
    expect(
      academy.db.all('SELECT * FROM chat_signals WHERE user_id = ?', ['dsh-account-b']),
    ).toHaveLength(0)
  })

  it('skips subagent sessions', async () => {
    const { academy } = setup()
    const identity = new IdentityStore(academy)
    identity.bind({ learnerId: 'dsh-account-a', displayName: 'A', listening: true })
    await captureTurnSignals({
      academy,
      identity,
      complete: () => async () => '{"concepts":["GMP"]}',
      agent: {
        session: {
          id: 's1',
          header: { origin: 'subagent' },
          deriveMessages: () => [
            { role: 'user', content: [{ type: 'text', text: 'GMP 是什么？' }] },
          ],
        },
      },
    })
    expect(academy.db.all('SELECT * FROM chat_signals')).toHaveLength(0)
  })
})

describe('url guard', () => {
  it('rejects IPv6 loopback and IPv4-mapped private literals as private addresses', async () => {
    await expect(assertPublicHttpUrl('http://[::1]/')).rejects.toThrow(/内网|本机/)
    await expect(assertPublicHttpUrl('http://[::ffff:127.0.0.1]/')).rejects.toThrow(/内网|本机/)
    await expect(assertPublicHttpUrl('http://[::ffff:192.168.0.1]/')).rejects.toThrow(/内网|本机/)
    await expect(assertPublicHttpUrl('http://[fc00::1]/')).rejects.toThrow(/内网|本机/)
  })

  it('refuses to fetch a loopback page', async () => {
    await expect(fetchPublicPage('http://127.0.0.1/secret')).rejects.toThrow(/内网|本机/)
  })

  it('fetches a public page after pinning the resolved address', async () => {
    const response = await fetchPublicPage('https://example.com/')
    expect(response.ok).toBe(true)
    expect(await response.text()).toContain('Example Domain')
  })

  it('rejects a public hop whose next address is private', async () => {
    await expect(assertPublicHttpUrl('http://10.0.0.8/next')).rejects.toThrow(/内网|本机/)
  })
})

describe('embed user isolation', () => {
  it('lists only the current learner when the host has a default user', async () => {
    const { academy, deps } = setup()
    academy.ensureUser('dsh-account-a', '账号A')
    academy.ensureUser('dsh-account-b', '账号B')
    academy.saveProfile('dsh-account-a', { profileGoal: '上一账号目标' })
    const listed = await handleApi(
      { ...deps, defaultUserId: () => 'dsh-account-b' },
      new Request('http://regulus.local/api/users'),
      '/api/users',
      'GET',
    )
    const body = (await listed.json()) as { users: { id: string; profileGoal?: string }[] }
    expect(body.users.map((item) => item.id)).toEqual(['dsh-account-b'])
    expect(body.users.some((item) => item.profileGoal === '上一账号目标')).toBe(false)
  })

  it('rejects creating or deleting another learner in embed mode', async () => {
    const { academy, deps } = setup()
    academy.ensureUser('dsh-account-a', '账号A')
    academy.ensureUser('dsh-account-b', '账号B')
    const embed = { ...deps, defaultUserId: () => 'dsh-account-b' }
    const created = await handleApi(
      embed,
      new Request('http://regulus.local/api/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ displayName: '新角色' }),
      }),
      '/api/users',
      'POST',
    )
    expect(created.status).toBe(403)
    const deleted = await handleApi(
      embed,
      new Request('http://regulus.local/api/users/dsh-account-a', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirmName: '账号A' }),
      }),
      '/api/users/dsh-account-a',
      'DELETE',
    )
    expect(deleted.status).toBe(403)
    expect(academy.getUser('dsh-account-a')).toBeTruthy()
  })
})

describe('plan update phrasing', () => {
  it('rewrites the plan when the user asks to 更新计划', async () => {
    let synthesize = 0
    const { academy, deps } = setup(() => async (system) => {
      if (system.includes('生成行动规划')) {
        synthesize += 1
        return JSON.stringify({
          situation_summary: `方案${synthesize}`,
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
    const updated = await handleApi(
      deps,
      new Request('http://regulus.local/api/planning/message', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ sessionId: session.sessionId, content: '请更新计划' }),
      }),
      '/api/planning/message',
      'POST',
    )
    const body = (await updated.json()) as { synthesized?: boolean }
    expect(synthesize).toBe(2)
    expect(body.synthesized).toBe(true)
  })
})

describe('bindCurrentLearner', () => {
  it('binds the resolved account learner', async () => {
    const { academy } = setup()
    const identity = new IdentityStore(academy)
    await bindCurrentLearner(identity, {
      getState: async () => ({ status: 'credential-stored' }),
      getDeviceIdentity: async () => ({ userId: 'acct-9' }),
    })
    expect(identity.learnerId()).toBe('dsh-account-acct-9')
    expect(identity.listening()).toBe(true)
  })
})

describe('DSH course lifecycle', () => {
  it('does not seed courses during learner polling or course listing after binding', async () => {
    const { academy, deps } = setup()
    academy.ensureUser('owner', 'test')
    const seed = vi.spyOn(academy, 'seedBuiltins')
    for (const path of ['/api/users/current', '/api/users/current', '/api/domains']) {
      const response = await handleApi(
        { ...deps, defaultUserId: () => 'owner' },
        new Request(`http://local${path}`),
        path,
        'GET',
      )
      expect(response.status).toBe(200)
    }
    expect(seed).not.toHaveBeenCalled()
  })

  it.each(['skill_pack', 'generated'])(
    'clears linked records for %s with the right retention',
    async (source) => {
      const { academy, deps } = setup()
      const uid = academy.createUser('test').id
      const domain =
        source === 'skill_pack'
          ? academy.listDomains(uid)[0]
          : academy.insertCourse(uid, { ...loadCourses(assets)[0], slug: 'custom' }, source)
      const key = Object.keys(domain.nodes)[0]
      const session = academy.createSession(uid, domain, key)
      academy.addMessage(session.id, 'user', 'test')
      academy.upsertProgress(uid, domain.id, key, 'entry', 'completed')
      academy.saveNote(uid, domain.id, key, 'my note')
      const path = `/api/domain/${domain.id}`
      const response = await handleApi(
        { ...deps, defaultUserId: () => uid },
        new Request(`http://local${path}`, {
          method: 'DELETE',
          body: JSON.stringify({ confirmName: domain.name }),
        }),
        path,
        'DELETE',
      )
      expect(response.status).toBe(200)
      expect(academy.getSession(session.id)).toBeUndefined()
      expect(academy.messages(session.id)).toEqual([])
      expect(academy.progress(uid, domain.id)).toEqual([])
      if (source === 'skill_pack') {
        expect(academy.getDomain(uid, domain.id)?.tree).toEqual(domain.tree)
        expect(academy.notes(uid, domain.id)[0]?.contentMd).toBe('my note')
      } else {
        expect(academy.getDomain(uid, domain.id)).toBeUndefined()
        expect(academy.notes(uid, domain.id)).toEqual([])
      }
    },
  )
})
