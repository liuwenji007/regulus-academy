function decodePdfLiteral(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
}

function extractLiteralPdfText(bytes: Uint8Array): string {
  const latin = Buffer.from(bytes).toString('latin1')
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
  return chunks.join('\n').replaceAll('\0', '').trim()
}

async function extractPdfJsText(bytes: Uint8Array): Promise<string> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const loading = getDocument({
    data: Uint8Array.from(bytes),
    useSystemFonts: true,
  })
  try {
    const pdf = await loading.promise
    const pages: string[] = []
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index)
      const content = await page.getTextContent()
      const line = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join('')
        .trim()
      if (line) pages.push(line)
    }
    return pages.join('\n').replaceAll('\0', '').trim()
  } finally {
    await loading.destroy()
  }
}

export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const latin = Buffer.from(bytes.subarray(0, 4)).toString('latin1')
  if (!latin.startsWith('%PDF')) throw new Error('无法解析 PDF（扫描版可能无法提取文字）')
  try {
    const text = await extractPdfJsText(bytes)
    if (text) return text
  } catch {
    // 结构不完整的 PDF 再走字面量抽取
  }
  const fallback = extractLiteralPdfText(bytes)
  if (!fallback) throw new Error('无法解析 PDF（扫描版可能无法提取文字）')
  return fallback
}
