import { mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Course, loadCourses, unmetRequireKeys } from './host/course.ts'
import type { ExerciseInput } from './host/exercise.ts'
import { CoachMachine, type PromptPack } from './host/machine.ts'
import { isSnapshot, META_KIND, type SessionSnapshot } from './host/snapshot.ts'
import { type AcademyState, completedKeys, ProgressStore } from './host/store.ts'

const API_PATH = '/api/regulus-academy'
const PROJECTION_KEY = 'regulus-academy'

interface Workspace {
  id: string
  path: string
}

interface WorkspaceRegistry {
  create(path: string, title?: string): Promise<Workspace>
  get(id: string): Workspace | undefined
}

interface Agent {
  session: {
    header?: { cwd?: string }
    snapshotEvents?: () => { type: string }[]
  }
  ctx: Host
}

interface Host {
  inject?: (names: string[], run: (scope: Host) => void) => void
  on: (event: string, listener: (payload: { agent: Agent }) => void) => () => void
  effect: (run: () => (() => void) | undefined) => void
  logger?: { warn?: (message: string, error?: unknown) => void }
  sessionProjections: {
    register: (
      definition: object,
    ) => Promise<{ stateOf: (session: unknown) => SessionSnapshot | null }>
  }
  connection?: {
    fetch: { register: (definition: object, label?: string) => () => void }
  }
  workspaceRegistry: WorkspaceRegistry
  tools: { register: (definition: object) => () => void }
  systemPrompt: { section: (definition: object) => () => void }
}

interface ToolExec {
  agent?: Agent
}

function assetsDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '../assets')
}

function readPrompt(name: string): string {
  return readFileSync(join(assetsDir(), 'prompts', name), 'utf8').trim()
}

function dataFile(): string {
  return join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'regulus-academy', 'state.json')
}

function within(cwd: string | undefined, root: string): boolean {
  if (!cwd || !root) return false
  try {
    const left = realpathSync(cwd)
    const right = realpathSync(root)
    return left === right || left.startsWith(right.endsWith(sep) ? right : right + sep)
  } catch {
    return false
  }
}

