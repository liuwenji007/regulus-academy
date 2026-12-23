import { learningLandscape } from './learning-landscape'
import { getLearningShortcuts, getLLMConfig, type PublicDomainEntry, type ShortcutRecommendation } from '../lib/api'
import { iconBookOpen, iconChevronRight, iconSparkles } from '../lib/icons'
import { escapeHtml } from '../lib/utils'

const paperclip = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m20 11-9.2 9.2a6 6 0 0 1-8.5-8.5l9.4-9.4a4 4 0 0 1 5.7 5.7L8 17.4a2 2 0 0 1-2.8-2.8L14 6"/></svg>`

export function embeddedHome(): string {
  return `<section class="page page-home">
    <header class="ra-hero">
      <p>${iconSparkles()} Regulus Academy</p>
      <h1>今天想学什么？</h1>
      <div>说说你的目标，一起规划学习路径。</div>
      ${learningLandscape}
    </header>
    <div id="home-toast" role="status"></div>
    <div id="home-error" role="alert"></div>
    <div class="home-form-card">
      <input id="domain-input" type="text" aria-label="学习目标" placeholder="例如，我想用 Python 写一个自动化脚本" autocomplete="off" />
      <div class="ra-tools">
        <a href="#/import" title="从 PDF 或网页导入">${paperclip}导入资料</a>
        <span class="ra-model">DSH 当前模型</span>
        <button type="button" id="start-btn">开始学习</button>
      </div>
    </div>
    <div class="ra-shortcuts"></div>
    <div id="home-public"></div>
  </section>`
}

function treeLink(domainId: string, nodeKey?: string): string {
  const node = nodeKey ? `?node=${encodeURIComponent(nodeKey)}` : ''
  return `#/tree/${encodeURIComponent(domainId)}${node}`
}

function recommendation(r: ShortcutRecommendation): string {
  const chat = r.source === 'chat'
  const href = chat ? `#/assistant?topic=${encodeURIComponent(r.domainName)}`
    : r.canResume && r.sessionId ? `#/coach/${encodeURIComponent(r.sessionId)}` : treeLink(r.domainId, r.nodeKey)
  const label = chat ? '来自对话' : r.source === 'gap' ? '知识缺口' : '今日推荐'
  const meta = r.title || r.reason || r.nodeTitle || (r.nodeTotal ? `已学 ${r.completed} / ${r.nodeTotal} 节` : '')
  return shortcut(href, label, r.domainName, meta + (r.minutes ? ` · ${r.minutes} 分钟` : ''))
}

function shortcut(href: string, label: string, title: string, detail: string): string {
  return `<a class="ra-shortcut" href="${href}"><span>${iconBookOpen()}${label}</span>
    <strong>${escapeHtml(title)}</strong><small>${escapeHtml(detail)}</small>${iconChevronRight()}</a>`
}

export function loadEmbeddedHome(container: HTMLElement): void {
  const model = container.querySelector<HTMLElement>('.ra-model')!
  void getLLMConfig().then(info => {
    if (info.model) model.title = model.textContent = info.model
  }).catch(() => { /* The host still owns model selection. */ })

  const target = container.querySelector<HTMLElement>('.ra-shortcuts')!
  void getLearningShortcuts().then(({ lastLesson: last, recommendations }) => {
    const resume = last?.canResume && last.sessionId
    const rows = last ? [shortcut(
      resume ? `#/coach/${encodeURIComponent(last.sessionId)}` : treeLink(last.domainId, last.nodeKey),
      resume ? '继续学习' : '上次学习', last.domainName, last.nodeTitle || ''
    )] : []
    for (const rec of recommendations) {
      if (rec.source === 'progress' && (!rec.completed || rec.domainId === last?.domainId)) continue
      rows.push(recommendation(rec))
    }
    target.innerHTML = rows.slice(0, 2).join('') + (rows.length > 2
      ? `<details><summary>更多推荐（${rows.length - 2}）</summary>${rows.slice(2).join('')}</details>`
      : '')
  }).catch(() => {
    target.innerHTML = '<a href="#/courses">暂时无法加载学习进度，查看我的课程</a>'
  })
}

const glyphs: Record<string, string> = {
  'go-concurrency': '<path d="M3 6h4c5 0 5 12 10 12h4m-3-3 3 3-3 3M3 18h4c2 0 3-2 4-4m2-4c1-2 2-4 4-4h4m-3-3 3 3-3 3"/>',
  'prompt-design': '<path d="M4 4h16a1 1 0 0 1 1 1v12H9l-6 4V5a1 1 0 0 1 1-1Zm4 5h8m-8 4h5"/>',
  'python-quickstart': '<path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/>',
  'rust-quickstart': '<path d="m12 2 9 5v10l-9 5-9-5V7zm0 20V12L3 7m9 5 9-5"/>',
}

export function embeddedCatalog(domains: PublicDomainEntry[]): string {
  return `<section class="home-public-section">
    <div class="ra-section-heading"><h2>内置课程</h2><a href="#/catalog">查看全部 ${iconChevronRight()}</a></div>
    ${embeddedTopics(domains.slice(0, 3))}
  </section>`
}

export function embeddedTopics(domains: PublicDomainEntry[]): string {
  return `<div class="ra-topics">${domains.map(d => {
      const name = escapeHtml(d.name).replace(/"/g, '&quot;')
      const glyph = Object.hasOwn(glyphs, d.slug) ? glyphs[d.slug] : '<circle cx="12" cy="12" r="8"/>'
      const tag = d.domainId ? 'a' : 'button'
      const action = d.domainId ? `href="#/tree/${encodeURIComponent(d.domainId)}"`
        : `type="button" data-public-start data-public-name="${name}"`
      return `<${tag} class="ra-topic" ${action} aria-label="开始学习 ${name}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" aria-hidden="true">${glyph}</svg>
        <strong>${name}</strong>
        <span>${escapeHtml(d.description || '社区维护的标准学习路径')}</span>
        <small>${Number(d.nodeCount)} 个知识点 ${iconChevronRight()}</small>
      </${tag}>`
    }).join('')}</div>`
}
