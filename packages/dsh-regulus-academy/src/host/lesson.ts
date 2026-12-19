import { type Course, courseBySlug } from './course.ts'
import type { ExerciseInput } from './exercise.ts'
import type { Complete } from './llm.ts'
import { extractJson } from './llm.ts'
import { CoachMachine, type PromptPack } from './machine.ts'
import type { AcademyState, LessonState } from './store.ts'

const EXERCISE_ATTEMPTS = 3

export function wantsExercise(text: string): boolean {
  return /开始练习|出题|来一题|做题|练习一下/.test(text)
}

export function wantsBack(text: string): boolean {
  return /回到讲解|再讲一遍|重新讲|我不懂|没听懂/.test(text)
}

function nodeOf(courses: readonly Course[], slug: string, key: string) {
  const course = courseBySlug(courses, slug)
  const node = course?.nodes.find((item) => item.key === key)
  if (!course || !node) throw new Error('节点不存在')
  return { course, node }
}

function boundary(courses: readonly Course[], slug: string, key: string): string {
  const { course, node } = nodeOf(courses, slug, key)
  const spec = node.spec
  return [
    `课程：${course.title} / ${node.title}`,
    `核心概念：${spec.coreConcepts.join('；')}`,
    `常见误区：${spec.commonMistakes.join('；')}`,
    `不要讲：${spec.boundaries.join('；')}`,
    `评分要点：${spec.gradingHints.join('；')}`,
  ].join('\n')
}

function publicLesson(lesson: LessonState, courses: readonly Course[]) {
  const { node } = nodeOf(courses, lesson.slug, lesson.nodeKey)
  return {
    slug: lesson.slug,
    nodeKey: lesson.nodeKey,
    title: node.title,
    phase: lesson.snapshot.phase,
    messages: lesson.messages,
  }
}

function say(lesson: LessonState, role: 'user' | 'assistant', text: string) {
  lesson.messages.push({ role, text })
}

async function explain(
  complete: Complete,
  prompts: PromptPack,
  courses: readonly Course[],
  lesson: LessonState,
  instruction: string,
) {
  const text = await complete(
    `${boundary(courses, lesson.slug, lesson.nodeKey)}\n\n${prompts.explain}\n\n${instruction}\n不要出题，不要宣布点亮。`,
    lesson.messages,
  )
  say(lesson, 'assistant', text)
}

async function askExercise(
  complete: Complete,
  machine: CoachMachine,
  courses: readonly Course[],
  lesson: LessonState,
) {
  let last = '出题失败'
  for (let attempt = 1; attempt <= EXERCISE_ATTEMPTS; attempt++) {
    const raw = await complete(
      `${boundary(courses, lesson.slug, lesson.nodeKey)}\n只输出一道题的 JSON，不要解释。字段：question, question_type, answer_format, choices, choice_mode, correct_choice, correct_choices, reinforced_concepts。question_type 只能是 code_fill、bug_find、short_answer。answer_format 只能是 text、json、choice。不要把答案写进题干。`,
      [...lesson.messages, { role: 'user', text: `请出题。若上次失败，原因是：${last}` }],
    )
    try {
      const input = extractJson(raw) as ExerciseInput
      const submitted = machine.submitExercise(lesson.snapshot, input, lesson.userTurns)
      lesson.snapshot = submitted.snapshot ?? lesson.snapshot
      if (lesson.snapshot.phase !== 'exercise' || !lesson.snapshot.exercise) {
        last = submitted.text
        continue
      }
      const exercise = lesson.snapshot.exercise
      const choices = exercise.choices.length
        ? `\n${exercise.choices.map((item, index) => `${String.fromCharCode(65 + index)}. ${item}`).join('\n')}`
        : ''
      say(lesson, 'assistant', `${exercise.question}${choices}\n\n做完后直接把答案发给我。`)
      return
    } catch (error) {
      last = error instanceof Error ? error.message : '出题校验失败'
    }
  }
  lesson.snapshot = {
    ...lesson.snapshot,
    phase: 'explain',
    exerciseId: '',
    exercise: null,
    failStreak: 0,
  }
  say(lesson, 'assistant', `这道题没有通过校验，先回到讲解。${last}`)
}

function choicePassed(lesson: LessonState, answer: string): boolean | null {
  const exercise = lesson.snapshot.exercise
  if (exercise?.answerFormat !== 'choice' || exercise.choiceMode !== 'single') return null
  const letter = answer
    .trim()
    .toUpperCase()
    .replace(/[^A-E]/g, '')
    .slice(0, 1)
  if (!letter) return null
  return letter === exercise.correctChoice
}

