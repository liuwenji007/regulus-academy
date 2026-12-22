import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Academy } from '../src/host/academy.ts'
import { handleApi, handleSessionStream } from '../src/host/api.ts'
import { AcademyDb } from '../src/host/db.ts'
import type { Complete } from '../src/host/llm.ts'
import { loadTriggers } from '../src/host/triggers.ts'

const assets = join(import.meta.dirname, '../assets')

function setup(complete: () => Complete = () => async () => '讲解正文') {
  loadTriggers(assets)
  const dir = mkdtempSync(join(tmpdir(), 'regulus-accept-'))
  const academy = new Academy(new AcademyDb(join(dir, 'academy.db')), assets)
  return {
    academy,
    deps: {
      academy,
      assetsDir: assets,
      complete,
      modelName: () => 'dsh-model',
    },
  }
}

async function createUser(deps: ReturnType<typeof setup>['deps']) {
  const created = await handleApi(
    deps,
    new Request('http://regulus.local/api/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: '小林' }),
    }),
    '/api/users',
    'POST',
  )
  return (await created.json()) as { id: string }
}

describe('acceptance api', () => {
  it('opens the current learner’s existing built-in tree from the catalog', async () => {
    const { academy, deps } = setup()
    const first = await createUser(deps)
    const second = await createUser(deps)
    const path = '/api/domains/public'
    for (const learner of [first, second]) {
      const response = await handleApi(
        { ...deps, defaultUserId: () => learner.id },
        new Request('http://regulus.local/api/domains/public'),
        path,
        'GET',
      )
      const { domains } = (await response.json()) as {
        domains: { slug: string; domainId: string }[]
      }
      expect(domains.length).toBeGreaterThan(0)
      for (const entry of domains) {
        expect(academy.getDomain(learner.id, entry.domainId)?.slug).toBe(entry.slug)
      }
    }
  })

  it('returns sidebar shortcuts after a builtin course is opened', async () => {
    const { academy, deps } = setup()
    const user = await createUser(deps)
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id)[0]!
    academy.touchAccess(user.id, domain.id, domain.tree.layers[0]!.nodes[0]!.key)
    academy.touchAccess(user.id, domain.id, '')
    const listed = await handleApi(
      deps,
      new Request('http://regulus.local/api/learning/shortcuts', {
        headers: { 'x-user-id': user.id },
      }),
      '/api/learning/shortcuts',
      'GET',
    )
    const body = (await listed.json()) as {
      hasCourses: boolean
      lastLesson: { domainId: string } | null
      recommendations: unknown[]
    }
    expect(body.hasCourses).toBe(true)
    expect(body.lastLesson?.domainId).toBe(domain.id)
    expect(body.recommendations.length).toBeGreaterThan(0)
  })

  it('streams coach replies as SSE events', async () => {
    const { academy, deps } = setup(() => async (_system, _messages, onDelta) => {
      onDelta?.('先')
      onDelta?.('讲')
      return '先讲'
    })
    const user = await createUser(deps)
    academy.seedBuiltins(user.id)
    const domain = academy.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const started = await handleApi(
      deps,
      new Request('http://regulus.local/api/session/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ domainId: domain.id, nodeKey: 'goroutine_basics' }),
      }),
      '/api/session/start',
      'POST',
    )
    const session = (await started.json()) as { sessionId: string }
    const streamed = await handleSessionStream(
      deps,
      new Request('http://regulus.local/api/session/message/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': user.id },
        body: JSON.stringify({ sessionId: session.sessionId, content: '什么是 goroutine' }),
      }),
    )
    expect(streamed.headers.get('content-type')).toContain('text/event-stream')
    const text = await streamed.text()
    expect(text).toContain('"type":"delta"')
    expect(text).toContain('"type":"message"')
  })

  it('accepts a PDF upload and records extracted source text', async () => {
    const { deps } = setup(() => async (system) => {
      if (system.includes('根据学习主题生成课程')) {
        return JSON.stringify({
          domain: 'PDF课',
          slug: 'pdf-course',
          description: 'from pdf',
          layers: {
            entry: {
              label: '入门',
              nodes: [
                {
                  key: 'intro',
                  title: '导入',
                  requires: [],
                  core_concepts: ['PDF 主题'],
                  common_mistakes: [],
                  boundaries: [],
                  exercise_ideas: ['说明主题'],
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
    const form = new FormData()
    form.set('name', 'PDF课')
    form.set(
      'file',
      new File([readFileSync(join(import.meta.dirname, 'fixtures/course.pdf'))], 'note.pdf', {
        type: 'application/pdf',
      }),
    )
    const accepted = await handleApi(
      deps,
      new Request('http://regulus.local/api/domain/build/from-source', {
        method: 'POST',
        headers: { 'x-user-id': user.id },
        body: form,
      }),
      '/api/domain/build/from-source',
      'POST',
    )
    const job = (await accepted.json()) as { jobId: string }
    expect(job.jobId).toBeTruthy()
    let status = ''
    for (let i = 0; i < 20; i++) {
      const poll = await handleApi(
        deps,
        new Request(`http://regulus.local/api/domain/build/jobs/${job.jobId}`, {
          headers: { 'x-user-id': user.id },
        }),
        `/api/domain/build/jobs/${job.jobId}`,
        'GET',
      )
      const body = (await poll.json()) as { status: string }
      status = body.status
      if (status === 'done' || status === 'failed') break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(status).toBe('done')
  })
})
