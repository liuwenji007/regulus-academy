import { randomUUID } from 'node:crypto'

export interface ModelSelection {
  provider: string
  model: string
}

export interface LlmRuntime {
  stream: (options: {
    provider: string
    model: string
    system?: string
    messages: unknown[]
    temperature?: number
  }) => AsyncIterable<{ type: string; text?: string }>
}

export type Complete = (
  system: string,
  messages: { role: 'user' | 'assistant'; text: string }[],
  onDelta?: (text: string) => void,
) => Promise<string>

function message(role: 'user' | 'assistant', text: string, model: ModelSelection) {
  return {
    id: randomUUID(),
    role,
    content: [{ type: 'text', text }],
    source:
      role === 'user'
        ? { kind: 'user' }
        : { kind: 'model', provider: model.provider, model: model.model },
  }
}

export function completer(llm: LlmRuntime, model: ModelSelection): Complete {
  return async (system, history, onDelta) => {
    let text = ''
    const stream = llm.stream({
      provider: model.provider,
      model: model.model,
      system,
      temperature: 0.4,
      messages: history.map((item) => message(item.role, item.text, model)),
    })
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta' && chunk.text) {
        text += chunk.text
        onDelta?.(chunk.text)
      }
    }
    const trimmed = text.trim()
    if (!trimmed) throw new Error('模型没有返回内容')
    return trimmed
  }
}

export function extractJson(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('模型没有返回 JSON')
  return JSON.parse(text.slice(start, end + 1))
}
