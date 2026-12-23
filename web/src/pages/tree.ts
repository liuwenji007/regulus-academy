import { currentHash, embeddedSignal, isEmbeddedApp } from '../lib/app-hash'
import {
  getDomainTree,
  getUserProgress,
  getDomains,
  getCourseLinks,
  getDomainNotes,
  getDomainMistakes,
  exportDomainZip,
  exportDomainVault,
  getExtendEligibility,
  ApiError,
  type KnowledgeTree,
} from '../lib/api'
import { clearAppBusyIfAfter, getAppBusyReason } from '../lib/app-busy'
import { delayMs, fadeOutAndRemove, waitForNextPaint } from '../lib/loading-transition'
import { clearPrefetchTree, peekPrefetchTree } from '../lib/course-prefetch'
import { clearTreeSessionOverlay } from '../lib/session-loading-overlay'
import { bindNodeAssetPanels, bindNodeList, renderLayerNodeList } from '../lib/node-list'
import { renderMarkdown } from '../lib/markdown'
import { normalizeKnowledgeTree, nodeTitleMap } from '../lib/tree-normalize'
import { startNodeSession } from '../lib/start-node-session'
import { setBreadcrumb, updateSidebar, refreshLLMStatusAfterBusy } from '../components/layout'
import { removalLabel, showDomainConfirm } from '../components/domain-confirm'
import { mountDomainFieldSelect } from '../components/domain-field'
import { showExtendConfirm } from '../components/extend-confirm'
import { consumeAutoAuditHint } from '../lib/auto-audit-hint'
import {
  consumeRegenerateToast,
  handleDomainDelete,
  handleDomainExtend,
  handleDomainRegenerate,
} from '../lib/domain-actions'
import { handleDomainAudit, handleDomainOptimize } from '../lib/course-audit-actions'
import { showCourseAuditReport } from '../components/course-audit-report'
import { mountCourseSources } from '../lib/course-sources'
import {
  applyServerBuildProgress,
  clearPendingBuild,
  finishDomainBuildJobError,
  finishDomainBuildJobSuccess,
  tryStartDomainBuildJob,
} from '../lib/domain-build-job'
import { tryRecoverFromQuotaError } from '../lib/cloud'
import type { NavKey } from '../components/sidebar'

const TREE_FOCUS_PREFIX = 'regulus:treeFocus:'

let treeRenderGen = 0

export function cancelTreeRender(): void {
  treeRenderGen++
}

function isRetryableLoadError(e: unknown): boolean {
  if (e instanceof ApiError) {
    const m = e.message
    return (
      m.includes('请求失败') ||
      m.includes('无法解析') ||
      m.includes('not found') ||
      m.includes('未找到')
    )
  }
  if (e instanceof TypeError) return true
  return e instanceof Error && e.message === 'Failed to fetch'
}

async function loadTreeResilient(
  domainId: string,
  prefetched: KnowledgeTree | null,
  isStale: () => boolean
): Promise<KnowledgeTree> {
  if (prefetched) return prefetched

  const waits = [0, 400, 900, 1600, 2500]
  let lastErr: unknown
  for (const ms of waits) {
    if (ms > 0) await new Promise((r) => setTimeout(r, ms))
    if (isStale()) throw new DOMException('stale', 'AbortError')
    try {
      return await getDomainTree(domainId, readDeepLinkNodeKey())
    } catch (e) {
      lastErr = e
      if (!isRetryableLoadError(e)) throw e
    }
  }
  throw lastErr
}

function formatLoadError(e: unknown): string {
  if (e instanceof ApiError) return e.message
  if (e instanceof DOMException && e.name === 'AbortError') return ''
  if (e instanceof Error && e.message) return e.message
  return '加载失败，请稍后重试'
}

function treeLoadingHtml(title: string, hint?: string): string {
  const hintHtml = hint
    ? `<p class="page-loading-hint">${escapeHtml(hint)}</p>`
    : ''
  return `
    <section class="page page-tree">
      <div class="page-loading">
        <div class="spinner" aria-hidden="true"></div>
        <p>${escapeHtml(title)}</p>
        ${hintHtml}
      </div>
    </section>
  `
}

