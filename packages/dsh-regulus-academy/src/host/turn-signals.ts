import type { Academy } from './academy.ts'
import {
  extractConceptsFromModel,
  looksLikeLearningSignal,
  recordChatSignal,
} from './chat-signals.ts'
import type { IdentityStore } from './identity.ts'
import type { Complete } from './llm.ts'

interface LiveSession {
  id?: string
  header?: { origin?: string }
  deriveMessages?: () => { role?: string; content?: { type?: string; text?: string }[] }[]
}

export interface LiveAgent {
  session?: LiveSession
}

function messageText(message: { content?: { type?: string; text?: string }[] }): string {
  return (message.content ?? [])
    .filter((block) => block.type === 'text' && block.text)
    .map((block) => block.text)
    .join('\n')
    .trim()
}

export async function captureTurnSignals(opts: {
  academy: Academy
  identity: IdentityStore
  complete: () => Complete
  agent: LiveAgent
}): Promise<void> {
  const started = opts.identity.snapshot()
  if (!started.listening) return
  const session = opts.agent.session
  if (!session || session.header?.origin === 'subagent') return
  const messages = session.deriveMessages?.() ?? []
  const lastUser = [...messages].reverse().find((item) => item.role === 'user')
  const text = lastUser ? messageText(lastUser) : ''
  if (!text || !looksLikeLearningSignal(text)) return
  const raw = await opts.complete()(
    '从学员刚才的话里抽出最多 3 个值得补的概念。只输出 JSON：{"concepts":["..."]}。不要复述原话。',
    [{ role: 'user', text }],
  )
  const current = opts.identity.snapshot()
  if (!current.listening || current.learnerId !== started.learnerId) return
  for (const concept of extractConceptsFromModel(raw)) {
    recordChatSignal(opts.academy, {
      userId: started.learnerId,
      concept,
      sessionId: String(session.id ?? ''),
    })
  }
}
