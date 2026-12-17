export interface ExerciseInput {
  question: string
  question_type?: string
  answer_format?: string
  choices?: string[]
  choice_mode?: string
  correct_choice?: string
  correct_choices?: string[]
  reinforced_concepts?: string[]
}

export interface ExerciseContext {
  question: string
  questionType: string
  answerFormat: 'text' | 'json' | 'choice'
  choices: string[]
  choiceMode: '' | 'single' | 'multiple'
  correctChoice: string
  correctChoices: string[]
  reinforcedConcepts: string[]
  exerciseLevel: 'recognition' | 'recall' | 'apply'
}

const backtickExample =
  /[，,]?\s*如[：:]?\s*`[^`]*`(?:\s*的写法)?[。]?|[，,]?\s*例如[：:]?\s*`[^`]*`(?:\s*的写法)?[。]?/g
const pascalExample =
  /[，,]?\s*如[：:]?\s*(?:[A-Z][A-Za-z0-9]*(?:\s*\|\s*'[^']+')?(?:\s+|$)){2,}[A-Za-z0-9|'|\s]+/g
const explicitAnswer = /^\s*答案[是为：:]\s*.+$/gm

export function sanitizeExerciseQuestion(question: string): string {
  let text = question.trim()
  if (!text) return text
  text = text.replace(backtickExample, '').replace(pascalExample, '').replace(explicitAnswer, '')
  text = text
    .replaceAll('（，', '（')
    .replaceAll('(,', '(')
    .replaceAll('，）', '）')
    .replaceAll(',)', ')')
    .replaceAll('（）', '')
    .replaceAll('()', '')
  return text.trim()
}

export function normalizeAnswerFormat(
  format: string | undefined,
  questionType: string | undefined,
): 'text' | 'json' | 'choice' {
  if (format === 'text' || format === 'json' || format === 'choice') return format
  if (
    questionType === 'code_fill' ||
    questionType === 'bug_find' ||
    questionType === 'short_answer'
  ) {
    return 'text'
  }
  return 'text'
}

function suggestsJsonConfig(question: string): boolean {
  const lower = question.toLowerCase()
  return [
    'json',
    'yaml',
    'yml',
    'docker-compose',
    'compose.yaml',
    'package.json',
    'tsconfig',
    '配置文件',
    '配置片段',
    '字段补全',
  ].some((key) => lower.includes(key))
}

export function coerceAnswerFormat(
  format: string | undefined,
  questionType: string | undefined,
  question: string,
): 'text' | 'json' | 'choice' {
  const normalized = normalizeAnswerFormat(format, questionType)
  if (normalized !== 'json') return normalized
  if (suggestsJsonConfig(question)) return 'json'
  const type = (questionType ?? '').trim()
  if (type === 'code_fill' || type === 'bug_find' || type === '') return 'text'
  return normalized
}

export function inferExerciseLevel(
  format: 'text' | 'json' | 'choice',
  questionType: string,
): ExerciseContext['exerciseLevel'] {
  if (format === 'json') return 'apply'
  if (format === 'choice') return 'recognition'
  if (questionType === 'code_fill' || questionType === 'bug_find') return 'apply'
  return 'recall'
}

function nonEmpty(choices: string[] | undefined): string[] {
  return (choices ?? []).map((item) => item.trim()).filter((item) => item !== '')
}

export function validateExercise(input: ExerciseInput): ExerciseContext {
  const question = sanitizeExerciseQuestion(input.question ?? '')
  if (!question) throw new Error('出题结果缺少题干')
  const questionType = (input.question_type ?? 'short_answer').trim() || 'short_answer'
  const format = coerceAnswerFormat(input.answer_format, questionType, question)
  const choices = nonEmpty(input.choices)
  if (format === 'choice' && (choices.length < 2 || choices.length > 5)) {
    throw new Error('选择题必须给出 2 到 5 个非空选项')
  }
  const choiceMode: ExerciseContext['choiceMode'] =
    format === 'choice' ? (input.choice_mode === 'multiple' ? 'multiple' : 'single') : ''
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const allowed = new Set(choices.map((_, index) => letters[index]))
  let correctChoice = ''
  let correctChoices: string[] = []
  if (format === 'choice' && choiceMode === 'single') {
    correctChoice = (input.correct_choice ?? '').trim().toUpperCase()
    if (!allowed.has(correctChoice)) throw new Error('correct_choice 必须是与选项顺序对应的字母')
  }
  if (format === 'choice' && choiceMode === 'multiple') {
    correctChoices = (input.correct_choices ?? []).map((item) => item.trim().toUpperCase())
    if (correctChoices.length < 1 || correctChoices.some((item) => !allowed.has(item))) {
      throw new Error('correct_choices 必须是选项字母列表')
    }
  }
  if (
    (questionType === 'code_fill' || questionType === 'bug_find') &&
    !question.includes('```') &&
    !/(?:^|\n) {4}\S/.test(question)
  ) {
    throw new Error('code_fill / bug_find 题干必须包含待修改的代码模板')
  }
  return {
    question,
    questionType,
    answerFormat: format,
    choices: format === 'choice' ? choices : [],
    choiceMode,
    correctChoice,
    correctChoices,
    reinforcedConcepts: nonEmpty(input.reinforced_concepts),
    exerciseLevel: inferExerciseLevel(format, questionType),
  }
}

export function conceptMatches(left: string, right: string): boolean {
  const a = left.trim()
  const b = right.trim()
  if (!a || !b) return false
  return a === b || a.includes(b) || b.includes(a)
}

export function normalizeToCore(reinforced: string, core: readonly string[]): string {
  const text = reinforced.trim()
  if (!text) return ''
  return core.find((item) => conceptMatches(item, text))?.trim() ?? text
}

export function mergeTestedConcepts(
  tested: readonly string[],
  core: readonly string[],
  reinforced: readonly string[],
): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of [...tested, ...reinforced.map((item) => normalizeToCore(item, core))]) {
    const text = raw.trim()
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push(text)
  }
  return out
}

export function uncoveredConcepts(core: readonly string[], tested: readonly string[]): string[] {
  return core
    .map((item) => item.trim())
    .filter((item) => item !== '' && !tested.some((testedItem) => conceptMatches(item, testedItem)))
}

export type DeferReason = 'none' | 'coverage' | 'apply'

export function evaluateDeferComplete(input: {
  core: readonly string[]
  tested: readonly string[]
  layer: string
  applyPassed: boolean
  strictCoverage?: boolean
  requireApply?: boolean
}): { defer: boolean; reason: DeferReason; uncovered: string[] } {
  const uncovered = uncoveredConcepts(input.core, input.tested)
  const strict = input.strictCoverage !== false
  const requireApply = input.requireApply !== false
  if (strict && input.core.length >= 3 && uncovered.length >= 2) {
    return { defer: true, reason: 'coverage', uncovered }
  }
  if (requireApply && requiresApply(input.layer) && !input.applyPassed) {
    return { defer: true, reason: 'apply', uncovered }
  }
  return { defer: false, reason: 'none', uncovered }
}

function requiresApply(layer: string): boolean {
  const key = layer.trim().toLowerCase()
  return key !== 'entry' && key !== '入门'
}

export function conceptsForNode(mistakes: readonly string[], core: readonly string[]): string[] {
  const matched = mistakes.filter((item) => core.some((concept) => conceptMatches(concept, item)))
  return [...new Set(matched.map((item) => item.trim()).filter(Boolean))]
}
