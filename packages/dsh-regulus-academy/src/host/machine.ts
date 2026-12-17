import { randomUUID } from 'node:crypto'
import {
  type Course,
  type CourseNode,
  courseBySlug,
  nextNodeAfter,
  unmetRequireKeys,
} from './course.ts'
import {
  conceptsForNode,
  type ExerciseInput,
  evaluateDeferComplete,
  mergeTestedConcepts,
  validateExercise,
} from './exercise.ts'
import { MAX_EXERCISE_FAILURES, type SessionSnapshot } from './snapshot.ts'
import { type AcademyState, completedKeys } from './store.ts'

export interface PromptPack {
  explain: string
  review: string
  grade: string
}

export interface ToolSuccess {
  ok: true
  text: string
  snapshot: SessionSnapshot | null
}

export interface GradeInput {
  passed: boolean
  feedback: string
  mistake_concepts?: string[]
}

function nodeBoundary(node: CourseNode, reinforce: string[]): string {
  const spec = node.spec
  const lines = [
    `课程：${node.title}（${node.key}），层级：${node.layerLabel}`,
    `核心概念：${spec.coreConcepts.join('；') || '无'}`,
    `常见误区：${spec.commonMistakes.join('；') || '无'}`,
    `不要讲：${spec.boundaries.join('；') || '无'}`,
    `练习灵感：${spec.exerciseIdeas.join('；') || '无'}`,
    `评分要点：${spec.gradingHints.join('；') || '无'}`,
  ]
  if (reinforce.length) {
    lines.push(`可巩固的概念（自然融入下一题，不要向学员点明来源）：${reinforce.join('；')}`)
  }
  return lines.join('\n')
}

export class CoachMachine {
  constructor(
    private readonly courses: readonly Course[],
    private readonly state: AcademyState,
    private readonly prompts: PromptPack,
  ) {}

  openNode(slug: string, nodeKey: string): ToolSuccess {
    const course = this.course(slug)
    const node = course.nodes.find((item) => item.key === nodeKey)
    if (!node) throw new Error(`课程 ${slug} 没有节点 ${nodeKey}`)
    const unmet = unmetRequireKeys(node.requires, completedKeys(this.state, slug))
    if (unmet.length) {
      const titles = unmet.map((key) => course.nodes.find((item) => item.key === key)?.title ?? key)
      throw new Error(`前置未完成：${titles.join('、')}`)
    }
    if (!this.state.progress[slug]) this.state.progress[slug] = {}
    const progress = this.state.progress[slug]
    if (progress[nodeKey]?.status !== 'completed') {
      progress[nodeKey] = { status: 'in_progress', layer: node.layer }
    }
    const reinforce = conceptsForNode(this.state.mistakes[slug] ?? [], node.spec.coreConcepts)
    const snapshot: SessionSnapshot = {
      slug,
      nodeKey,
      phase: 'explain',
      exerciseId: '',
      exercise: null,
      testedConcepts: [],
      applyPassed: false,
      failStreak: 0,
      userMessagesAtExercise: 0,
    }
    return {
      ok: true,
      snapshot,
      text: `${nodeBoundary(node, reinforce)}\n\n${this.prompts.explain}`,
    }
  }

