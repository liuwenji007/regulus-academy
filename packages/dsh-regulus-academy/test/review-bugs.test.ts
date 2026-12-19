import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Academy } from '../src/host/academy.ts'
import { handleApi } from '../src/host/api.ts'
import { AcademyDb } from '../src/host/db.ts'
import type { Complete } from '../src/host/llm.ts'
import { extractPdfText } from '../src/host/pdf.ts'
import { loadTriggers } from '../src/host/triggers.ts'

const assets = join(import.meta.dirname, '../assets')

function setup(complete: () => Complete = () => async () => '讲解') {
  loadTriggers(assets)
  const dir = mkdtempSync(join(tmpdir(), 'regulus-review-'))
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

async function createUser(deps: ReturnType<typeof setup>['deps']) {
  const created = await handleApi(
    deps,
    new Request('http://regulus.local/api/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: '审' }),
    }),
    '/api/users',
    'POST',
  )
  return (await created.json()) as { id: string }
}

describe('review bugs', () => {
  it('lists course sources after they are added', async () => {
    const { academy, deps } = setup()
    const user = await createUser(deps)
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id)[0]!
    const added = await handleApi(
      deps,
      new Request(`http://regulus.local/api/domain/${domain.id}/sources`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ text: '内部资料', name: 'note' }),
      }),
      `/api/domain/${domain.id}/sources`,
      'POST',
    )
    expect(added.ok).toBe(true)
    const listed = await handleApi(
      deps,
      new Request(`http://regulus.local/api/domain/${domain.id}/sources`, {
        headers: { 'x-user-id': user.id },
      }),
      `/api/domain/${domain.id}/sources`,
      'GET',
    )
    const body = (await listed.json()) as { sources: { filename?: string }[] }
    expect(body.sources).toHaveLength(1)
  })

  it('resumes an existing next-node session instead of creating another', async () => {
    const { academy, deps } = setup()
    const user = await createUser(deps)
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const nodes = domain.tree.layers.flatMap((layer) => layer.nodes)
    const first = nodes[0]!
    const second = nodes[1]!
    const started = await handleApi(
      deps,
      new Request('http://regulus.local/api/session/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ domainId: domain.id, nodeKey: first.key }),
      }),
      '/api/session/start',
      'POST',
    )
    const session = (await started.json()) as { sessionId: string }
    academy.upsertProgress(user.id, domain.id, first.key, 'entry', 'completed', 1)
    const row = academy.getSession(session.sessionId)!
    row.phase = 'completed'
    row.status = 'completed'
    academy.saveSession(row)
    const existing = academy.createSession(user.id, domain, second.key)
    academy.addMessage(existing.id, 'assistant', '已有下一节讲解')
    const next = await handleApi(
      deps,
      new Request('http://regulus.local/api/session/next', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ sessionId: session.sessionId }),
      }),
      '/api/session/next',
      'POST',
    )
    const body = (await next.json()) as { sessionId: string; resumed?: boolean }
    expect(body.sessionId).toBe(existing.id)
  })

  it('does not offer continue-practice after a node is lit', async () => {
    const { academy, deps } = setup()
    const user = await createUser(deps)
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const node = domain.tree.layers[0]!.nodes[0]!
    const started = await handleApi(
      deps,
      new Request('http://regulus.local/api/session/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ domainId: domain.id, nodeKey: node.key }),
      }),
      '/api/session/start',
      'POST',
    )
    const session = (await started.json()) as { sessionId: string }
    const row = academy.getSession(session.sessionId)!
    row.phase = 'completed'
    row.status = 'completed'
    academy.saveSession(row)
    academy.upsertProgress(user.id, domain.id, node.key, 'entry', 'completed', 1)
    academy.touchAccess(user.id, domain.id, node.key)
    const shortcuts = await handleApi(
      deps,
      new Request('http://regulus.local/api/learning/shortcuts', {
        headers: { 'x-user-id': user.id },
      }),
      '/api/learning/shortcuts',
      'GET',
    )
    const body = (await shortcuts.json()) as {
      lastLesson: { canResume: boolean; status: string } | null
    }
    expect(body.lastLesson?.canResume).toBe(false)
    expect(body.lastLesson?.status).toBe('completed')
  })

  it('rejects a second coach reply while the first is still running', async () => {
    let release: (() => void) | undefined
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    const { academy, deps } = setup(() => async (system) => {
      if (system.includes('先讲解这个节点')) return '开场讲解'
      await blocked
      return '答疑'
    })
    const user = await createUser(deps)
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const started = await handleApi(
      deps,
      new Request('http://regulus.local/api/session/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({
          domainId: domain.id,
          nodeKey: domain.tree.layers[0]!.nodes[0]!.key,
        }),
      }),
      '/api/session/start',
      'POST',
    )
    const session = (await started.json()) as { sessionId: string }
    const first = handleApi(
      deps,
      new Request('http://regulus.local/api/session/message', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ sessionId: session.sessionId, content: '什么是 goroutine' }),
      }),
      '/api/session/message',
      'POST',
    )
    await new Promise((resolve) => setTimeout(resolve, 20))
    const second = await handleApi(
      deps,
      new Request('http://regulus.local/api/session/message', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ sessionId: session.sessionId, content: '再问一次' }),
      }),
      '/api/session/message',
      'POST',
    )
    expect(second.status).toBe(409)
    release?.()
    expect((await first).ok).toBe(true)
  })

  it('extracts text from a compressed real PDF', async () => {
    const pdf = readFileSync(join(import.meta.dirname, 'fixtures/course.pdf'))
    expect(await extractPdfText(pdf)).toMatch(/Hello PDF Course/)
  })

  it('returns parent and derivation course links for skill-pack children', async () => {
    const { academy, deps } = setup()
    const user = await createUser(deps)
    academy.seedBuiltins(user.id)
    const child = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    expect(child.parentSlug).toBe('go')
    academy.insertCourse(
      user.id,
      {
        slug: 'go',
        title: 'Go',
        description: 'root',
        nodes: [
          {
            key: 'concurrency',
            title: '并发入门',
            layer: 'intermediate',
            layerLabel: '熟悉',
            requires: [],
            spec: {
              node: '并发入门',
              key: 'concurrency',
              layer: 'intermediate',
              requires: [],
              coreConcepts: ['goroutine'],
              commonMistakes: [],
              boundaries: [],
              exerciseIdeas: [],
              gradingHints: [],
              teachingBeats: [],
            },
          },
        ],
      },
      'generated',
    )
    const parent = academy.listDomains(user.id).find((item) => item.slug === 'go')!
    const childLinks = await handleApi(
      deps,
      new Request(`http://regulus.local/api/domain/${child.id}/course-links`, {
        headers: { 'x-user-id': user.id },
      }),
      `/api/domain/${child.id}/course-links`,
      'GET',
    )
    const parentLinks = await handleApi(
      deps,
      new Request(`http://regulus.local/api/domain/${parent.id}/course-links`, {
        headers: { 'x-user-id': user.id },
      }),
      `/api/domain/${parent.id}/course-links`,
      'GET',
    )
    expect(await childLinks.json()).toMatchObject({ parent: { domainId: parent.id, name: 'Go' } })
    const derivations = (await parentLinks.json()) as {
      derivations?: { childDomainId: string; afterNodeKey?: string }[]
    }
    expect(derivations.derivations?.[0]?.childDomainId).toBe(child.id)
    expect(derivations.derivations?.[0]?.afterNodeKey).toBe('concurrency')
  })

  it('lets session/next proceed when progress is completed even if phase lagged', async () => {
    const { academy, deps } = setup()
    const user = await createUser(deps)
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const nodes = domain.tree.layers.flatMap((layer) => layer.nodes)
    const started = await handleApi(
      deps,
      new Request('http://regulus.local/api/session/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ domainId: domain.id, nodeKey: nodes[0]!.key }),
      }),
      '/api/session/start',
      'POST',
    )
    const session = (await started.json()) as { sessionId: string }
    academy.upsertProgress(user.id, domain.id, nodes[0]!.key, 'entry', 'completed', 1)
    const next = await handleApi(
      deps,
      new Request('http://regulus.local/api/session/next', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ sessionId: session.sessionId }),
      }),
      '/api/session/next',
      'POST',
    )
    expect(next.ok).toBe(true)
    const body = (await next.json()) as { nodeKey: string }
    expect(body.nodeKey).toBe(nodes[1]!.key)
  })

  it('records aside messages and prerequisite gaps instead of the selected term', async () => {
    const { academy, deps } = setup(
      () => async () =>
        JSON.stringify({
          term: 'channel',
          oneLiner: '通信管道',
          explanation: 'goroutine 之间传值',
          prerequisites: ['goroutine'],
        }),
    )
    const user = await createUser(deps)
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const explained = await handleApi(
      deps,
      new Request('http://regulus.local/api/aside/explain', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({
          domainId: domain.id,
          nodeKey: 'goroutine_basics',
          anchorText: 'channel',
          intent: 'what',
        }),
      }),
      '/api/aside/explain',
      'POST',
    )
    expect(explained.ok).toBe(true)
    const messages = await handleApi(
      deps,
      new Request(`http://regulus.local/api/aside/messages?domainId=${domain.id}`, {
        headers: { 'x-user-id': user.id },
      }),
      `/api/aside/messages?domainId=${domain.id}`,
      'GET',
    )
    const gaps = await handleApi(
      deps,
      new Request(`http://regulus.local/api/aside/gaps?domainId=${domain.id}`, {
        headers: { 'x-user-id': user.id },
      }),
      `/api/aside/gaps?domainId=${domain.id}`,
      'GET',
    )
    expect(((await messages.json()) as { messages: unknown[] }).messages).toHaveLength(2)
    const gapBody = (await gaps.json()) as { gaps: { concept: string }[] }
    expect(gapBody.gaps.map((item) => item.concept)).toEqual(['goroutine'])
  })

  it('exports domain packs as YAML and vaults with a MOC', async () => {
    const { academy, deps } = setup()
    const user = await createUser(deps)
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const pack = await handleApi(
      deps,
      new Request(`http://regulus.local/api/domain/${domain.id}/export`, {
        headers: { 'x-user-id': user.id },
      }),
      `/api/domain/${domain.id}/export`,
      'GET',
    )
    const vault = await handleApi(
      deps,
      new Request(`http://regulus.local/api/domain/${domain.id}/export/vault`, {
        headers: { 'x-user-id': user.id },
      }),
      `/api/domain/${domain.id}/export/vault`,
      'GET',
    )
    const packText = Buffer.from(await pack.arrayBuffer()).toString('utf8')
    const vaultText = Buffer.from(await vault.arrayBuffer()).toString('utf8')
    expect(packText).toContain('slug: go-concurrency')
    expect(packText).not.toContain('"domainId"')
    expect(vaultText).toContain('_MOC.md')
  })

  it('merges a related child course into the generated root tree', async () => {
    const { academy, deps } = setup(() => async (system) => {
      if (system.includes('根据学习主题生成课程')) {
        return JSON.stringify({
          domain: 'Go',
          slug: 'go',
          description: 'root',
          layers: {
            entry: {
              label: '入门',
              nodes: [
                {
                  key: 'hello',
                  title: 'Hello',
                  requires: [],
                  core_concepts: ['package'],
                  common_mistakes: [],
                  boundaries: [],
                  exercise_ideas: ['写 main'],
                  grading_hints: [],
                },
              ],
            },
          },
        })
      }
      return 'ok'
    })
    const user = await createUser(deps)
    academy.seedBuiltins(user.id)
    const child = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const accepted = await handleApi(
      deps,
      new Request('http://regulus.local/api/domain/build', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ name: 'Go', action: 'merge' }),
      }),
      '/api/domain/build',
      'POST',
    )
    const job = (await accepted.json()) as { jobId: string }
    let treeKeys: string[] = []
    for (let i = 0; i < 20; i++) {
      const poll = await handleApi(
        deps,
        new Request(`http://regulus.local/api/domain/build/jobs/${job.jobId}`, {
          headers: { 'x-user-id': user.id },
        }),
        `/api/domain/build/jobs/${job.jobId}`,
        'GET',
      )
      const body = (await poll.json()) as {
        status: string
        result?: { tree?: { layers: { nodes: { key: string }[] }[] } }
      }
      if (body.status === 'done') {
        treeKeys =
          body.result?.tree?.layers.flatMap((layer) => layer.nodes.map((node) => node.key)) ?? []
        break
      }
      if (body.status === 'failed') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(treeKeys).toContain('hello')
    expect(treeKeys).toContain(child.tree.layers[0]!.nodes[0]!.key)
    expect(academy.getDomain(user.id, child.id)).toBeUndefined()
  })
})
