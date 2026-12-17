import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  type ExerciseJson,
  exerciseSchema,
  type GradeJson,
  gradeSchema,
} from '../src/host/schema-types.ts'

const BANNED = ['$ref', 'oneOf', 'allOf', 'anyOf', 'pattern', 'format', 'minimum', 'maximum']
const KNOWN: Record<string, string[]> = {
  'planning_result.json': ['$ref'],
  'progress.schema.json': ['format', 'maximum', 'minimum'],
  'channel_nav.json': ['maximum', 'minimum'],
}

function bannedKeys(value: unknown, found: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) bannedKeys(item, found)
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) {
    if (BANNED.includes(key)) found.add(key)
    bannedKeys(child, found)
  }
}

describe('tool schemas', () => {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../assets/schemas')

  it('keeps exercise and grade inside the DSH schema subset', () => {
    for (const [name, typed] of [
      ['exercise.json', exerciseSchema],
      ['grade.json', gradeSchema],
    ] as const) {
      const file = JSON.parse(readFileSync(join(dir, name), 'utf8')) as { required?: string[] }
      const found = new Set<string>()
      bannedKeys(file, found)
      expect([...found]).toEqual([])
      expect([...(file.required ?? [])].sort()).toEqual([...typed.required].sort())
    }
    const exercise = {
      question: 'q',
      question_type: 'short_answer',
      answer_format: 'text',
      reinforced_concepts: [],
    } satisfies ExerciseJson
    const grade = { passed: true, feedback: 'ok', mistake_concepts: [] } satisfies GradeJson
    expect(exercise.question).toBe('q')
    expect(grade.passed).toBe(true)
  })

  it('flags new unsupported keywords outside the known schemas', () => {
    for (const name of readdirSync(dir).filter((file) => file.endsWith('.json'))) {
      const found = new Set<string>()
      bannedKeys(JSON.parse(readFileSync(join(dir, name), 'utf8')), found)
      expect([...found].sort(), name).toEqual(KNOWN[name] ?? [])
    }
  })
})
