import { describe, expect, it } from 'vitest'
import {
  evaluateDeferComplete,
  mergeTestedConcepts,
  sanitizeExerciseQuestion,
  validateExercise,
} from '../src/host/exercise.ts'

describe('exercise rules', () => {
  it('strips copyable examples', () => {
    expect(
      sanitizeExerciseQuestion('请将四个空依次填写（用空格分隔即可，如 `Partial Pick Exclude`）：'),
    ).toBe('请将四个空依次填写（用空格分隔即可）：')
    expect(
      sanitizeExerciseQuestion("补全类型定义。\n\n如 `Partial<Pick<User, 'name'>>` 的写法。"),
    ).toBe('补全类型定义。')
    const plain = '请写出类型定义。'
    expect(sanitizeExerciseQuestion(plain)).toBe(plain)
  })

  it('rejects a choice without options and a code fill without a template', () => {
    expect(() =>
      validateExercise({
        question: '哪个是无缓冲 channel？',
        question_type: 'short_answer',
        answer_format: 'choice',
        choices: ['只有一个'],
        correct_choice: 'A',
      }),
    ).toThrow(/2 到 5/)
    expect(() =>
      validateExercise({
        question: '补全下面的代码',
        question_type: 'code_fill',
        answer_format: 'text',
      }),
    ).toThrow(/代码模板/)
    const exercise = validateExercise({
      question: '```go\nfunc ping() {}\n```\n补上发送',
      question_type: 'code_fill',
      answer_format: 'json',
      reinforced_concepts: ['发送'],
    })
    expect(exercise.answerFormat).toBe('text')
    expect(exercise.exerciseLevel).toBe('apply')
  })

  it('defers completion until concepts and an apply exercise are covered', () => {
    const core = ['a', 'b', 'c']
    expect(
      evaluateDeferComplete({ core, tested: ['a'], layer: 'entry', applyPassed: false }).reason,
    ).toBe('coverage')
    expect(
      evaluateDeferComplete({ core, tested: ['a', 'b'], layer: 'entry', applyPassed: false }).defer,
    ).toBe(false)
    expect(
      evaluateDeferComplete({
        core: ['a', 'b'],
        tested: ['a', 'b'],
        layer: 'intermediate',
        applyPassed: false,
      }).reason,
    ).toBe('apply')
    expect(mergeTestedConcepts([], ['goroutine 是轻量级执行单元'], ['轻量级执行单元'])).toEqual([
      'goroutine 是轻量级执行单元',
    ])
  })
})
