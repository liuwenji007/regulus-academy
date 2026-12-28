import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Academy, DomainRow, SessionRow } from './academy.ts'
import type { CourseNode } from './course.ts'
import {
  type ExerciseContext,
  type ExerciseInput,
  evaluateDeferComplete,
  mergeTestedConcepts,
  validateExercise,
} from './exercise.ts'
import { type Complete, extractJson } from './llm.ts'
import { matchTrigger } from './triggers.ts'

export interface CoachResult {
  role: 'assistant'
  content: string
  phase: string
  exercise?: {
    answerFormat: string
    questionType?: string
    choices?: string[]
    choiceMode?: string
  } | null
  nodeCompleted?: boolean
  progressUpdated?: boolean
  nextNodeKey?: string
  nextNodeTitle?: string
}

interface SessionContext {
  exercise: (ExerciseContext & { wrongAttempts: number }) | null
  lastExercise: (ExerciseContext & { wrongAttempts: number }) | null
  testedConcepts: string[]
  applyPassed: boolean
  recentMistakes: string[]
}

type Stream = (event: {
  type: string
  stage?: string
  text?: string
  message?: CoachResult
}) => void

function readContext(session: SessionRow): SessionContext {
  const raw = JSON.parse(session.contextJson || '{}') as Partial<SessionContext>
  return {
    exercise: raw.exercise ?? null,
    lastExercise: raw.lastExercise ?? null,
    testedConcepts: raw.testedConcepts ?? [],
    applyPassed: raw.applyPassed === true,
    recentMistakes: raw.recentMistakes ?? [],
  }
}

function prompt(assetsDir: string, name: string): string {
  return readFileSync(join(assetsDir, 'prompts', name), 'utf8').trim()
}

function nodeOf(domain: DomainRow, nodeKey: string): CourseNode {
  const spec = domain.nodes[nodeKey]
  const layer = domain.tree.layers.find((item) => item.nodes.some((node) => node.key === nodeKey))
  const title = layer?.nodes.find((node) => node.key === nodeKey)?.title ?? nodeKey
  return {
    key: nodeKey,
    title,
    layer: layer?.key ?? 'entry',
    layerLabel: layer?.label ?? '',
    requires: layer?.nodes.find((node) => node.key === nodeKey)?.requires ?? spec?.requires ?? [],
    spec: spec ?? {
      node: title,
      key: nodeKey,
      layer: layer?.key ?? 'entry',
      requires: [],
      coreConcepts: [],
      commonMistakes: [],
      boundaries: [],
      exerciseIdeas: [],
      gradingHints: [],
      teachingBeats: [],
    },
  }
}