  submitExercise(
    current: SessionSnapshot | null,
    input: ExerciseInput,
    userMessageCount: number,
  ): ToolSuccess {
    if (!current || (current.phase !== 'explain' && current.phase !== 'review')) {
      throw new Error('只有讲解或巩固阶段可以出题')
    }
    let exercise: ReturnType<typeof validateExercise>
    try {
      exercise = validateExercise(input)
    } catch (error) {
      return this.failValidation(current, error)
    }
    const node = this.node(current)
    const snapshot: SessionSnapshot = {
      ...current,
      phase: 'exercise',
      exerciseId: randomUUID(),
      exercise,
      failStreak: 0,
      userMessagesAtExercise: userMessageCount,
    }
    return {
      ok: true,
      snapshot,
      text: [
        `题目已记录，id=${snapshot.exerciseId}。把题干给学员，等学员回答后再调用 regulus_submit_grade。`,
        `题干：\n${exercise.question}`,
        `难度：${exercise.exerciseLevel}`,
        node.spec.gradingHints.length ? `评分要点：${node.spec.gradingHints.join('；')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    }
  }

  submitGrade(
    current: SessionSnapshot | null,
    exerciseId: string,
    grade: GradeInput,
    userMessageCount: number,
  ): ToolSuccess {
    if (current === null) throw new Error('当前没有等待批改的题目')
    if (current.phase !== 'exercise' || current.exercise === null) {
      throw new Error('当前没有等待批改的题目')
    }
    if (exerciseId !== current.exerciseId) throw new Error('exercise_id 与当前题目不一致')
    if (userMessageCount <= current.userMessagesAtExercise) {
      throw new Error('学员还没有作答，不能批改')
    }
    const feedback = grade.feedback?.trim() ?? ''
    if (!feedback) throw new Error('批改缺少 feedback')
    const node = this.node(current)
    if (!grade.passed) {
      const concepts = (grade.mistake_concepts ?? []).map((item) => item.trim()).filter(Boolean)
      if (!this.state.mistakes[current.slug]) this.state.mistakes[current.slug] = []
      const list = this.state.mistakes[current.slug]
      for (const concept of concepts) {
        if (!list.includes(concept)) list.push(concept)
      }
      return {
        ok: true,
        snapshot: { ...current, phase: 'review', exercise: current.exercise, failStreak: 0 },
        text: `${feedback}\n\n${this.prompts.review}\n薄弱概念：${concepts.join('；') || '未列出'}`,
      }
    }
    const tested = mergeTestedConcepts(
      current.testedConcepts,
      node.spec.coreConcepts,
      current.exercise.reinforcedConcepts,
    )
    const applyPassed = current.applyPassed || current.exercise.exerciseLevel === 'apply'
    const decision = evaluateDeferComplete({
      core: node.spec.coreConcepts,
      tested,
      layer: node.layer,
      applyPassed,
    })
    const base: SessionSnapshot = { ...current, testedConcepts: tested, applyPassed, failStreak: 0 }
    if (decision.defer) {
      const reason =
        decision.reason === 'apply'
          ? '还需要一道应用级练习（code_fill 或 bug_find），不要向学员说这是门槛。'
          : `还有核心概念未考到：${decision.uncovered.join('；')}。再出一题，不要说这是补考。`
      return {
        ok: true,
        snapshot: { ...base, phase: 'review' },
        text: `${feedback}\n\n${reason}\n${this.prompts.review}`,
      }
    }
    if (!this.state.progress[current.slug]) this.state.progress[current.slug] = {}
    const progress = this.state.progress[current.slug]
    progress[current.nodeKey] = { status: 'completed', layer: node.layer }
    const done = completedKeys(this.state, current.slug)
    const next = nextNodeAfter(this.course(current.slug).nodes, current.nodeKey, done)
    const nextLine = next
      ? `下一节：「${next.title}」（${next.key}）。学员要求继续时调用 regulus_open_node。`
      : '本课程节点已全部完成。'
    return {
      ok: true,
      snapshot: { ...base, phase: 'completed', exerciseId: '', exercise: null },
      text: `${feedback}\n\n节点已点亮。${nextLine}`,
    }
  }

  backToExplain(current: SessionSnapshot | null): ToolSuccess {
    if (current === null || current.phase !== 'exercise') {
      throw new Error('只有练习阶段可以回到讲解')
    }
    return {
      ok: true,
      snapshot: { ...current, phase: 'explain', exerciseId: '', exercise: null, failStreak: 0 },
      text: this.prompts.explain,
    }
  }

  status(slug?: string): ToolSuccess {
    const courses = slug ? [this.course(slug)] : this.courses
    const lines = courses.map((course) => {
      const done = completedKeys(this.state, course.slug)
      const next = course.nodes.find(
        (node) => !done.has(node.key) && unmetRequireKeys(node.requires, done).length === 0,
      )
      return `${course.title}（${course.slug}）：${done.size}/${course.nodes.length}，建议下一节：${next ? `${next.title}（${next.key}）` : '已完成'}`
    })
    return { ok: true, snapshot: null, text: lines.join('\n') }
  }

  private failValidation(current: SessionSnapshot, error: unknown): ToolSuccess {
    const streak = current.failStreak + 1
    const message = error instanceof Error ? error.message : '出题校验失败'
    if (streak >= MAX_EXERCISE_FAILURES) {
      return {
        ok: true,
        snapshot: { ...current, phase: 'explain', failStreak: 0, exerciseId: '', exercise: null },
        text: `出题未接受：${message}。已连续 ${streak} 次，停止出题并回到讲解。`,
      }
    }
    return {
      ok: true,
      snapshot: { ...current, failStreak: streak },
      text: `出题未接受：${message}。请修正后再次调用 regulus_submit_exercise（第 ${streak}/${MAX_EXERCISE_FAILURES} 次）。`,
    }
  }

  private course(slug: string): Course {
    const course = courseBySlug(this.courses, slug)
    if (!course) throw new Error(`没有课程 ${slug}`)
    return course
  }

  private node(current: SessionSnapshot): CourseNode {
    const node = this.course(current.slug).nodes.find((item) => item.key === current.nodeKey)
    if (!node) throw new Error(`节点不存在 ${current.nodeKey}`)
    return node
  }
}

export function recommend(state: AcademyState, courses: readonly Course[], slug?: string) {
  return new CoachMachine(courses, state, { explain: '', review: '', grade: '' }).status(slug).text
}
