import type { FromSchema } from 'json-schema-to-ts'

export const exerciseSchema = {
  type: 'object',
  required: ['question', 'question_type', 'answer_format', 'reinforced_concepts'],
  properties: {
    question: { type: 'string' },
    question_type: { type: 'string', enum: ['code_fill', 'bug_find', 'short_answer'] },
    answer_format: { type: 'string', enum: ['text', 'json', 'choice'] },
    choices: { type: 'array', items: { type: 'string' } },
    choice_mode: { type: 'string', enum: ['single', 'multiple'] },
    correct_choice: { type: 'string' },
    correct_choices: { type: 'array', items: { type: 'string' } },
    reinforced_concepts: { type: 'array', items: { type: 'string' } },
  },
} as const

export const gradeSchema = {
  type: 'object',
  required: ['passed', 'feedback', 'mistake_concepts'],
  properties: {
    passed: { type: 'boolean' },
    feedback: { type: 'string' },
    mistake_concepts: { type: 'array', items: { type: 'string' } },
  },
} as const

export type ExerciseJson = FromSchema<typeof exerciseSchema>
export type GradeJson = FromSchema<typeof gradeSchema>
