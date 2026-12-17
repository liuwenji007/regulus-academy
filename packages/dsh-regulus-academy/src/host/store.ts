import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const STATE_VERSION = 1

export interface NodeProgress {
  status: 'in_progress' | 'completed'
  layer: string
}

export interface AcademyState {
  version: number
  workspaceId: string
  workspacePath: string
  progress: Record<string, Record<string, NodeProgress>>
  mistakes: Record<string, string[]>
}

export function emptyState(): AcademyState {
  return { version: STATE_VERSION, workspaceId: '', workspacePath: '', progress: {}, mistakes: {} }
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