async function gradeAnswer(
  complete: Complete,
  machine: CoachMachine,
  prompts: PromptPack,
  courses: readonly Course[],
  lesson: LessonState,
  answer: string,
) {
  const exercise = lesson.snapshot.exercise
  if (!exercise) throw new Error('当前没有题目')
  if (exercise.answerFormat === 'json') {
    try {
      JSON.parse(answer)
    } catch {
      say(lesson, 'assistant', '请使用合法 JSON 作答。')
      return
    }
  }
  const raw = await complete(
    `${boundary(courses, lesson.slug, lesson.nodeKey)}\n${prompts.grade}\n题目：${exercise.question}\n学员答案：${answer}\n只输出 JSON：passed, feedback, mistake_concepts。`,
    lesson.messages,
  )
  const grade = extractJson(raw) as {
    passed?: boolean
    feedback?: string
    mistake_concepts?: string[]
  }
  const local = choicePassed(lesson, answer)
  const graded = machine.submitGrade(
    lesson.snapshot,
    lesson.snapshot.exerciseId,
    {
      passed: local ?? grade.passed === true,
      feedback: String(grade.feedback ?? '').trim() || '这轮还没完全过关。',
      mistake_concepts: grade.mistake_concepts,
    },
    lesson.userTurns,
  )
  lesson.snapshot = graded.snapshot ?? lesson.snapshot
  const feedback = String(grade.feedback ?? '').trim() || graded.text.split('\n')[0]
  if (lesson.snapshot.phase === 'completed') {
    say(lesson, 'assistant', `${feedback}\n\n这一节已点亮。`)
    return
  }
  say(lesson, 'assistant', feedback)
  if (lesson.snapshot.phase === 'review') await askExercise(complete, machine, courses, lesson)
}

export async function openLesson(
  state: AcademyState,
  courses: readonly Course[],
  prompts: PromptPack,
  complete: Complete,
  slug: string,
  nodeKey: string,
): Promise<ReturnType<typeof publicLesson>> {
  const machine = new CoachMachine(courses, state, prompts)
  const opened = machine.openNode(slug, nodeKey)
  if (!opened.snapshot) throw new Error('没能打开节点')
  const lesson: LessonState = {
    slug,
    nodeKey,
    snapshot: opened.snapshot,
    messages: [],
    userTurns: 0,
  }
  await explain(
    complete,
    prompts,
    courses,
    lesson,
    '先讲解这个节点，最后邀请学员提问或回复「开始练习」。',
  )
  state.lesson = lesson
  return publicLesson(lesson, courses)
}

export async function continueLesson(
  state: AcademyState,
  courses: readonly Course[],
  prompts: PromptPack,
  complete: Complete,
  text: string,
  action: 'say' | 'exercise' | 'back',
): Promise<ReturnType<typeof publicLesson>> {
  const lesson = state.lesson
  if (!lesson) throw new Error('还没有打开的学习节点')
  const machine = new CoachMachine(courses, state, prompts)
  const said = text.trim()
  if (action === 'back' || (said && wantsBack(said))) {
    if (said) {
      lesson.userTurns += 1
      say(lesson, 'user', said)
    }
    const back = machine.backToExplain(lesson.snapshot)
    lesson.snapshot = back.snapshot ?? lesson.snapshot
    await explain(complete, prompts, courses, lesson, '学员要求回到讲解。针对刚才的卡点再讲一次。')
    return publicLesson(lesson, courses)
  }
  if (
    action === 'exercise' ||
    (said && wantsExercise(said) && lesson.snapshot.phase !== 'exercise')
  ) {
    if (said) {
      lesson.userTurns += 1
      say(lesson, 'user', said)
    }
    if (lesson.snapshot.phase === 'completed') throw new Error('这一节已经点亮')
    if (lesson.snapshot.phase === 'exercise') throw new Error('当前已有一道题，先作答')
    await askExercise(complete, machine, courses, lesson)
    return publicLesson(lesson, courses)
  }
  if (!said) throw new Error('请输入内容')
  lesson.userTurns += 1
  say(lesson, 'user', said)
  if (lesson.snapshot.phase === 'exercise') {
    await gradeAnswer(complete, machine, prompts, courses, lesson, said)
    return publicLesson(lesson, courses)
  }
  if (lesson.snapshot.phase === 'completed') {
    await explain(
      complete,
      prompts,
      courses,
      lesson,
      '节点已点亮。只回答这个问题，不要出新题，不要切换节点。',
    )
    return publicLesson(lesson, courses)
  }
  await explain(complete, prompts, courses, lesson, '回答学员刚才的问题。')
  return publicLesson(lesson, courses)
}

export function currentLesson(state: AcademyState, courses: readonly Course[]) {
  return state.lesson ? publicLesson(state.lesson, courses) : null
}
