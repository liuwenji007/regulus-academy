function decodePdfLiteral(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
}

export function extractPdfText(bytes: Uint8Array): string {
  const latin = Buffer.from(bytes).toString('latin1')
  if (!latin.startsWith('%PDF')) throw new Error('无法解析 PDF（扫描版可能无法提取文字）')
  const chunks: string[] = []
  const literal = /\((?:\\.|[^\\)])*\)\s*Tj/g
  for (const match of latin.matchAll(literal)) {
    const inner = match[0].slice(1, match[0].lastIndexOf(')'))
    const text = decodePdfLiteral(inner).trim()
    if (text) chunks.push(text)
  }
  const arrays = /\[(.*?)\]\s*TJ/gs
  for (const match of latin.matchAll(arrays)) {
    const parts = [...match[1].matchAll(/\((?:\\.|[^\\)])*\)/g)].map((item) =>
      decodePdfLiteral(item[0].slice(1, -1)),
    )
    const text = parts.join('').trim()
    if (text) chunks.push(text)
  }
  const utf16 = [...latin.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)]
  for (const match of utf16) {
    const hex = match[1]
    if (hex.length % 4 !== 0) continue
    let text = ''
    for (let i = 0; i < hex.length; i += 4) {
      text += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4), 16))
    }
    if (text.trim()) chunks.push(text.trim())
  }
  const text = chunks.join('\n').replaceAll('\0', '').trim()
  if (!text) throw new Error('无法解析 PDF（扫描版可能无法提取文字）')
  return text
}
