import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadCourses } from '../src/host/course.ts'
import { CoachMachine } from '../src/host/machine.ts'
import { ProgressStore } from '../src/host/store.ts'

const courses = loadCourses(resolve(dirname(fileURLToPath(import.meta.url)), '../assets'))
const prompts = { explain: 'EXPLAIN', review: 'REVIEW', grade: 'GRADE' }

function setup() {
  const store = new ProgressStore(join(mkdtempSync(join(tmpdir(), 'regulus-')), 'state.json'))
  const state = store.load()
  const machine = new CoachMachine(courses, state, prompts)
  return { store, state, machine }
}

const exercise = {
  question: '用一句话说明 goroutine 和线程的差别。',
  question_type: 'short_answer' as const,
  answer_format: 'text' as const,
  reinforced_concepts: ['goroutine'],
}

describe('coach machine', () => {
  it('lights a node only after a real answer and records a miss as review', () => {
    const { state, machine } = setup()
    const opened = machine.openNode('go-concurrency', 'goroutine_basics')
    expect(opened.snapshot?.phase).toBe('explain')
    expect(opened.text).toContain('EXPLAIN')
    const asked = machine.submitExercise(opened.snapshot, exercise, 1)
    expect(asked.snapshot?.phase).toBe('exercise')
    expect(() =>
      machine.submitGrade(
        asked.snapshot,
        asked.snapshot?.exerciseId ?? '',
        { passed: true, feedback: '好' },
        1,
      ),
    ).toThrow(/还没有作答/)
    const missed = machine.submitGrade(
      asked.snapshot,
      asked.snapshot?.exerciseId ?? '',
      { passed: false, feedback: '还没说到调度', mistake_concepts: ['调度'] },
      2,
    )
    expect(missed.snapshot?.phase).toBe('review')
    expect(state.mistakes['go-concurrency']).toContain('调度')
    const again = machine.submitExercise(missed.snapshot, exercise, 2)
    const passed = machine.submitGrade(
      again.snapshot,
      again.snapshot?.exerciseId ?? '',
      { passed: true, feedback: '这次说清了', mistake_concepts: [] },
      3,
    )
    expect(passed.snapshot?.phase === 'completed' || passed.snapshot?.phase === 'review').toBe(true)
  })

  it('refuses a node whose prerequisite is unfinished and injects a saved mistake', () => {
    const { state, machine } = setup()
    expect(() => machine.openNode('go-concurrency', 'channel')).toThrow(/前置未完成/)
    state.progress['go-concurrency'] = {
      goroutine_basics: { status: 'completed', layer: 'entry' },
      first_goroutine: { status: 'completed', layer: 'entry' },
      waitgroup: { status: 'completed', layer: 'entry' },
    }
    state.mistakes['go-concurrency'] = ['无缓冲 channel 的同步特性']
    const opened = machine.openNode('go-concurrency', 'channel')
    expect(opened.text).toContain('无缓冲 channel 的同步特性')
    expect(opened.text).not.toContain('错题')
  })

  it('returns to explain after repeated invalid exercises', () => {
    const { machine } = setup()
    const opened = machine.openNode('go-concurrency', 'goroutine_basics')
    let snap = opened.snapshot
    for (let i = 0; i < 2; i += 1) {
      const failed = machine.submitExercise(snap, { question: '  ' }, 1)
      expect(failed.text).toContain('未接受')
      snap = failed.snapshot
    }
    const stopped = machine.submitExercise(snap, { question: '' }, 1)
    expect(stopped.snapshot?.phase).toBe('explain')
  })
})
