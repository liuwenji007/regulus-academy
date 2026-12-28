import { randomUUID } from 'node:crypto'

export interface ModelSelection {
  provider: string
  model: string
}

export interface LlmStreamChunk {
  type: string
  text?: string
  block?: { type: string; text?: string }
  reason?: { kind?: string; failure?: { message?: string; code?: string } }
}

export interface LlmRuntime {
  stream: (options: {
    provider: string
    model: string
    system?: string
    messages: unknown[]
    temperature?: number
  }) => AsyncIterable<LlmStreamChunk>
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

function finishError(chunk: LlmStreamChunk): Error | undefined {
  if (chunk.type !== 'finish') return
  const kind = chunk.reason?.kind
  if (kind !== 'error' && kind !== 'aborted') return
  const message = chunk.reason?.failure?.message?.trim()
  return new Error(message || (kind === 'aborted' ? '模型调用已取消' : '模型调用失败'))
}

export function completer(llm: LlmRuntime, model: ModelSelection): Complete {
  return async (system, history, onDelta) => {
    let text = ''
    const turns =
      history.length > 0 ? history : [{ role: 'user' as const, text: '请按上述说明完成。' }]
    const stream = llm.stream({
      provider: model.provider,
      model: model.model,
      system,
      temperature: 0.4,
      messages: turns.map((item) => message(item.role, item.text, model)),
    })
    for await (const chunk of stream) {
      const failed = finishError(chunk)
      if (failed) throw failed
      if (chunk.type === 'text-delta' && chunk.text) {
        text += chunk.text
        onDelta?.(chunk.text)
      } else if (
        !text &&
        chunk.type === 'block-end' &&
        chunk.block?.type === 'text' &&
        chunk.block.text
      ) {
        text += chunk.block.text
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
