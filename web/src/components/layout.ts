import { getLLMConfig, getLearningShortcuts, type LearningShortcuts, type LLMConfigResponse } from '../lib/api'
import { isAppBusy, onAppBusyChange } from '../lib/app-busy'
import { isEmbeddedApp } from '../lib/app-hash'
import { isNarrowLayout } from '../lib/narrow-layout'
import { getActiveProfile } from '../lib/profile'
import {
  bindModelSwitcher,
  renderLLMSwitcher,
  resetModelSwitcher,
  setOnLLMChanged,
} from './model-switcher'
import { mountBuildNotification, resetBuildNotification } from './build-notification'
import { resumePendingDomainBuildJob } from '../lib/domain-build-job'
import { renderSidebar, setSidebarLLMStatus, type NavKey, type SidebarContext } from './sidebar'
import { embeddedNavigation, syncEmbeddedNavigation } from './embedded-navigation'
import { iconPanelLeft, iconChevronRight, iconSettings } from '../lib/icons'
import {
  asideToggleButtonHtml,
  bindAsideToggle,
  mountAsidePanel,
  unmountAsidePanel,
} from './aside-panel'

let shellRoot: HTMLElement | null = null
let contentEl: HTMLElement | null = null
let breadcrumbEl: HTMLElement | null = null
let sidebarBound = false
let lastSidebarCtx: SidebarContext = { active: 'home' }
let cachedShortcuts: LearningShortcuts | null = null
let sidebarUpdateSeq = 0
let shortcutsFetchGen = 0
let shortcutsFetchPromise: Promise<LearningShortcuts> | null = null
let lastLLMBadgeHtml: string | null = null
let llmRefreshSeq = 0
let llmConfigFetchedAt = 0

/** 侧边栏重绘时复用缓存，避免每次 updateSidebar 都打 /api/llm/config */
const LLM_CONFIG_MIN_INTERVAL_MS = 8000

export function publishLLMConfig(cfg: LLMConfigResponse): void {
  lastLLMBadgeHtml = renderLLMSwitcher(cfg)
  llmConfigFetchedAt = Date.now()
  if (shellRoot && lastLLMBadgeHtml) {
    setSidebarLLMStatus(shellRoot, lastLLMBadgeHtml)
  }
}

export function getContentEl(): HTMLElement {
  if (!contentEl) throw new Error('App shell not mounted')
  return contentEl
}

export function unmountAppShell(): void {
  unmountAsidePanel()
  sidebarUpdateSeq++
  shellRoot = null
  contentEl = null
  breadcrumbEl = null
  sidebarBound = false
  lastSidebarCtx = { active: 'home' }
  cachedShortcuts = null
  shortcutsFetchPromise = null
  resetModelSwitcher()
  resetBuildNotification()
}

export function mountAppShell(app: HTMLElement): HTMLElement {
  if (shellRoot && contentEl && shellRoot.isConnected) return contentEl
  unmountAppShell()

  const embedded = isEmbeddedApp()
  const sidebarOpenInitially = !embedded && readSidebarOpenPreference()
  app.innerHTML = `
    <div class="app-shell${sidebarOpenInitially ? ' sidebar-open' : ''}" id="app-shell">
      ${embedded ? '' : '<div id="sidebar-slot"></div>'}
      <div class="main-panel">
        <header class="main-header">
          <div class="main-header-start">
            ${embedded ? embeddedNavigation() : `<button type="button" class="sidebar-toggle" id="sidebar-toggle" aria-label="${sidebarOpenInitially ? '收起侧栏' : '展开侧栏'}" aria-expanded="${sidebarOpenInitially ? 'true' : 'false'}" aria-controls="sidebar" title="${sidebarOpenInitially ? '收起侧栏' : '展开侧栏'}">
              ${iconPanelLeft()}
            </button>`}
            <nav class="breadcrumb" id="breadcrumb" aria-label="面包屑"></nav>
          </div>
          <div class="main-header-actions">
            ${asideToggleButtonHtml()}
            <a href="#/settings" class="header-settings-btn" id="header-settings-btn" aria-label="设置" title="设置">
              ${iconSettings()}
            </a>
          </div>
        </header>
        <main class="main-content" id="main-content" tabindex="-1">
          <div class="main-content__inner" id="page-content"></div>
        </main>
      </div>
      <div id="aside-slot"></div>
    </div>
  `

  shellRoot = app.querySelector('#app-shell')
  contentEl = app.querySelector('#page-content')!
  breadcrumbEl = app.querySelector('#breadcrumb')!

  mountBuildNotification(app)
  void resumePendingDomainBuildJob({ onReleased: refreshLLMStatusAfterBusy })
  const shell = app.querySelector('#app-shell') as HTMLElement
  if (!embedded) {
    setOnLLMChanged(() => void refreshLLMStatus(true))
    onAppBusyChange(() => applySidebarLLMBadge())
    void updateSidebar({ active: 'home' })
    setSidebarOpen(sidebarOpenInitially)
    bindSidebarOnce(shell)
    bindModelSwitcher(shell)
  }
  mountAsidePanel(shell)
  bindAsideToggle(shell)
  return contentEl
}