function boundary(domain: DomainRow, node: CourseNode, profile: string): string {
  const spec = node.spec
  return [
    `课程：${domain.name} / ${node.title}`,
    `核心概念：${spec.coreConcepts.join('；') || '无'}`,
    `常见误区：${spec.commonMistakes.join('；') || '无'}`,
    `不要讲：${spec.boundaries.join('；') || '无'}`,
    `评分要点：${spec.gradingHints.join('；') || '无'}`,
    profile ? `学员画像：${profile}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

function exerciseMeta(exercise: ExerciseContext | null) {
  if (!exercise) return null
  return {
    answerFormat: exercise.answerFormat,
    questionType: exercise.questionType,
    choices: exercise.choices,
    choiceMode: exercise.choiceMode || undefined,
  }
}

function choicePassed(exercise: ExerciseContext, answer: string): boolean | null {
  if (exercise.answerFormat !== 'choice') return null
  const letters = [...answer.toUpperCase().matchAll(/[A-E]/g)].map((item) => item[0])
  if (!letters.length) return null
  if (exercise.choiceMode === 'multiple') {
    const got = [...new Set(letters)].sort().join('')
    const want = [...exercise.correctChoices].sort().join('')
    return got === want
  }
  return letters.length === 1 && letters[0] === exercise.correctChoice
}

const busySessions = new Set<string>()

export class Coach {
  constructor(
    private readonly academy: Academy,
    private readonly assetsDir: string,
    private readonly complete: Complete,
  ) {}

  async begin(session: SessionRow, stream?: Stream): Promise<string> {
    const domain = this.academy.getDomain(session.userId, session.domainId)
    if (!domain) throw new Error('课程不存在')
    const node = nodeOf(domain, session.nodeKey)
    const user = this.academy.getUser(session.userId)
    stream?.({ type: 'stage', stage: 'explain' })
    const text = await this.complete(
      `${boundary(domain, node, user?.profileSummary ?? '')}\n\n${prompt(this.assetsDir, 'phase_explain.md')}\n先讲解这个节点，最后邀请学员提问或回复「开始练习」。不要出题，不要宣布点亮。`,
      [],
      (delta) => stream?.({ type: 'delta', text: delta }),
    )
    this.academy.addMessage(session.id, 'assistant', text)
    this.academy.upsertProgress(
      session.userId,
      session.domainId,
      session.nodeKey,
      node.layer,
      'in_progress',
    )
    return text
  }

  async handle(session: SessionRow, userMsg: string, stream?: Stream): Promise<CoachResult> {
    if (busySessions.has(session.id)) throw new Error('正在回复上一条消息，请稍候…')
    busySessions.add(session.id)
    try {
      return await this.dispatch(session, userMsg.trim(), stream)
    } finally {
      busySessions.delete(session.id)
    }
  }

  private async dispatch(
    session: SessionRow,
    userMsg: string,
    stream?: Stream,
  ): Promise<CoachResult> {
    this.academy.addMessage(session.id, 'user', userMsg)
    if (session.phase === 'completed') {
      if (matchTrigger('start_next', userMsg)) return this.startNext(session)
      return this.reply(session, userMsg, '本节点已完成。只回答这个问题，不要出新题。', stream)
    }
    if (matchTrigger('skip_mastery', userMsg)) return this.skipMastery(session, stream)
    if (matchTrigger('start_next', userMsg)) {
      return this.finish(session, '这一节还没点亮。完成练习后才能进入下一节。', session.phase)
    }
    if (session.phase === 'explain') {
      if (matchTrigger('exercise', userMsg)) return this.startExercise(session, false, stream)
      if (matchTrigger('real_world', userMsg)) {
        return this.reply(session, userMsg, '结合真实工作场景讲一个例子，不要出题。', stream)
      }
      return this.reply(session, userMsg, '回答学员刚才的问题，不要出题。', stream)
    }
    if (session.phase === 'exercise') {
      if (matchTrigger('back_to_explain', userMsg)) return this.backToExplain(session, stream)
      if (matchTrigger('new_exercise', userMsg)) return this.startExercise(session, true, stream)
      if (matchTrigger('real_world', userMsg)) {
        return this.reply(session, userMsg, '结合真实工作场景讲一个例子，当前题目保留。', stream)
      }
      return this.grade(session, userMsg, stream)
    }
    if (matchTrigger('back_to_explain', userMsg)) return this.backToExplain(session, stream)
    if (matchTrigger('exercise', userMsg) || matchTrigger('new_exercise', userMsg)) {
      return this.startExercise(session, matchTrigger('new_exercise', userMsg), stream)
    }
    const ctx = readContext(session)
    if (ctx.lastExercise && !matchTrigger('real_world', userMsg)) {
      ctx.exercise = ctx.lastExercise
      session.contextJson = JSON.stringify(ctx)
      session.phase = 'exercise'
      this.academy.saveSession(session)
      return this.grade(session, userMsg, stream)
    }
    return this.reply(session, userMsg, prompt(this.assetsDir, 'phase_review.md'), stream)
  }

  private async reply(
    session: SessionRow,
    userMsg: string,
    instruction: string,
    stream?: Stream,
  ): Promise<CoachResult> {
    const domain = this.academy.getDomain(session.userId, session.domainId)!
    const node = nodeOf(domain, session.nodeKey)
    const user = this.academy.getUser(session.userId)
    stream?.({ type: 'stage', stage: session.phase })
    const history = this.academy.messages(session.id).map((item) => ({
      role: item.role === 'user' ? ('user' as const) : ('assistant' as const),
      text: item.content,
    }))
    const text = await this.complete(
      `${boundary(domain, node, user?.profileSummary ?? '')}\n\n${instruction}`,
      history.slice(0, -1).concat([{ role: 'user', text: userMsg }]),
      (delta) => stream?.({ type: 'delta', text: delta }),
    )
    return this.finish(session, text, session.phase)
  }

  private async startExercise(
    session: SessionRow,
    swap: boolean,
    stream?: Stream,
  ): Promise<CoachResult> {
    const domain = this.academy.getDomain(session.userId, session.domainId)!
    const node = nodeOf(domain, session.nodeKey)
    const ctx = readContext(session)
    stream?.({ type: 'stage', stage: 'exercise' })
    let last = '出题失败'
    for (let attempt = 1; attempt <= 3; attempt++) {
      const raw = await this.complete(
        `${boundary(domain, node, '')}\n${prompt(this.assetsDir, 'phase_exercise.md')}\n只输出一道题的 JSON。字段：question, question_type, answer_format, choices, choice_mode, correct_choice, correct_choices, reinforced_concepts。不要把答案写进题干。${swap ? '换一道相似题。' : ''}${ctx.recentMistakes.length ? `优先考查：${ctx.recentMistakes.join('；')}` : ''}\n上次失败原因：${last}`,
        [],
      )
      try {
        const exercise = {
          ...validateExercise(extractJson(raw) as ExerciseInput),
          wrongAttempts: 0,
        }
        ctx.exercise = exercise
        ctx.lastExercise = exercise
        session.phase = 'exercise'
        session.contextJson = JSON.stringify(ctx)
        this.academy.saveSession(session)
        const choices = exercise.choices.length
          ? `\n${exercise.choices.map((item, index) => `${String.fromCharCode(65 + index)}. ${item}`).join('\n')}`
          : ''
        return this.finish(
          session,
          `${exercise.question}${choices}\n\n做完后直接把答案发给我。`,
          'exercise',
          exercise,
        )
      } catch (error) {
        last = error instanceof Error ? error.message : '出题校验失败'
      }
    }
    session.phase = 'explain'
    this.academy.saveSession(session)
    return this.finish(session, `这道题没有通过校验，先回到讲解。${last}`, 'explain')
  }

  private async grade(session: SessionRow, answer: string, stream?: Stream): Promise<CoachResult> {
    const domain = this.academy.getDomain(session.userId, session.domainId)!
    const node = nodeOf(domain, session.nodeKey)
    const ctx = readContext(session)
    const exercise = ctx.exercise
    if (!exercise) throw new Error('当前没有题目')
    if (exercise.answerFormat === 'json') {
      try {
        JSON.parse(answer)
      } catch {
        return this.finish(session, '请使用合法 JSON 作答。', 'exercise', exercise)
      }
    }
    if (!answer.trim()) return this.finish(session, '请先写下你的答案。', 'exercise', exercise)
    stream?.({ type: 'stage', stage: 'grade' })
    const local = choicePassed(exercise, answer)
    const raw = await this.complete(
      `${boundary(domain, node, '')}\n${prompt(this.assetsDir, 'phase_grade.md')}\n题目：${exercise.question}\n学员答案：${answer}\n只输出 JSON：passed, feedback, mistake_concepts。${local === null ? '' : `选择题已由程序判定，passed 必须是 ${local}。`}`,
      [],
    )
    const grade = extractJson(raw) as {
      passed?: boolean
      feedback?: string
      mistake_concepts?: string[]
    }
    const passed = local ?? grade.passed === true
    const feedback = String(grade.feedback ?? '').trim() || (passed ? '这题过了。' : '这题还没过。')
    if (!passed) {
      exercise.wrongAttempts += 1
      ctx.exercise = exercise
      ctx.lastExercise = exercise
      ctx.recentMistakes = (grade.mistake_concepts ?? []).map((item) => item.trim()).filter(Boolean)
      for (const concept of ctx.recentMistakes) {
        this.academy.addMistake(session.userId, session.domainId, session.nodeKey, concept)
        this.academy.upsertGap({
          userId: session.userId,
          domainId: session.domainId,
          nodeKey: session.nodeKey,
          concept,
          source: 'mistake',
          reason: '练习答错',
          matchedDomainId: session.domainId,
          matchedNodeKey: session.nodeKey,
        })
      }
      session.contextJson = JSON.stringify(ctx)
      if (exercise.wrongAttempts >= 2) {
        this.academy.saveSession(session)
        const next = await this.startExercise(session, true, stream)
        return this.attachFeedback(session, next, feedback, '\n\n---\n\n')
      }
      session.phase = 'exercise'
      this.academy.saveSession(session)
      return this.finish(session, `${feedback}\n\n可以再答一次这道题。`, 'exercise', exercise)
    }
    ctx.testedConcepts = mergeTestedConcepts(
      ctx.testedConcepts,
      node.spec.coreConcepts,
      exercise.reinforcedConcepts,
    )
    ctx.applyPassed = ctx.applyPassed || exercise.exerciseLevel === 'apply'
    ctx.exercise = null
    const decision = evaluateDeferComplete({
      core: node.spec.coreConcepts,
      tested: ctx.testedConcepts,
      layer: node.layer,
      applyPassed: ctx.applyPassed,
    })
    session.contextJson = JSON.stringify(ctx)
    if (decision.defer) {
      this.academy.saveSession(session)
      const next = await this.startExercise(session, false, stream)
      return this.attachFeedback(session, next, feedback)
    }
    return this.confirmMastery(session, feedback, stream)
  }

  private async skipMastery(session: SessionRow, stream?: Stream): Promise<CoachResult> {
    const domain = this.academy.getDomain(session.userId, session.domainId)
    if (!domain) throw new Error('课程不存在')
    const node = nodeOf(domain, session.nodeKey)
    const ctx = readContext(session)
    const decision = evaluateDeferComplete({
      core: node.spec.coreConcepts,
      tested: ctx.testedConcepts,
      layer: node.layer,
      applyPassed: ctx.applyPassed,
    })
    if (decision.defer) {
      return this.finish(
        session,
        '核心概念或应用练习还没达标，先继续练习。说「开始练习」继续。',
        session.phase,
        ctx.exercise,
      )
    }
    return this.confirmMastery(session, '可以进入下一节。', stream, false)
  }

  private async confirmMastery(
    session: SessionRow,
    priorFeedback: string,
    stream?: Stream,
    chainOnFail = true,
  ): Promise<CoachResult> {
    stream?.({ type: 'stage', stage: 'mastery' })
    try {
      const raw = await this.complete(
        `${prompt(this.assetsDir, 'phase_mastery.md')}\n根据刚才的对话判断学员是否已经掌握。只输出 JSON：passed, feedback。`,
        this.academy.messages(session.id).map((item) => ({
          role: item.role === 'user' ? ('user' as const) : ('assistant' as const),
          text: item.content,
        })),
      )
      const grade = extractJson(raw) as { passed?: boolean; feedback?: string }
      if (grade.passed === true) {
        return this.completeNode(session, String(grade.feedback ?? priorFeedback))
      }
      const feedback = String(grade.feedback ?? '还需要再练一练。')
      const domain = this.academy.getDomain(session.userId, session.domainId)
      const node = domain ? nodeOf(domain, session.nodeKey) : undefined
      const uncovered = (node?.spec.coreConcepts ?? []).filter(
        (concept) => !readContext(session).testedConcepts.includes(concept),
      )
      for (const concept of uncovered) {
        this.academy.upsertGap({
          userId: session.userId,
          domainId: session.domainId,
          nodeKey: session.nodeKey,
          concept,
          source: 'coach_gap',
          reason: '掌握度检测识别的缺口',
          matchedDomainId: session.domainId,
          matchedNodeKey: session.nodeKey,
        })
      }
      if (!chainOnFail) return this.finish(session, feedback, session.phase)
      const next = await this.startExercise(session, false, stream)
      return this.attachFeedback(session, next, feedback)
    } catch {
      return this.finish(
        session,
        `${priorFeedback}\n\n掌握度检测没有完成，先继续练习。`,
        session.phase === 'completed' ? 'review' : session.phase,
      )
    }
  }

  private completeNode(session: SessionRow, feedback: string): CoachResult {
    const domain = this.academy.getDomain(session.userId, session.domainId)!
    const node = nodeOf(domain, session.nodeKey)
    this.academy.upsertProgress(
      session.userId,
      session.domainId,
      session.nodeKey,
      node.layer,
      'completed',
      1,
    )
    session.phase = 'completed'
    session.status = 'completed'
    this.academy.saveSession(session)
    this.academy.resolveGapsByNode(session.userId, session.domainId, session.nodeKey)
    const done = new Set(
      this.academy
        .progress(session.userId, session.domainId)
        .filter((item) => item.status === 'completed')
        .map((item) => item.nodeKey),
    )
    const nodes = domain.tree.layers.flatMap((layer) => layer.nodes)
    const index = nodes.findIndex((item) => item.key === session.nodeKey)
    const next = nodes.slice(index + 1).find((item) => !done.has(item.key))
    const text = `${feedback}\n\n这一节已点亮。${next ? `下一节：「${next.title}」。` : '本课程节点已全部完成。'}`
    this.academy.addMessage(session.id, 'assistant', text)
    void this.distillNote(session)
    void this.refreshProfile(session)
    return {
      role: 'assistant',
      content: text,
      phase: 'completed',
      nodeCompleted: true,
      progressUpdated: true,
      nextNodeKey: next?.key,
      nextNodeTitle: next?.title,
    }
  }

  private async refreshProfile(session: SessionRow): Promise<void> {
    try {
      const user = this.academy.getUser(session.userId)
      if (!user) return
      const text = await this.complete(
        `${prompt(this.assetsDir, 'phase_profile_refresh.md')}\n根据刚完成的学习更新画像。只输出更新后的画像正文。`,
        [
          {
            role: 'user',
            text: `${user.profileSummary}\n节点：${session.nodeKey}`,
          },
        ],
      )
      this.academy.saveProfile(session.userId, { profileSummary: text })
    } catch {
      // 画像刷新失败不影响点亮
    }
  }

  private async distillNote(session: SessionRow): Promise<void> {
    try {
      const text = await this.complete(
        `${prompt(this.assetsDir, 'phase_note_distill.md')}\n把下面的学习对话整理成 Markdown 笔记。`,
        this.academy.messages(session.id).map((item) => ({
          role: item.role === 'user' ? ('user' as const) : ('assistant' as const),
          text: item.content,
        })),
      )
      this.academy.saveNote(session.userId, session.domainId, session.nodeKey, text)
    } catch {
      // 笔记失败不影响点亮
    }
  }

  private startNext(session: SessionRow): CoachResult {
    const domain = this.academy.getDomain(session.userId, session.domainId)!
    const done = new Set(
      this.academy
        .progress(session.userId, session.domainId)
        .filter((item) => item.status === 'completed')
        .map((item) => item.nodeKey),
    )
    const nodes = domain.tree.layers.flatMap((layer) => layer.nodes)
    const index = nodes.findIndex((item) => item.key === session.nodeKey)
    const next = nodes.slice(index + 1).find((item) => !done.has(item.key))
    if (!next) return this.finish(session, '本课程节点已全部完成。', 'completed')
    return {
      role: 'assistant',
      content: `下一节：「${next.title}」。`,
      phase: 'completed',
      nextNodeKey: next.key,
      nextNodeTitle: next.title,
    }
  }

  private async backToExplain(session: SessionRow, stream?: Stream): Promise<CoachResult> {
    const ctx = readContext(session)
    ctx.exercise = null
    session.phase = 'explain'
    session.contextJson = JSON.stringify(ctx)
    this.academy.saveSession(session)
    return this.reply(session, '回到讲解', '学员没听懂。针对刚才的卡点再讲一次，不要出题。', stream)
  }

  private attachFeedback(
    session: SessionRow,
    next: CoachResult,
    feedback: string,
    separator = '\n\n',
  ): CoachResult {
    next.content = `${feedback}${separator}${next.content}`
    this.academy.replaceLastAssistant(session.id, next.content)
    return next
  }

  private finish(
    session: SessionRow,
    content: string,
    phase: string,
    exercise?: ExerciseContext | null,
  ): CoachResult {
    session.phase = phase
    this.academy.saveSession(session)
    this.academy.addMessage(session.id, 'assistant', content)
    const result: CoachResult = {
      role: 'assistant',
      content,
      phase,
      exercise: exerciseMeta(exercise ?? readContext(session).exercise),
    }
    return result
  }
}
