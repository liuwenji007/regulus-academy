import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Academy } from './host/academy.ts'
import { type AccountService, resolveLearner, watchAccount } from './host/account-watch.ts'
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
  let account = () => ctx.get?.('deepseekAccount')
  let pending: Promise<boolean> | undefined
  function refresh() {
    const task = resolveLearner(account())
      .then((binding) => {
        if (pending !== task) return false
        identity.bind(binding)
        return true
      })
      .catch(() => {
        // A transient failure must not poison every subsequent request.
        if (pending === task) pending = undefined
        return false
      })
    pending = task
    return task
  }
  refresh()
  let stopWatch = watchAccount(account(), refresh)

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
      const ready = pending ?? refresh()
      void ready
        .then((bound) => {
          if (!bound || pending !== ready) return
          return captureTurnSignals({
            academy,
            identity,
            complete: model,
            agent: payload.agent as LiveAgent,
          })
        })
        .catch((error) => ctx.logger?.warn?.('对话信号提取失败', error))
    }) as (...args: never[]) => unknown)
    return () => off?.()
  })

  if (typeof ctx.inject !== 'function') return
  ctx.inject(['deepseekAccount'], (scope) => {
    scope.effect(() => {
      stopWatch()
      account = () => scope.get?.('deepseekAccount') ?? ctx.get?.('deepseekAccount')
      refresh()
      stopWatch = watchAccount(account(), refresh)
      return () => stopWatch()
    })
  })
  ctx.inject(['connection'], (scope) => {
    function guarded(handle: (request: Request) => Promise<Response>) {
      return async (request: Request) => {
        if (request.headers.get('sec-fetch-site') === 'cross-site') {
          return json({ error: 'cross-site' }, 403)
        }
        for (;;) {
          const task = pending ?? refresh()
          const bound = await task
          if (pending && pending !== task) continue
          if (!bound) return json({ error: '暂时无法读取学习账号，请重试' }, 503)
          // The page can lag behind the host. This is a precondition, never an identity source.
          const expected = request.headers.get('x-regulus-learner')
          if (expected && expected !== encodeURIComponent(identity.learnerId())) {
            return json({ error: '学习账号已切换，请等待页面更新' }, 409)
          }
          return handle(request)
        }
      }
    }
    scope.effect(() =>
      scope.connection?.fetch.register(
        {
          path: '/api/regulus-academy/proxy',
          methods: ['GET', 'POST'],
          requestBody: 'buffered',
          fetch: guarded((request) => {
            const url = new URL(request.url)
            const path = url.searchParams.get('path') ?? ''
            const method = request.headers.get('x-regulus-method') || request.method
            return handleApi(apiDeps, request, path, method)
          }),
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
          fetch: guarded((request) => {
            return handleSessionStream(apiDeps, request)
          }),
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
          fetch: guarded((request) => {
            return handleAsideStream(apiDeps, request)
          }),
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
          fetch: guarded((request) => {
            const path =
              new URL(request.url).searchParams.get('path') || '/api/domain/build/from-source'
            return handleApi(apiDeps, request, path, 'POST')
          }),
        },
        'regulus-academy-upload',
      ),
    )
  })
}