interface TreeFocusState {
  keys: string[]
  label: string
}

function readTreeFocus(domainId: string): TreeFocusState | null {
  try {
    const raw = sessionStorage.getItem(TREE_FOCUS_PREFIX + domainId)
    if (!raw) return null
    const parsed = JSON.parse(raw) as TreeFocusState
    if (!Array.isArray(parsed.keys) || parsed.keys.length === 0) return null
    return parsed
  } catch {
    return null
  }
}

/** 深链 `#/tree/{id}?node=` 指定的节点（MCP open_session_link 等） */
function readDeepLinkNodeKey(): string {
  const hash = currentHash().slice(1) || ''
  const q = hash.includes('?') ? hash.split('?')[1] : ''
  return new URLSearchParams(q).get('node')?.trim() ?? ''
}

export async function renderTree(
  container: HTMLElement,
  domainId: string,
  _nav: NavKey = 'tree'
): Promise<void> {
  const scope = embeddedSignal()
  const gen = ++treeRenderGen
  const stale = () => gen !== treeRenderGen

  clearTreeSessionOverlay()

  const prefetchedRaw = peekPrefetchTree(domainId)
  const buildHandoff = getAppBusyReason() === 'build'
  container.innerHTML = treeLoadingHtml(
    buildHandoff ? '正在生成知识树…' : '正在加载课程…',
    buildHandoff
      ? 'AI 正在规划学习路径，通常需要 30 秒～2 分钟，请稍候'
      : prefetchedRaw
        ? '正在同步学习进度…'
        : '正在获取课程列表，请稍候'
  )

  const loadStartedAt = Date.now()

  try {
    const [treeRaw, progress, domains, extendElig, courseLinks, noteItems, mistakeItems] =
      await Promise.all([
        loadTreeResilient(domainId, prefetchedRaw, stale),
        getUserProgress(domainId).catch(() => []),
        getDomains().catch(() => []),
        getExtendEligibility(domainId).catch(() => null),
        getCourseLinks(domainId).catch((): import('../lib/api').CourseLinks => ({})),
        getDomainNotes(domainId).catch(() => []),
        getDomainMistakes(domainId).catch(() => []),
      ])
    if (stale()) return

    const domainMeta = domains.find((d) => d.id === domainId)
    const tree = normalizeKnowledgeTree(treeRaw, domainId, domainMeta?.name)
    clearPrefetchTree(domainId)

    const canExport = domainMeta?.source === 'generated' || domainMeta?.source === 'personalized'
    localStorage.setItem('regulus:lastDomainId', domainId)

    const progressMap = new Map(progress.map((p) => [p.nodeKey, p]))
    const titleMap = nodeTitleMap(tree)
    const assets = {
      notes: new Map(noteItems.map((n) => [n.nodeKey, n.contentMd])),
      mistakes: new Map(mistakeItems.map((m) => [m.nodeKey, m.concepts])),
    }
    const completed = progress.filter((p) => p.status === 'completed').length
    const total = tree.layers.reduce((n, l) => n + l.nodes.length, 0)

    await updateSidebar({
      active: 'tree',
      domainId,
      domainName: tree.domainName,
      domainNodeTotal: total,
      domainCompleted: completed,
    })
    if (stale()) return

    setBreadcrumb([
      { label: '开始学习', href: '#/' },
      { label: '我的课程', href: '#/courses' },
      { label: tree.domainName },
    ])

    const focus = readTreeFocus(domainId)
    const deepNodeKey = readDeepLinkNodeKey()
    const focusKeys = [...(focus?.keys ?? [])]
    if (deepNodeKey && !focusKeys.includes(deepNodeKey)) {
      focusKeys.push(deepNodeKey)
    }
    const focusSet = new Set(focusKeys)

    const derivationsByAfterKey = new Map<string, import('../lib/api').CourseDerivation[]>()
    for (const d of courseLinks.derivations ?? []) {
      const anchorKey = d.afterNodeKey?.trim() || d.afterModuleKey?.trim()
      if (!anchorKey) continue
      const list = derivationsByAfterKey.get(anchorKey) ?? []
      list.push(d)
      derivationsByAfterKey.set(anchorKey, list)
    }

    const pct = total > 0 ? Math.round((completed / total) * 100) : 0
    const extendEligible = extendElig?.eligible === true

    let nextNode: { key: string; layer: string } | undefined
    let nextHint = ''
    outer: for (const layer of tree.layers) {
      for (const node of layer.nodes) {
        const st = progressMap.get(node.key)
        if (!st || st.status !== 'completed') {
          nextNode = { key: node.key, layer: layer.key }
          nextHint = node.title
          break outer
        }
      }
    }

    const layersHtml = tree.layers
      .map((layer) => {
        const nodesHtml = renderLayerNodeList(
          layer.key,
          layer.nodes,
          { progressMap, focusSet, titleMap, assets },
          derivationsByAfterKey
        )
        return `
          <section class="layer card">
            <div class="layer-header">
              <span class="layer-label">${escapeHtml(layer.label)}</span>
              <span class="layer-meta">${escapeHtml(layer.time)}</span>
            </div>
            <p class="layer-goal">${escapeHtml(layer.goal)}</p>
            <ul class="node-list">${nodesHtml}</ul>
          </section>
        `
      })
      .join('')

    const minLoadingMs = 360
    const elapsed = Date.now() - loadStartedAt
    if (elapsed < minLoadingMs) {
      await delayMs(minLoadingMs - elapsed)
    }
    if (stale()) return

    const loadingEl = container.querySelector<HTMLElement>('.page-loading')
    if (loadingEl) await fadeOutAndRemove(loadingEl)
    if (stale()) return

    container.innerHTML = `
      <section class="page page-tree">
        <header class="page-header">
          <div class="page-header-row">
            <div class="page-header-main">
              <h1 class="page-title">${escapeHtml(tree.domainName)}</h1>
              <div class="page-tree-meta">
                <p class="page-sub page-tree-hint">
                  ${
                    nextHint
                      ? `<span class="page-tree-hint-label">推荐下一步</span><span class="page-tree-hint-node">${escapeHtml(nextHint)}</span>`
                      : '点击节点开始微训练'
                  }
                </p>
              </div>
            </div>
            ${isEmbeddedApp() ? `
              <div class="ra-course-tools">
                ${nextNode ? `<button type="button" class="btn btn-primary" id="ra-next">${completed || progressMap.get(nextNode.key)?.status === 'in_progress' ? '继续学习' : '开始学习'} →</button>` : ''}
                <button type="button" class="btn btn-ghost" id="ra-manage" aria-controls="ra-course-actions" aria-expanded="false">课程管理</button>
              </div>` : ''}
            <div class="domain-actions" ${isEmbeddedApp() ? 'id="ra-course-actions" hidden' : ''}>
              <label class="domain-field">
                <span>领域</span>
                <select class="domain-field-select" id="domain-field-select" aria-label="所属领域"></select>
              </label>
              ${extendEligible ? '<button type="button" class="btn btn-primary btn-sm" id="domain-extend-btn" title="追加进阶学习节点">解锁进阶路径</button>' : ''}
              <button type="button" class="btn btn-ghost btn-sm" id="domain-audit-btn" title="检查课程结构与教考对齐">课程体检</button>
              ${canExport ? '<button type="button" class="btn btn-ghost btn-sm" id="domain-export-btn">导出 Domain 包</button>' : ''}
              <button type="button" class="btn btn-ghost btn-sm" id="domain-vault-btn" title="导出学习笔记，兼容 Obsidian">导出学习笔记</button>
              <button type="button" class="btn btn-ghost btn-sm" id="domain-regenerate-btn" title="按当前学习画像重新生成课程">重新生成</button>
              <button type="button" class="btn btn-ghost btn-sm btn-danger-text" id="domain-delete-btn">${removalLabel(domainMeta?.source)}</button>
            </div>
          </div>
        </header>

        <div class="progress-card card">
          <div class="progress-stats">
            <span class="progress-label">学习进度</span>
            <span class="progress-value">${completed} / ${total} 节点 · ${pct}%</span>
          </div>
          <div class="progress-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
            <div class="progress-fill" style="width:${pct}%"></div>
          </div>
        </div>

        <div id="tree-toast"></div>
        <div id="tree-error"></div>

        ${courseLinks.parent ? `
          <a class="tree-parent-banner card" href="#/tree/${escapeHtml(courseLinks.parent.domainId)}">
            <span class="tree-parent-banner-icon" aria-hidden="true">↑</span>
            <span class="tree-parent-banner-label">属于</span>
            <strong>${escapeHtml(courseLinks.parent.name)}</strong>
          </a>
        ` : ''}

        ${focus?.label ? `
          <div class="tree-focus-banner card">
            <span class="tree-focus-banner-label">当前聚焦</span>
            <strong>${escapeHtml(focus.label)}</strong>
            <span class="tree-focus-banner-hint">完整知识树已展开，高亮节点为本次学习重点，其余节点可随时拓展</span>
          </div>
        ` : ''}

        <div class="tree-layers">${layersHtml}</div>
      </section>
    `

    if (stale()) return
    const fieldSelect = container.querySelector<HTMLSelectElement>('#domain-field-select')
    if (fieldSelect) {
      void mountDomainFieldSelect(fieldSelect, domainId, domainMeta?.field ?? '')
    }
    await waitForNextPaint()

    const errEl = container.querySelector<HTMLDivElement>('#tree-error')!
    void mountCourseSources(container, domainId)
    const toastEl = container.querySelector<HTMLDivElement>('#tree-toast')!
    const regenToast = consumeRegenerateToast()
    if (regenToast && toastEl) {
      toastEl.innerHTML = `<div class="alert alert-success">${escapeHtml(regenToast)}</div>`
    }
    const autoAudit = consumeAutoAuditHint(domainId)
    if (autoAudit && toastEl) {
      const issues = autoAudit.failCount + autoAudit.warnCount
      const headline = autoAudit.headline || `发现 ${issues} 项可改进`
      const auditHtml = `<div class="alert alert-warn tree-auto-audit-toast">
        <span>建课后体检：${escapeHtml(headline)}（${autoAudit.grade} · ${autoAudit.score} 分）</span>
        <button type="button" class="btn btn-ghost btn-sm" id="tree-auto-audit-btn">查看详情</button>
      </div>`
      toastEl.innerHTML = (toastEl.innerHTML || '') + auditHtml
      toastEl.querySelector('#tree-auto-audit-btn')?.addEventListener('click', () => {
        container.querySelector<HTMLButtonElement>('#domain-audit-btn')?.click()
      })
    }
    const pageEl = container.querySelector<HTMLElement>('.page-tree')!

    const openNode = (nodeKey: string, layer: string) => {
      const nodeTitle =
        tree.layers.flatMap((l) => l.nodes).find((n) => n.key === nodeKey)?.title ?? '学习节点'
      errEl.innerHTML = ''
      void startNodeSession({
        domainId,
        nodeKey,
        layer,
        nodeTitle,
        pageEl,
        onError: (message) => {
          errEl.innerHTML = `<div class="alert alert-error">${escapeHtml(message)}</div>`
        },
      })
    }

    const bindDomainAction = (
      btnId: string,
      action: 'delete' | 'regenerate'
    ) => {
      container.querySelector<HTMLButtonElement>(btnId)?.addEventListener('click', () => {
        void (async () => {
          const outcome = await showDomainConfirm({
            domainId,
            domainName: tree.domainName,
            action,
            source: domainMeta?.source,
          })
          if (stale() || !outcome.ok) return
          if (outcome.action === 'delete') {
            await handleDomainDelete(domainId)
            return
          }
          await handleDomainRegenerate(domainId, outcome.result.tree!.domainId, outcome.result)
        })()
      })
    }
    bindDomainAction('#domain-delete-btn', 'delete')
    bindDomainAction('#domain-regenerate-btn', 'regenerate')

    container.querySelector<HTMLButtonElement>('#domain-audit-btn')?.addEventListener('click', () => {
      void (async () => {
        const btn = container.querySelector<HTMLButtonElement>('#domain-audit-btn')
        if (btn) btn.disabled = true
        errEl.innerHTML = ''
        try {
          const { report, auditJobId } = await handleDomainAudit(domainId, tree.domainName)
          if (stale()) return
          showCourseAuditReport({
            report,
            auditJobId,
            onOptimize: (findingIds, jobId) => {
              void (async () => {
                try {
                  await handleDomainOptimize(
                    domainId,
                    tree.domainName,
                    findingIds,
                    jobId,
                    (msg) => {
                      toastEl.innerHTML = `<div class="alert alert-success">${escapeHtml(msg ?? '优化已应用')}</div>`
                      if (!stale()) void renderTree(container, domainId, _nav)
                    }
                  )
                } catch (e) {
                  const msg = e instanceof ApiError ? e.message : '课程优化失败'
                  errEl.innerHTML = `<div class="alert alert-error">${escapeHtml(msg)}</div>`
                }
              })()
            },
          })
        } catch (e) {
          const msg = e instanceof ApiError ? e.message : '课程体检失败'
          errEl.innerHTML = `<div class="alert alert-error">${escapeHtml(msg)}</div>`
        } finally {
          if (btn) btn.disabled = false
        }
      })()
    })

    container.querySelector<HTMLButtonElement>('#domain-extend-btn')?.addEventListener('click', () => {
      void (async () => {
        const outcome = await showExtendConfirm({
          domainName: tree.domainName,
          completed,
          total,
          minRatio: extendElig?.minRatio ?? 0.8,
        })
        if (!outcome.ok) return
        if (!tryStartDomainBuildJob(tree.domainName, { kind: 'extend', domainId })) {
          errEl.innerHTML =
            '<div class="alert alert-error">已有课程任务正在进行，请稍候或查看右上角进度</div>'
          return
        }
        const btn = container.querySelector<HTMLButtonElement>('#domain-extend-btn')
        if (btn) btn.disabled = true
        errEl.innerHTML = ''
        toastEl.innerHTML = ''
        try {
          const result = await handleDomainExtend(
            domainId,
            tree.domainName,
            outcome.goal || undefined,
            (status) => applyServerBuildProgress(status)
          )
          if (scope?.aborted) return
          clearPendingBuild()
          finishDomainBuildJobSuccess({
            domainId,
            message: result.message ?? `已追加 ${result.addedNodeKeys?.length ?? 0} 个进阶节点`,
          })
          setTimeout(() => {
            if (!stale()) void renderTree(container, domainId, _nav)
          }, 400)
        } catch (e) {
          if (scope?.aborted) return
          clearPendingBuild()
          if (await tryRecoverFromQuotaError(e)) {
            finishDomainBuildJobError('已取消或已配置 Key')
            if (btn) btn.disabled = false
            return
          }
          const msg = e instanceof ApiError ? e.message : '扩展失败'
          errEl.innerHTML = `<div class="alert alert-error">${escapeHtml(msg)}</div>`
          finishDomainBuildJobError(msg)
          if (btn) btn.disabled = false
        }
      })()
    })

    container.querySelector<HTMLButtonElement>('#domain-export-btn')?.addEventListener('click', () => {
      void (async () => {
        const btn = container.querySelector<HTMLButtonElement>('#domain-export-btn')
        if (!btn) return
        btn.disabled = true
        const prev = btn.textContent
        btn.textContent = '导出中…'
        try {
          const { slug } = await exportDomainZip(domainId)
          errEl.innerHTML = `<div class="alert alert-success">已下载 <code>${escapeHtml(slug)}-domain.zip</code>：将 <code>${escapeHtml(slug)}/</code> 解压到已安装的 <code>regulus-coach/domains/</code> 即可在 Agent 中练习；如需贡献社区，按 CONTRIBUTING.md 提 PR</div>`
        } catch (e) {
          errEl.innerHTML = `<div class="alert alert-error">${escapeHtml(e instanceof ApiError ? e.message : '导出失败')}</div>`
        } finally {
          btn.disabled = false
          btn.textContent = prev ?? '导出 Domain 包'
        }
      })()
    })

    container.querySelector<HTMLButtonElement>('#domain-vault-btn')?.addEventListener('click', () => {
      void (async () => {
        const btn = container.querySelector<HTMLButtonElement>('#domain-vault-btn')
        if (!btn) return
        btn.disabled = true
        const prev = btn.textContent
        btn.textContent = '导出中…'
        try {
          const filename = await exportDomainVault(domainId)
          errEl.innerHTML = `<div class="alert alert-success">已下载 <code>${escapeHtml(filename)}</code>，解压后导入 Obsidian 即可查看学习笔记</div>`
        } catch (e) {
          errEl.innerHTML = `<div class="alert alert-error">${escapeHtml(e instanceof ApiError ? e.message : '导出失败')}</div>`
        } finally {
          btn.disabled = false
          btn.textContent = prev ?? '导出学习笔记'
        }
      })()
    })

    container.querySelector('#ra-next')?.addEventListener('click', () => {
      if (nextNode) openNode(nextNode.key, nextNode.layer)
    })
    const manage = container.querySelector('#ra-manage')
    const actions = container.querySelector<HTMLElement>('#ra-course-actions')
    if (manage && actions) {
      manage.addEventListener('click', () => {
        actions.hidden = !actions.hidden
        manage.setAttribute('aria-expanded', String(!actions.hidden))
      })
    }

    bindNodeList(container, (nodeKey, layer) => void openNode(nodeKey, layer))
    bindNodeAssetPanels(container, assets, (_nodeKey, note, concepts) => {
      const mistakesHtml =
        concepts.length > 0
          ? `<div class="node-asset-section"><h4>踩过的坑</h4><ul>${concepts
              .map((c) => `<li>${escapeHtml(c)}</li>`)
              .join('')}</ul></div>`
          : ''
      const noteHtml = note
        ? `<div class="node-asset-section"><h4>学习笔记</h4><div class="md-body">${renderMarkdown(note)}</div></div>`
        : '<div class="node-asset-section node-asset-empty">暂无蒸馏笔记（点亮后会异步生成）</div>'
      return `${noteHtml}${mistakesHtml}`
    })

    const deepEl = deepNodeKey
      ? container.querySelector<HTMLElement>(`[data-node="${CSS.escape(deepNodeKey)}"]`)
      : null
    const scrollTarget = deepEl ?? container.querySelector<HTMLElement>('.node-item--focus')
    scrollTarget?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  } catch (e) {
    if (stale()) return
    const msg = formatLoadError(e)
    if (!msg) return

    const minLoadingMs = 600
    const elapsed = Date.now() - loadStartedAt
    if (elapsed < minLoadingMs) {
      await new Promise((r) => setTimeout(r, minLoadingMs - elapsed))
    }
    if (stale()) return

    void updateSidebar({ active: 'tree', domainId })
    setBreadcrumb([
      { label: '开始学习', href: '#/' },
      { label: '我的课程', href: '#/courses' },
      { label: '课程' },
    ])
    container.innerHTML = `
      <section class="page page-tree">
        <div class="alert alert-error">${escapeHtml(msg)}</div>
        <p class="page-loading-hint" style="margin-top:1rem;text-align:center">
          <button type="button" class="btn btn-secondary btn-sm" id="tree-retry-btn">重试</button>
        </p>
      </section>
    `
    container.querySelector<HTMLButtonElement>('#tree-retry-btn')?.addEventListener('click', () => {
      void renderTree(container, domainId, _nav)
    })
  } finally {
    if (!stale()) {
      clearAppBusyIfAfter('build', refreshLLMStatusAfterBusy)
    }
  }
}

function escapeHtml(s: string): string {
  const d = document.createElement('div')
  d.textContent = s
  return d.innerHTML
}