const SIDEBAR_OPEN_KEY = 'regulus:sidebar-open'

function isMobileSidebar(): boolean {
  const product = document.querySelector<HTMLElement>('.ra-product')
  return isNarrowLayout({
    embedded: isEmbeddedApp(),
    productWidth: product?.clientWidth ?? 0,
    windowWidth: window.innerWidth,
  })
}

function readSidebarOpenPreference(): boolean {
  if (isMobileSidebar()) return false
  try {
    const raw = localStorage.getItem(SIDEBAR_OPEN_KEY)
    if (raw === '0') return false
    if (raw === '1') return true
  } catch {
    /* ignore */
  }
  return true
}

function writeSidebarOpenPreference(open: boolean): void {
  if (isMobileSidebar()) return
  try {
    localStorage.setItem(SIDEBAR_OPEN_KEY, open ? '1' : '0')
  } catch {
    /* ignore */
  }
}

export function isSidebarOpen(): boolean {
  return Boolean(shellRoot?.classList.contains('sidebar-open'))
}

export function setSidebarOpen(open: boolean): void {
  if (!shellRoot) return
  shellRoot.classList.toggle('sidebar-open', open)
  const toggleBtn = shellRoot.querySelector<HTMLButtonElement>('#sidebar-toggle')
  const backdropEl = shellRoot.querySelector<HTMLDivElement>('#sidebar-backdrop')
  toggleBtn?.setAttribute('aria-expanded', open ? 'true' : 'false')
  toggleBtn?.setAttribute('aria-label', open ? '收起侧栏' : '展开侧栏')
  toggleBtn?.setAttribute('title', open ? '收起侧栏' : '展开侧栏')
  if (open && isMobileSidebar()) backdropEl?.removeAttribute('hidden')
  else backdropEl?.setAttribute('hidden', '')
  writeSidebarOpenPreference(open)
}

export function toggleSidebar(): void {
  setSidebarOpen(!isSidebarOpen())
}

function bindSidebarOnce(root: HTMLElement): void {
  if (sidebarBound) return
  sidebarBound = true

  root.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    const toggle = target.closest('#sidebar-toggle')
    const backdrop = target.closest('#sidebar-backdrop')
    const link = target.closest<HTMLAnchorElement>(
      '.sidebar-link:not(.is-disabled), .sidebar-tree-item'
    )

    if (toggle) {
      toggleSidebar()
      return
    }

    if (backdrop) {
      setSidebarOpen(false)
      return
    }

    if (link && isMobileSidebar()) {
      setSidebarOpen(false)
    }
  })

  window.matchMedia('(max-width: 768px)').addEventListener('change', (ev) => {
    if (ev.matches) setSidebarOpen(false)
    else setSidebarOpen(readSidebarOpenPreference())
  })
}

/** 新建 / 删除课程 / 学完后刷新侧栏上一节与今日推荐 */
export function invalidateSidebarCourses(): void {
  cachedShortcuts = null
  shortcutsFetchPromise = null
  shortcutsFetchGen++
}

/** 切换学习角色后：丢弃旧用户缓存与「当前课」上下文，避免快捷入口串号 */
export function resetSidebarAfterProfileChange(): void {
  invalidateSidebarCourses()
  sidebarUpdateSeq++
  lastSidebarCtx = { active: 'home' }
}

async function loadSidebarShortcuts(force: boolean): Promise<{ shortcuts: LearningShortcuts | null; error: boolean }> {
  const gen = shortcutsFetchGen
  if (!force && cachedShortcuts !== null) {
    return { shortcuts: cachedShortcuts, error: false }
  }

  if (!shortcutsFetchPromise || force) {
    const fetchGen = shortcutsFetchGen
    shortcutsFetchPromise = getLearningShortcuts().then((data) => {
      if (fetchGen === shortcutsFetchGen) {
        cachedShortcuts = data
      }
      return data
    })
  }

  try {
    const shortcuts = await shortcutsFetchPromise
    if (gen !== shortcutsFetchGen) {
      return loadSidebarShortcuts(true)
    }
    return { shortcuts, error: false }
  } catch {
    if (gen !== shortcutsFetchGen) {
      return loadSidebarShortcuts(true)
    }
    const fallback = cachedShortcuts
    return {
      shortcuts: fallback,
      error: fallback === null && !isAppBusy(),
    }
  } finally {
    shortcutsFetchPromise = null
  }
}

