import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'

interface TriggerRule {
  exact?: string[]
  contains?: string[]
  exclude_contains?: string[]
}

type TriggerName =
  'exercise' | 'back_to_explain' | 'new_exercise' | 'real_world' | 'skip_mastery' | 'start_next'

let rules: Record<TriggerName, TriggerRule> | null = null

export function loadTriggers(assetsDir: string): void {
  rules = parse(readFileSync(join(assetsDir, 'triggers.yaml'), 'utf8')) as Record<
    TriggerName,
    TriggerRule
  >
}

export function matchTrigger(name: TriggerName, message: string): boolean {
  const rule = rules?.[name]
  if (!rule) return false
  const text = message.trim()
  if (!text) return false
  if ((rule.exclude_contains ?? []).some((item) => text.includes(item))) return false
  if ((rule.exact ?? []).some((item) => text === item)) return true
  return (rule.contains ?? []).some((item) => text.includes(item))
}
