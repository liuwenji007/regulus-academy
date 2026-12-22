// Overlays mount inside .ra-product too. Never reset matching elements in the host.
function scopeSelector(selector: string): string {
  const trimmed = selector.trim()
  if (!trimmed) return trimmed
  if (trimmed === ':root' || trimmed === 'html' || trimmed === 'body') return '.ra-product'
  if (trimmed.startsWith('body.')) return `.ra-product${trimmed.slice(4)}`
  if (trimmed === '*') return '.ra-product, .ra-product *'
  return `.ra-product ${trimmed}`
}

function scopeSelectors(selectors: string): string {
  return selectors
    .split(',')
    .map((item) => scopeSelector(item))
    .join(', ')
}

function skipComment(css: string, i: number): number {
  const end = css.indexOf('*/', i + 2)
  return end < 0 ? css.length : end + 2
}

function skipBlock(css: string, i: number): number {
  let depth = 0
  while (i < css.length) {
    if (css.startsWith('/*', i)) {
      i = skipComment(css, i)
      continue
    }
    if (css[i] === '{') depth += 1
    if (css[i] === '}') {
      depth -= 1
      i += 1
      if (depth === 0) return i
      continue
    }
    i += 1
  }
  return i
}

// Keyframes share the document namespace, including common names like spin.
export function scopeProductCss(css: string): string {
  const names = new Set(Array.from(css.matchAll(/@keyframes\s+([\w-]+)/g), (m) => m[1]))
  const renamed = css.replace(
    /(@keyframes\s+|animation(?:-name)?:\s*)([\w-]+)/g,
    (match, prefix, name) => (names.has(name) ? `${prefix}ra-${name}` : match),
  )
  return scopeRules(renamed)
}

function scopeRules(css: string): string {
  let out = ''
  let i = 0
  while (i < css.length) {
    // Whitespace before an at-rule must not turn it into a selector.
    if (/\s/.test(css[i])) {
      out += css[i++]
      continue
    }
    if (css.startsWith('/*', i)) {
      const end = skipComment(css, i)
      out += css.slice(i, end)
      i = end
      continue
    }
    if (css[i] === '@') {
      const brace = css.indexOf('{', i)
      const semi = css.indexOf(';', i)
      if (brace < 0 || (semi >= 0 && semi < brace)) {
        const end = semi < 0 ? css.length : semi + 1
        out += css.slice(i, end)
        i = end
        continue
      }
      const header = css
        .slice(i, brace)
        .replace(/^@media\s+(?=\((?:min|max)-width:)/, '@container ')
      if (/^@(keyframes|font-face|property)/.test(header.trim())) {
        const end = skipBlock(css, brace)
        out += css.slice(i, end)
        i = end
        continue
      }
      out += `${header}{`
      const innerEnd = skipBlock(css, brace) - 1
      out += `${scopeRules(css.slice(brace + 1, innerEnd))}}`
      i = innerEnd + 1
      continue
    }
    const nextBrace = css.indexOf('{', i)
    if (nextBrace < 0) {
      out += css.slice(i)
      break
    }
    out += scopeSelectors(css.slice(i, nextBrace))
    const end = skipBlock(css, nextBrace)
    out += css.slice(nextBrace, end)
    i = end
  }
  return out
}
