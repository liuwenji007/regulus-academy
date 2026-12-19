import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { SessionSnapshot } from './snapshot.ts'

export const STATE_VERSION = 1

export interface NodeProgress {
  status: 'in_progress' | 'completed'
  layer: string
}

export interface LessonMessage {
  role: 'user' | 'assistant'
  text: string
}

export interface LessonState {
  slug: string
  nodeKey: string
  snapshot: SessionSnapshot
  messages: LessonMessage[]
  userTurns: number
}

export interface AcademyState {
  version: number
  workspaceId: string
  workspacePath: string
  progress: Record<string, Record<string, NodeProgress>>
  mistakes: Record<string, string[]>
  lesson: LessonState | null
}

export function emptyState(): AcademyState {
  return {
    version: STATE_VERSION,
    workspaceId: '',
    workspacePath: '',
    progress: {},
    mistakes: {},
    lesson: null,
  }
}

export function parseState(raw: string): AcademyState {
  const data = JSON.parse(raw) as Partial<AcademyState>
  if (
    data.version !== STATE_VERSION ||
    typeof data.progress !== 'object' ||
    data.progress === null
  ) {
    throw new Error('invalid academy state')
  }
  return {
    version: STATE_VERSION,
    workspaceId: typeof data.workspaceId === 'string' ? data.workspaceId : '',
    workspacePath: typeof data.workspacePath === 'string' ? data.workspacePath : '',
    progress: data.progress,
    mistakes: data.mistakes && typeof data.mistakes === 'object' ? data.mistakes : {},
    lesson: parseLesson(data.lesson),
  }
}

function parseLesson(value: unknown): LessonState | null {
  if (!value || typeof value !== 'object') return null
  const lesson = value as Partial<LessonState>
  if (typeof lesson.slug !== 'string' || typeof lesson.nodeKey !== 'string') return null
  if (!lesson.snapshot || typeof lesson.snapshot !== 'object') return null
  if (!Array.isArray(lesson.messages)) return null
  return {
    slug: lesson.slug,
    nodeKey: lesson.nodeKey,
    snapshot: lesson.snapshot,
    messages: lesson.messages.filter(
      (item): item is LessonMessage =>
        !!item &&
        (item.role === 'user' || item.role === 'assistant') &&
        typeof item.text === 'string',
    ),
    userTurns: typeof lesson.userTurns === 'number' ? lesson.userTurns : 0,
  }
}

export class ProgressStore {
  constructor(private readonly file: string) {}

  load(): AcademyState {
    try {
      return parseState(readFileSync(this.file, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return emptyState()
      try {
        renameSync(this.file, `${this.file}.bad`)
      } catch {
        // The unreadable file stays in place; the next write replaces it.
      }
      return emptyState()
    }
  }

  update(change: (state: AcademyState) => void): AcademyState {
    const state = this.load()
    change(state)
    mkdirSync(dirname(this.file), { recursive: true })
    const next = `${this.file}.${process.pid}.tmp`
    writeFileSync(next, `${JSON.stringify(state, null, 2)}\n`)
    renameSync(next, this.file)
    return state
  }
}

export function completedKeys(state: AcademyState, slug: string): Set<string> {
  const nodes = state.progress[slug] ?? {}
  return new Set(
    Object.entries(nodes)
      .filter(([, progress]) => progress.status === 'completed')
      .map(([key]) => key),
  )
}
