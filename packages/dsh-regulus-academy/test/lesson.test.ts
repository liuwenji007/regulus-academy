import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadCourses } from '../src/host/course.ts'
import { continueLesson, openLesson } from '../src/host/lesson.ts'
import { ProgressStore } from '../src/host/store.ts'

const courses = loadCourses(resolve(dirname(fileURLToPath(import.meta.url)), '../assets'))
const prompts = { explain: 'EXPLAIN', review: 'REVIEW', grade: 'GRADE' }

function store() {
  return new ProgressStore(join(mkdtempSync(join(tmpdir(), 'regulus-lesson-')), 'state.json'))
}

describe('owned lesson loop', () => {
  it('shows an exercise only after validation and refuses to light without an answer', async () => {
    const progress = store()
    const state = progress.load()
    const replies = [
      '先讲 goroutine。',
      JSON.stringify({
        question: 'goroutine 和线程有什么差别？',
        question_type: 'short_answer',
        answer_format: 'text',
        reinforced_concepts: ['goroutine'],
      }),
    ]
    const complete = async () => replies.shift() ?? '继续讲。'
    const opened = await openLesson(
      state,
      courses,
      prompts,
      complete,
      'go-concurrency',
      'goroutine_basics',
    )
    expect(opened.phase).toBe('explain')
    expect(opened.messages[0]?.text).toContain('goroutine')
    const asked = await continueLesson(state, courses, prompts, complete, '', 'exercise')
    expect(asked.phase).toBe('exercise')
    expect(asked.messages.at(-1)?.text).toContain('差别')
    expect(state.progress['go-concurrency']?.goroutine_basics?.status).toBe('in_progress')
  })

  it('rejects a locked node before calling the model', async () => {
    const state = store().load()
    let called = false
    await expect(
      openLesson(
        state,
        courses,
        prompts,
        async () => {
          called = true
          return 'no'
        },
        'go-concurrency',
        'channel',
      ),
    ).rejects.toThrow(/前置/)
    expect(called).toBe(false)
  })
})
