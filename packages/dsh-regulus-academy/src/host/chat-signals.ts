import type { Academy } from './academy.ts'
import { nowIso } from './db.ts'

const SIGNAL_RE =
  /[?？]|不会|不懂|搞不懂|不明白|什么是|怎么|如何|为什么|区别|报错|失败|卡住|看不懂|啥意思/

export function looksLikeLearningSignal(text: string): boolean {
  return SIGNAL_RE.test(text.trim())
}

export function recordChatSignal(
  academy: Academy,
  input: { userId: string; concept: string; sessionId: string; sourceText?: string },
): boolean {
  if (input.sourceText !== undefined && !looksLikeLearningSignal(input.sourceText)) return false
  const concept = input.concept.trim()
  if (!concept) return false
  const now = nowIso()
  const existing = academy.db.get<{ id: number; hit_count: number }>(
    'SELECT id, hit_count FROM chat_signals WHERE user_id = ? AND concept = ?',
    [input.userId, concept],
  )
  if (existing) {
    academy.db.run(
      'UPDATE chat_signals SET hit_count = ?, last_hit_at = ?, session_id = ?, status = ? WHERE id = ?',
      [existing.hit_count + 1, now, input.sessionId, 'open', existing.id],
    )
    return true
  }
  academy.db.run(
    `INSERT INTO chat_signals (user_id, concept, hit_count, last_hit_at, session_id, status, created_at)
     VALUES (?, ?, 1, ?, ?, 'open', ?)`,
    [input.userId, concept, now, input.sessionId, now],
  )
  return true
}

export function listOpenChatSignals(academy: Academy, userId: string, limit = 5) {
  return academy.db.all<{
    concept: string
    hit_count: number
    last_hit_at: string
    session_id: string
  }>(
    `SELECT concept, hit_count, last_hit_at, session_id FROM chat_signals
     WHERE user_id = ? AND status = 'open'
     ORDER BY hit_count DESC, last_hit_at DESC LIMIT ?`,
    [userId, limit],
  )
}

export function extractConceptsFromModel(raw: string): string[] {
  const match = raw.match(/\{[\s\S]*\}/)
  if (!match) return []
  try {
    const parsed = JSON.parse(match[0]) as { concepts?: unknown }
    if (!Array.isArray(parsed.concepts)) return []
    return parsed.concepts
      .map((item) => String(item).trim())
      .filter((item) => item.length > 0 && item.length <= 40)
      .slice(0, 3)
  } catch {
    return []
  }
}
