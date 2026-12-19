import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Academy } from './host/academy.ts'
import { handleApi, handleAsideStream, handleSessionStream } from './host/api.ts'
import { AcademyDb } from './host/db.ts'
import { completer, type LlmRuntime, type ModelSelection } from './host/llm.ts'
import { loadTriggers } from './host/triggers.ts'

interface Host {
  inject?: (names: string[], run: (scope: Host) => void) => void
  effect: (run: () => (() => void) | undefined) => void
  logger?: { warn?: (message: string, error?: unknown) => void }
  connection?: {
    fetch: { register: (definition: object, label?: string) => () => void }
  }
  llm: LlmRuntime
  get?: (name: string) => { currentSelection?: () => ModelSelection } | undefined
}

function assetsDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '../assets')
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

export const name = 'dsh-regulus-academy'
export const inject = ['llm', 'agentDefaultModel']

export function apply(ctx: Host): void {
  const model = () => {
    const selected = ctx.get?.('agentDefaultModel')?.currentSelection?.()
    if (!selected?.provider || !selected.model) throw new Error('还没有可用的模型')
    return completer(ctx.llm, selected)
  }

  const dataDir = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'regulus-academy')
  loadTriggers(assetsDir())
  const academy = new Academy(new AcademyDb(join(dataDir, 'academy.db')), assetsDir())
  const apiDeps = {
    academy,
    assetsDir: assetsDir(),
    complete: model,
    modelName: () => ctx.get?.('agentDefaultModel')?.currentSelection?.()?.model ?? '',
  }

  if (typeof ctx.inject !== 'function') return
  ctx.inject(['connection'], (scope) => {
    const guard = (request: Request) =>
      request.headers.get('sec-fetch-site') === 'cross-site'
        ? json({ error: 'cross-site' }, 403)
        : null
    scope.effect(() =>
      scope.connection?.fetch.register(
        {
          path: '/api/regulus-academy/proxy',
          methods: ['GET', 'POST'],
          requestBody: 'buffered',
          fetch: async (request: Request) => {
            const blocked = guard(request)
            if (blocked) return blocked
            const url = new URL(request.url)
            const path = url.searchParams.get('path') ?? ''
            const method = request.headers.get('x-regulus-method') || request.method
            return handleApi(apiDeps, request, path, method)
          },
        },
        'regulus-academy-proxy',
      ),
    )
    scope.effect(() =>
      scope.connection?.fetch.register(
        {
          path: '/api/regulus-academy/session-stream',
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async (request: Request) => {
            const blocked = guard(request)
            if (blocked) return blocked
            return handleSessionStream(apiDeps, request)
          },
        },
        'regulus-academy-stream',
      ),
    )
    scope.effect(() =>
      scope.connection?.fetch.register(
        {
          path: '/api/regulus-academy/aside-stream',
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async (request: Request) => {
            const blocked = guard(request)
            if (blocked) return blocked
            return handleAsideStream(apiDeps, request)
          },
        },
        'regulus-academy-aside-stream',
      ),
    )
    scope.effect(() =>
      scope.connection?.fetch.register(
        {
          path: '/api/regulus-academy/upload',
          methods: ['POST'],
          requestBody: 'streaming',
          fetch: async (request: Request) => {
            const blocked = guard(request)
            if (blocked) return blocked
            const path =
              new URL(request.url).searchParams.get('path') || '/api/domain/build/from-source'
            return handleApi(apiDeps, request, path, 'POST')
          },
        },
        'regulus-academy-upload',
      ),
    )
  })
}