function userMessages(agent: Agent | undefined): number {
  return (agent?.session.snapshotEvents?.() ?? []).filter((event) => event.type === 'user/message')
    .length
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function publicCatalog(courses: readonly Course[], state: AcademyState) {
  return {
    workspaceId: state.workspaceId,
    workspacePath: state.workspacePath,
    courses: courses.map((course) => {
      const done = completedKeys(state, course.slug)
      return {
        slug: course.slug,
        title: course.title,
        description: course.description,
        completed: done.size,
        total: course.nodes.length,
        nodes: course.nodes.map((node) => ({
          key: node.key,
          title: node.title,
          layer: node.layer,
          layerLabel: node.layerLabel,
          requires: node.requires,
          locked: unmetRequireKeys(node.requires, done).length > 0,
          status: done.has(node.key)
            ? 'completed'
            : (state.progress[course.slug]?.[node.key]?.status ?? 'new'),
          concepts: node.spec.coreConcepts,
        })),
      }
    }),
  }
}

const exerciseParameters = {
  type: 'object',
  properties: {
    question: { type: 'string' },
    question_type: { type: 'string', enum: ['code_fill', 'bug_find', 'short_answer'] },
    answer_format: { type: 'string', enum: ['text', 'json', 'choice'] },
    choices: { type: 'array', items: { type: 'string' } },
    choice_mode: { type: 'string', enum: ['single', 'multiple'] },
    correct_choice: { type: 'string' },
    correct_choices: { type: 'array', items: { type: 'string' } },
    reinforced_concepts: { type: 'array', items: { type: 'string' } },
  },
  required: ['question', 'question_type', 'answer_format', 'reinforced_concepts'],
}

const gradeParameters = {
  type: 'object',
  properties: {
    exercise_id: { type: 'string' },
    passed: { type: 'boolean' },
    feedback: { type: 'string' },
    mistake_concepts: { type: 'array', items: { type: 'string' } },
  },
  required: ['exercise_id', 'passed', 'feedback', 'mistake_concepts'],
}

export const name = 'dsh-regulus-academy'
export const inject = ['tools', 'systemPrompt', 'sessionProjections', 'workspaceRegistry']

export function apply(ctx: Host): void {
  const courses = loadCourses(assetsDir())
  const store = new ProgressStore(dataFile())
  const pack: PromptPack = {
    explain: readPrompt('phase_explain.md'),
    review: readPrompt('phase_review.md'),
    grade: readPrompt('phase_grade.md'),
  }
  const core = readPrompt('core.md')
  let projection: { stateOf: (session: unknown) => SessionSnapshot | null } | undefined

  void ctx.sessionProjections
    .register({
      key: PROJECTION_KEY,
      stateVersion: 1,
      stateSchema: { parse: (value: unknown) => (isSnapshot(value) ? value : null) },
      init: () => null,
      apply(
        state: SessionSnapshot | null,
        event: { type?: string; data?: { meta?: { kind?: string; snapshot?: unknown } } },
      ) {
        if (event.type !== 'tool/result') return state
        const meta = event.data?.meta
        if (!meta || meta.kind !== META_KIND || !isSnapshot(meta.snapshot)) return state
        return meta.snapshot
      },
      wire: {
        viewSchema: { parse: (value: unknown) => (isSnapshot(value) ? value : null) },
        view: (state: SessionSnapshot | null) => state,
        summary: false,
      },
    })
    .then((handle) => {
      projection = handle
    })
    .catch((error: unknown) => ctx.logger?.warn?.('regulus projection unavailable', error))

  const currentSnapshot = (exec: ToolExec): SessionSnapshot | null => {
    const session = exec.agent?.session
    if (!projection || !session) return null
    try {
      const state = projection.stateOf(session)
      return isSnapshot(state) ? state : null
    } catch {
      return null
    }
  }

  const commit = (
    exec: ToolExec,
    change: (
      machine: CoachMachine,
      agent: Agent | undefined,
    ) => { text: string; snapshot: SessionSnapshot | null },
  ) => {
    let result = { text: '', snapshot: null as SessionSnapshot | null }
    store.update((state) => {
      result = change(new CoachMachine(courses, state, pack), exec.agent)
    })
    return result
  }

  const withMeta = (definition: object) => ({
    ...definition,
    presentationMeta: (_args: unknown, value: { snapshot?: SessionSnapshot | null }) =>
      value?.snapshot ? { kind: META_KIND, snapshot: value.snapshot } : null,
  })

  const attach = (scope: Host) => {
    scope.effect(() =>
      scope.systemPrompt.section({
        name: 'plugin:regulus-academy',
        order: 9000,
        interpolate: false,
        text: `${core}\n\n工具纪律：先 regulus_open_node，再讲解。出题只走 regulus_submit_exercise，批改只走 regulus_submit_grade，且必须等学员作答。不要自行宣布点亮。一轮只问一题。`,
      }),
    )
    const definitions = [
      {
        name: 'regulus_open_node',
        description:
          '打开内置课节点并进入讲解。slug：go-concurrency、python-quickstart、rust-quickstart、prompt-design。',
        parameters: {
          type: 'object',
          properties: { slug: { type: 'string' }, node_key: { type: 'string' } },
          required: ['slug', 'node_key'],
        },
        async execute(args: { slug?: string; node_key?: string }, exec: ToolExec) {
          return commit(exec, (machine) => {
            const opened = machine.openNode(String(args.slug ?? ''), String(args.node_key ?? ''))
            return { text: opened.text, snapshot: opened.snapshot }
          })
        },
      },
      {
        name: 'regulus_submit_exercise',
        description: '提交一道练习题。只在讲解或巩固阶段调用。返回未接受时不要把题目给学员。',
        parameters: exerciseParameters,
        async execute(args: Record<string, unknown>, exec: ToolExec) {
          return commit(exec, (machine, agent) => {
            const submitted = machine.submitExercise(
              currentSnapshot(exec),
              args as unknown as ExerciseInput,
              userMessages(agent),
            )
            return { text: submitted.text, snapshot: submitted.snapshot }
          })
        },
      },
      {
        name: 'regulus_submit_grade',
        description: '批改当前题目。passed 由你判断，能否点亮由工具决定。',
        parameters: gradeParameters,
        async execute(
          args: {
            exercise_id?: string
            passed?: boolean
            feedback?: string
            mistake_concepts?: string[]
          },
          exec: ToolExec,
        ) {
          return commit(exec, (machine, agent) => {
            const graded = machine.submitGrade(
              currentSnapshot(exec),
              String(args.exercise_id ?? ''),
              {
                passed: args.passed === true,
                feedback: String(args.feedback ?? ''),
                mistake_concepts: args.mistake_concepts,
              },
              userMessages(agent),
            )
            return { text: graded.text, snapshot: graded.snapshot }
          })
        },
      },
      {
        name: 'regulus_back_to_explain',
        description: '学员表示不懂时，从练习回到讲解，当前题作废。',
        parameters: { type: 'object', properties: {} },
        async execute(_args: Record<string, unknown>, exec: ToolExec) {
          return commit(exec, (machine) => {
            const back = machine.backToExplain(currentSnapshot(exec))
            return { text: back.text, snapshot: back.snapshot }
          })
        },
      },
      {
        name: 'regulus_status',
        description: '查看课程进度和建议的下一节。',
        parameters: { type: 'object', properties: { slug: { type: 'string' } } },
        async execute(args: { slug?: string }, exec: ToolExec) {
          return commit(exec, (machine) => ({
            text: machine.status(args.slug).text,
            snapshot: currentSnapshot(exec),
          }))
        },
      },
    ]
    for (const definition of definitions) {
      scope.effect(() => scope.tools.register(withMeta(definition)))
    }
  }

  ctx.on('agent/created', ({ agent }) => {
    const state = store.load()
    const workspace = state.workspaceId ? ctx.workspaceRegistry.get(state.workspaceId) : undefined
    if (!within(agent.session.header?.cwd, workspace?.path ?? state.workspacePath)) return
    attach(agent.ctx)
  })

  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], (scope) => {
      scope.effect(() =>
        scope.connection?.fetch.register(
          {
            path: API_PATH,
            methods: ['GET', 'POST'],
            requestBody: 'buffered',
            fetch: async (request: Request) => {
              if (request.headers.get('sec-fetch-site') === 'cross-site')
                return json({ error: 'cross-site' }, 403)
              if (request.method === 'GET') return json(publicCatalog(courses, store.load()))
              if (!request.headers.get('content-type')?.startsWith('application/json')) {
                return json({ error: 'expected json' }, 400)
              }
              const action = (await request.json()) as { type?: string; path?: string }
              if (action.type !== 'workspace') return json({ error: 'unknown action' }, 400)
              try {
                const requested = String(action.path ?? '').trim()
                const expanded =
                  requested === '~' || requested.startsWith('~/')
                    ? join(homedir(), requested.slice(2))
                    : requested
                const path = resolve(expanded)
                mkdirSync(path, { recursive: true })
                const workspace = await ctx.workspaceRegistry.create(path, 'Regulus 学习')
                const state = store.update((current) => {
                  current.workspaceId = workspace.id
                  current.workspacePath = workspace.path
                })
                return json(publicCatalog(courses, state))
              } catch (error) {
                return json({ error: error instanceof Error ? error.message : 'failed' }, 400)
              }
            },
          },
          'regulus-academy',
        ),
      )
    })
  }
}
