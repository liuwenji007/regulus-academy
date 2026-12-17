import type { ExerciseContext } from './exercise.ts'

export type Phase = 'explain' | 'exercise' | 'review' | 'completed'

export interface SessionSnapshot {
  slug: string
  nodeKey: string
  phase: Phase
  exerciseId: string
  exercise: ExerciseContext | null
  testedConcepts: string[]
  applyPassed: boolean
  failStreak: number
  userMessagesAtExercise: number
}

export const META_KIND = 'regulus-academy/snapshot'
export const MAX_EXERCISE_FAILURES = 3

export function emptySnapshot(): SessionSnapshot | null {
  return null
}

export function isSnapshot(value: unknown): value is SessionSnapshot {
  if (value === null || typeof value !== 'object') return false
  const snap = value as Partial<SessionSnapshot>
  return (
    typeof snap.slug === 'string' &&
    typeof snap.nodeKey === 'string' &&
    typeof snap.phase === 'string'
  )
}
