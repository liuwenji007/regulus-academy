import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Academy } from '../src/host/academy.ts'
import { Coach } from '../src/host/coach.ts'
import { AcademyDb } from '../src/host/db.ts'
import { loadTriggers } from '../src/host/triggers.ts'

const assets = join(import.meta.dirname, '../assets')

function academy() {
  loadTriggers(assets)
  const dir = mkdtempSync(join(tmpdir(), 'regulus-'))
  return new Academy(new AcademyDb(join(dir, 'academy.db')), assets)
}

describe('coach loop', () => {
  it('keeps the same question after the first wrong answer and swaps after the second', async () => {
    const store = academy()
    const user = store.createUser('测试')
    store.seedBuiltins(user.id)
    const domain = store.listDomains(user.id).find((item) => item.slug === 'go-concurrency')
    expect(domain).toBeTruthy()
    const session = store.createSession(user.id, domain!, 'goroutine_basics')
    const coach = new Coach(store, assets, async (system) => {
      if (system.includes('只输出一道题的 JSON')) {
        return JSON.stringify({
          question: system.includes('换一道相似题') ? '相似题？' : '第一题？',
          question_type: 'short_answer',
          answer_format: 'choice',
          choices: ['对', '错'],
          choice_mode: 'single',
          correct_choice: 'A',
          reinforced_concepts: ['goroutine'],
        })
      }
      return JSON.stringify({ passed: false, feedback: '再想想', mistake_concepts: ['goroutine'] })
    })
    await coach.begin(session)
    const started = await coach.handle(store.getSession(session.id)!, '开始练习')
    expect(started.phase).toBe('exercise')
    const first = await coach.handle(store.getSession(session.id)!, 'B')
    expect(first.content).toContain('再答一次')
    expect(first.exercise?.answerFormat).toBe('choice')
    const kept = JSON.parse(store.getSession(session.id)!.contextJson) as {
      exercise?: { question?: string }
    }
    expect(kept.exercise?.question).toContain('第一题')
    const second = await coach.handle(store.getSession(session.id)!, 'B')
    expect(second.content).toContain('相似题')
  })

  it('keeps the grade feedback with the swapped question after the second miss', async () => {
    const store = academy()
    const user = store.createUser('测试')
    store.seedBuiltins(user.id)
    const domain = store.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const session = store.createSession(user.id, domain, 'goroutine_basics')
    const coach = new Coach(store, assets, async (system) => {
      if (system.includes('只输出一道题的 JSON')) {
        return JSON.stringify({
          question: system.includes('换一道相似题') ? '相似题？' : '第一题？',
          question_type: 'short_answer',
          answer_format: 'choice',
          choices: ['对', '错'],
          choice_mode: 'single',
          correct_choice: 'A',
          reinforced_concepts: ['goroutine'],
        })
      }
      return JSON.stringify({
        passed: false,
        feedback: '第二次还是没抓住区别',
        mistake_concepts: ['goroutine'],
      })
    })
    await coach.begin(session)
    await coach.handle(store.getSession(session.id)!, '开始练习')
    await coach.handle(store.getSession(session.id)!, 'B')
    await coach.handle(store.getSession(session.id)!, 'B')
    const last = store.messages(session.id).at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toContain('第二次还是没抓住区别')
    expect(last?.content).toContain('相似题')
  })

  it('keeps the pass feedback with the next question when coverage is still short', async () => {
    const store = academy()
    const user = store.createUser('测试')
    store.seedBuiltins(user.id)
    const domain = store.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const session = store.createSession(user.id, domain, 'goroutine_basics')
    let questions = 0
    const coach = new Coach(store, assets, async (system) => {
      if (system.includes('只输出一道题的 JSON')) {
        questions += 1
        return JSON.stringify({
          question: questions === 1 ? '第一题？' : '覆盖题？',
          question_type: 'short_answer',
          answer_format: 'choice',
          choices: ['对', '错'],
          choice_mode: 'single',
          correct_choice: 'A',
          reinforced_concepts: ['goroutine 是 Go 的轻量级并发执行单元'],
        })
      }
      if (system.includes('选择题已由程序判定')) {
        return JSON.stringify({
          passed: true,
          feedback: '这题过了，还差两个概念。',
          mistake_concepts: [],
        })
      }
      return '讲解'
    })
    await coach.begin(session)
    await coach.handle(store.getSession(session.id)!, '开始练习')
    await coach.handle(store.getSession(session.id)!, 'A')
    const last = store.messages(session.id).at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toContain('这题过了，还差两个概念。')
    expect(last?.content).toContain('覆盖题？')
  })

  it('keeps the mastery feedback with the next question when mastery is not confirmed', async () => {
    const store = academy()
    const user = store.createUser('测试')
    store.seedBuiltins(user.id)
    const domain = store.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const session = store.createSession(user.id, domain, 'goroutine_basics')
    let questions = 0
    const coach = new Coach(store, assets, async (system) => {
      if (system.includes('只输出一道题的 JSON')) {
        questions += 1
        return JSON.stringify({
          question: questions === 1 ? '第一题？' : '补练题？',
          question_type: 'short_answer',
          answer_format: 'choice',
          choices: ['对', '错'],
          choice_mode: 'single',
          correct_choice: 'A',
          reinforced_concepts: [
            'goroutine 是 Go 的轻量级并发执行单元',
            '与操作系统线程的区别：更小的栈、由 Go runtime 调度',
            '使用 go 关键字启动',
          ],
        })
      }
      if (system.includes('选择题已由程序判定')) {
        return JSON.stringify({ passed: true, feedback: '这题过了。', mistake_concepts: [] })
      }
      if (system.includes('是否已经掌握')) {
        return JSON.stringify({ passed: false, feedback: '还需要再练一练。' })
      }
      return '讲解'
    })
    await coach.begin(session)
    await coach.handle(store.getSession(session.id)!, '开始练习')
    await coach.handle(store.getSession(session.id)!, 'A')
    const last = store.messages(session.id).at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content).toContain('还需要再练一练。')
    expect(last?.content).toContain('补练题？')
  })

  it('does not light a node when mastery is not confirmed', async () => {
    const store = academy()
    const user = store.createUser('测试')
    store.seedBuiltins(user.id)
    const domain = store.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const session = store.createSession(user.id, domain, 'goroutine_basics')
    const coach = new Coach(store, assets, async (system) => {
      if (system.includes('是否已经掌握')) {
        return JSON.stringify({ passed: false, feedback: '还需要再练一练。' })
      }
      return '讲解'
    })
    await coach.begin(session)
    const result = await coach.handle(store.getSession(session.id)!, '已经掌握')
    expect(result.phase).not.toBe('completed')
    expect(store.progress(user.id, domain.id).some((item) => item.status === 'completed')).toBe(
      false,
    )
  })

  it('lights a node only after coverage and mastery both pass', async () => {
    const store = academy()
    const user = store.createUser('测试')
    store.seedBuiltins(user.id)
    const domain = store.listDomains(user.id).find((item) => item.slug === 'go-concurrency')!
    const session = store.createSession(user.id, domain, 'goroutine_basics')
    const coach = new Coach(store, assets, async (system) => {
      if (system.includes('只输出一道题的 JSON')) {
        return JSON.stringify({
          question: 'goroutine 是什么？',
          question_type: 'short_answer',
          answer_format: 'choice',
          choices: ['轻量级并发单元', '操作系统进程'],
          choice_mode: 'single',
          correct_choice: 'A',
          reinforced_concepts: [
            'goroutine 是 Go 的轻量级并发执行单元',
            '与操作系统线程的区别：更小的栈、由 Go runtime 调度',
            '使用 go 关键字启动',
          ],
        })
      }
      if (system.includes('选择题已由程序判定')) {
        return JSON.stringify({ passed: true, feedback: '这题过了。', mistake_concepts: [] })
      }
      if (system.includes('是否已经掌握')) {
        return JSON.stringify({ passed: true, feedback: '可以进入下一节。' })
      }
      return '讲解'
    })
    await coach.begin(session)
    await coach.handle(store.getSession(session.id)!, '开始练习')
    const graded = await coach.handle(store.getSession(session.id)!, 'A')
    expect(graded.phase).toBe('completed')
    expect(graded.nodeCompleted).toBe(true)
    expect(store.progress(user.id, domain.id).some((item) => item.status === 'completed')).toBe(
      true,
    )
    expect(store.getSession(session.id)?.status).toBe('completed')
  })
})