export async function updateSidebar(ctx: Partial<SidebarContext>): Promise<void> {
  if (!shellRoot) return
  lastSidebarCtx = { ...lastSidebarCtx, ...ctx }
  if (isEmbeddedApp()) {
    syncEmbeddedNavigation(shellRoot, lastSidebarCtx.active)
    syncHeaderNav(lastSidebarCtx.active)
    return
  }
  const seq = ++sidebarUpdateSeq

  let shortcuts: LearningShortcuts | null | undefined = lastSidebarCtx.shortcuts
  let shortcutsError = Boolean(lastSidebarCtx.shortcutsError)

  if (ctx.shortcuts !== undefined) {
    cachedShortcuts = ctx.shortcuts
    shortcuts = ctx.shortcuts
    shortcutsError = Boolean(ctx.shortcutsError)
  } else {
    // 上一节 / 今日推荐强时效：每次侧栏更新都拉一遍（接口很轻）
    const loaded = await loadSidebarShortcuts(true)
    if (seq !== sidebarUpdateSeq) return
    shortcuts = loaded.shortcuts
    shortcutsError = loaded.error
  }

  if (seq !== sidebarUpdateSeq) return

  const slot = shellRoot.querySelector('#sidebar-slot')
  if (!slot) return
  slot.innerHTML = renderSidebar({
    ...lastSidebarCtx,
    shortcuts,
    shortcutsError,
    userName: getActiveProfile()?.displayName,
  })

  applySidebarLLMBadge()
  syncHeaderNav(lastSidebarCtx.active)
}

function applySidebarLLMBadge(): void {
  if (!shellRoot) return
  if (isAppBusy()) {
    setSidebarLLMStatus(
      shellRoot,
      '<div class="sidebar-llm-badge sidebar-llm-badge--loading"><span class="sidebar-llm-dot" aria-hidden="true"></span><span class="sidebar-llm-text">课程准备中…</span></div>'
    )
    return
  }
  if (lastLLMBadgeHtml) {
    setSidebarLLMStatus(shellRoot, lastLLMBadgeHtml)
    return
  }
  void refreshLLMStatus()
}

function syncHeaderNav(active: NavKey): void {
  const btn = shellRoot?.querySelector<HTMLAnchorElement>('#header-settings-btn')
  if (!btn) return
  btn.classList.toggle('is-active', active === 'settings')
}

export function setBreadcrumb(items: { label: string; href?: string; badge?: string }[]): void {
  if (!breadcrumbEl) return
  if (isEmbeddedApp()) {
    // Primary destinations already have a tab. Keep the course trail in lessons.
    items = items.slice(lastSidebarCtx.active === 'coach' ? 2 : 1)
    breadcrumbEl.hidden = items.length < 2 || lastSidebarCtx.active === 'tree'
  }
  if (items.length === 0) {
    breadcrumbEl.innerHTML = ''
    return
  }
  breadcrumbEl.innerHTML = items
    .map((item, i) => {
      const isLast = i === items.length - 1
      const sep = i > 0 ? `<span class="breadcrumb-sep">${iconChevronRight()}</span>` : ''
      const badge = item.badge
        ? `<span class="phase-badge breadcrumb-badge">${escapeHtml(item.badge)}</span>`
        : ''
      if (isLast || !item.href) {
        return `${sep}<span class="breadcrumb-item is-current" aria-current="page">${escapeHtml(item.label)}</span>${badge}`
      }
      return `${sep}<a href="${item.href}" class="breadcrumb-item">${escapeHtml(item.label)}</a>${badge}`
    })
    .join('')
}

export async function refreshLLMStatus(force = false): Promise<void> {
  if (!shellRoot || isEmbeddedApp()) return
  const seq = ++llmRefreshSeq

  if (isAppBusy()) {
    setSidebarLLMStatus(
      shellRoot,
      '<div class="sidebar-llm-badge sidebar-llm-badge--loading"><span class="sidebar-llm-dot" aria-hidden="true"></span><span class="sidebar-llm-text">课程准备中…</span></div>'
    )
    return
  }

  if (
    !force &&
    lastLLMBadgeHtml &&
    Date.now() - llmConfigFetchedAt < LLM_CONFIG_MIN_INTERVAL_MS
  ) {
    setSidebarLLMStatus(shellRoot, lastLLMBadgeHtml)
    return
  }

  try {
    const info = await getLLMConfig()
    if (seq !== llmRefreshSeq) return
    publishLLMConfig(info)
  } catch {
    if (seq !== llmRefreshSeq) return
    if (lastLLMBadgeHtml) {
      setSidebarLLMStatus(shellRoot, lastLLMBadgeHtml)
      return
    }
    setSidebarLLMStatus(
      shellRoot,
      '<div class="sidebar-llm-badge sidebar-llm-badge--error">后端未连接</div>'
    )
  }
}

/** 长耗时建课结束后刷新侧边栏 LLM 状态（避免一直显示「准备中」） */
export function refreshLLMStatusAfterBusy(): void {
  void refreshLLMStatus(true)
}

export function navFromHash(hash: string): NavKey {
  if (hash.match(/^\/coach\//)) return 'coach'
  if (hash.match(/^\/assistant/)) return 'assistant'
  if (hash.match(/^\/tree\//)) return 'tree'
  if (hash === '/graph') return 'graph'
  if (hash === '/courses') return 'courses'
  if (hash === '/settings' || hash.startsWith('/settings/')) return 'settings'
  return 'home'
}

function escapeHtml(s: string): string {
  const d = document.createElement('div')
  d.textContent = s
  return d.innerHTML
}
