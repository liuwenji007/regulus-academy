import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Academy } from './host/academy.ts'
import { type AccountService, bindCurrentLearner, watchAccount } from './host/account-watch.ts'
import { handleApi, handleAsideStream, handleSessionStream } from './host/api.ts'
import { AcademyDb } from './host/db.ts'
import { IdentityStore } from './host/identity.ts'
import { completer, type LlmRuntime, type ModelSelection } from './host/llm.ts'
import { loadTriggers } from './host/triggers.ts'
import { captureTurnSignals, type LiveAgent } from './host/turn-signals.ts'

interface Host {
  inject?: (names: string[], run: (scope: Host) => void) => void
  effect: (run: () => (() => void) | undefined) => void
  on?: (event: string, listener: (...args: never[]) => unknown) => () => void
  logger?: { warn?: (message: string, error?: unknown) => void }
  connection?: {
    fetch: { register: (definition: object, label?: string) => () => void }
  }
  llm: LlmRuntime
  get?: (name: string) => ({ currentSelection?: () => ModelSelection } & AccountService) | undefined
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
  const identity = new IdentityStore(academy)
  const account = () => ctx.get?.('deepseekAccount')
  let identityReady = bindCurrentLearner(identity, account())
  let stopWatch = watchAccount(account(), () => {
    identityReady = bindCurrentLearner(identity, account())
  })

  const apiDeps = {
    academy,
    assetsDir: assetsDir(),
    complete: model,
    modelName: () => ctx.get?.('agentDefaultModel')?.currentSelection?.()?.model ?? '',
    defaultUserId: () => identity.learnerId(),
  }

  ctx.effect(() => () => stopWatch())

  ctx.effect(() => {
    const off = ctx.on?.('agent/turn-stopping', ((payload: { agent: unknown }) => {
      const ready = identityReady
      void ready
        .then(() =>
          captureTurnSignals({
            academy,
            identity,
            complete: model,
            agent: payload.agent as LiveAgent,
          }),
        )
        .catch((error) => ctx.logger?.warn?.('对话信号提取失败', error))
    }) as (...args: never[]) => unknown)
    return () => off?.()
  })

  if (typeof ctx.inject !== 'function') return
  ctx.inject(['deepseekAccount'], (scope) => {
    scope.effect(() => {
      stopWatch()
      const current = () => scope.get?.('deepseekAccount') ?? ctx.get?.('deepseekAccount')
      identityReady = bindCurrentLearner(identity, current())
      stopWatch = watchAccount(current(), () => {
        identityReady = bindCurrentLearner(identity, current())
      })
      return () => stopWatch()
    })
  })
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
            await identityReady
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
            await identityReady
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
            await identityReady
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
            await identityReady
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
