import {
  mountAppShell,
  unmountAppShell,
  navFromHash,
  resetSidebarAfterProfileChange,
} from './components/layout'
import {
  currentHash,
  enableEmbeddedApp,
  isEmbeddedApp,
  onEmbeddedHash,
  resetEmbeddedApp,
} from './lib/app-hash'
import { navigateHash } from './lib/navigate'
import { ensureProfile, showProfilePicker } from './components/profile-picker'
import { getCurrentLearner } from './lib/api'
import { needsOnboarding, showOnboardingCard } from './components/onboarding-card'
import { getActiveProfile, onProfileChange, setActiveProfile, type UserProfile } from './lib/profile'
import { setGraphCanvasTheme } from './lib/graph-canvas-theme'
import { renderHome } from './pages/home'
import { renderCatalog } from './pages/catalog'
import { renderImport } from './pages/import'
import { renderTree } from './pages/tree'
import { renderGraph } from './pages/graph'
import { renderCourses } from './pages/courses'
import { resetSelectionBubble } from './components/aside-selection'
import { renderCoach, cancelCoachRender } from './pages/coach'
import { renderChannels } from './pages/channels'
import { renderSettings } from './pages/settings'
import { renderModelSettings } from './pages/model'
import { renderProfileSettings } from './pages/profile-settings'
import { renderAdmin } from './pages/admin'
import { renderAssistant, renderAssistantEntry, cancelAssistantRender } from './pages/assistant'
import { fetchCloudInfo, isCloudDeployment } from './lib/cloud'
import { mountCloudFooter } from './components/cloud-footer'

let content: HTMLElement | null = null
let treeRouteRaf = 0
let treeRouteId: string | null = null
let coachRouteRaf = 0
let coachRouteId: string | null = null
let assistantRouteRaf = 0
let assistantRouteId: string | null = null
let embeddedEvents: AbortController | null = null

function route(): void {
  if (!content) return

  if (isEmbeddedApp() && content.parentElement) content.parentElement.scrollTop = 0
  const hash = currentHash().slice(1) || '/'
  if (!/^\/assistant(?:\/|$|\?)/.test(hash)) {
    cancelAssistantRender(content)
  }
  if (!/^\/coach\/[^/]+/.test(hash)) {
    cancelCoachRender(content)
  }
  const nav = navFromHash(hash)

  const hashPath = hash.includes('?') ? hash.split('?')[0] : hash
  const treeMatch = hashPath.match(/^\/tree\/([^/]+)$/)
  if (treeMatch) {
    const domainId = treeMatch[1]
    treeRouteId = domainId
    cancelAnimationFrame(treeRouteRaf)
    treeRouteRaf = requestAnimationFrame(() => {
      if (!content || treeRouteId !== domainId) return
      void renderTree(content, domainId, nav)
    })
    return
  }
  treeRouteId = null

  const coachMatch = hash.match(/^\/coach\/([^/]+)$/)
  if (coachMatch) {
    const sessionId = coachMatch[1]
    coachRouteId = sessionId
    cancelAnimationFrame(coachRouteRaf)
    coachRouteRaf = requestAnimationFrame(() => {
      if (!content || coachRouteId !== sessionId) return
      void renderCoach(content, sessionId)
    })
    return
  }
  coachRouteId = null

  const assistantMatch = hash.match(/^\/assistant(?:\/([^/?]+))?/)
  if (assistantMatch) {
    const sessionId = assistantMatch[1]
    assistantRouteId = sessionId ?? '__entry__'
    cancelAnimationFrame(assistantRouteRaf)
    assistantRouteRaf = requestAnimationFrame(() => {
      if (!content || assistantRouteId !== (sessionId ?? '__entry__')) return
      if (sessionId) {
        void renderAssistant(content, sessionId)
      } else {
        void renderAssistantEntry(content)
      }
    })
    return
  }
  assistantRouteId = null

  if (hash === '/graph' || hash.startsWith('/graph?')) {
    void renderGraph(content)
    return
  }

  if (hash === '/courses') {
    void renderCourses(content)
    return
  }

  if (hash === '/channels') {
    navigateHash('/settings/channels')
    return
  }

  if (hash === '/settings/channels') {
    if (isEmbeddedApp()) {
      navigateHash('/settings/profile')
      return
    }
    void renderChannels(content)
    return
  }

  if (hash === '/settings/model') {
    if (isEmbeddedApp()) {
      navigateHash('/settings/profile')
      return
    }
    void renderModelSettings(content)
    return
  }

  if (hash === '/settings/profile') {
    void renderProfileSettings(content)
    return
  }

  if (hash === '/settings') {
    void renderSettings(content)
    return
  }

  if (hash === '/admin') {
    if (isEmbeddedApp()) {
      navigateHash('/settings/profile')
      return
    }
    void renderAdmin(content)
    return
  }

  if (hash === '/import') {
    renderImport(content)
    return
  }

  if (hash === '/catalog') {
    void renderCatalog(content)
    return
  }

  renderHome(content)
}

function applyDevProfileSeed(): void {
  if (!import.meta.env.DEV) return
  const params = new URLSearchParams(location.search)
  const raw = params.get('seedProfile')
  if (!raw) return
  try {
    const profile = JSON.parse(raw) as UserProfile
    if (profile?.id && profile?.displayName) {
      setActiveProfile(profile)
      params.delete('seedProfile')
      const q = params.toString()
      const next = location.pathname + (q ? `?${q}` : '') + location.hash
      history.replaceState(null, '', next)
    }
  } catch {
    /* ignore invalid seed */
  }
}

/** 截图脚本用：?seedGraphTheme=sky|paper 写入图谱主题偏好（仅 DEV） */
function applyDevGraphThemeSeed(): void {
  if (!import.meta.env.DEV) return
  const params = new URLSearchParams(location.search)
  const raw = params.get('seedGraphTheme')
  if (raw !== 'paper' && raw !== 'sky') return
  setGraphCanvasTheme(raw)
  params.delete('seedGraphTheme')
  const q = params.toString()
  const next = location.pathname + (q ? `?${q}` : '') + location.hash
  history.replaceState(null, '', next)
}

async function boot(app: HTMLElement, signal?: AbortSignal): Promise<string> {
  applyDevProfileSeed()
  applyDevGraphThemeSeed()
  if (isEmbeddedApp()) {
    const current = await getCurrentLearner()
    if (signal?.aborted) return ''
    setActiveProfile(current)
  } else {
    await ensureProfile()
    const active = getActiveProfile()
    if (active && needsOnboarding(active)) {
      const outcome = await showOnboardingCard(active.id)
      if (outcome) {
        setActiveProfile(outcome.user)
      }
    }
  }
  content = mountAppShell(app)
  void fetchCloudInfo().then((info) => {
    if (isCloudDeployment(info)) {
      const panel = app.querySelector('.main-panel')
      if (panel) mountCloudFooter(panel as HTMLElement, info)
    }
  })
  if (isEmbeddedApp()) {
    onEmbeddedHash(route)
    app.addEventListener('click', (event) => {
      const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]')
      if (!link) return
      event.preventDefault()
      navigateHash(link.getAttribute('href') || '#/')
    }, { signal })
  } else {
    window.addEventListener('hashchange', route)
  }
  route()
  return getActiveProfile()?.id ?? ''
}

export async function mountRegulus(app: HTMLElement): Promise<string> {
  enableEmbeddedApp()
  app.classList.add('ra-embedded')
  embeddedEvents = new AbortController()
  return boot(app, embeddedEvents.signal)
}

export function unmountRegulus(): void {
  embeddedEvents?.abort()
  embeddedEvents = null
  if (content) {
    cancelAssistantRender(content)
    cancelCoachRender(content)
  }
  content = null
  resetSelectionBubble()
  unmountAppShell()
  resetEmbeddedApp()
}

// A DSH host can have its own #app. Only bootstrap the standalone entry point.
const standalone = document.querySelector<HTMLElement>('#app[data-regulus-app]')
if (standalone) void boot(standalone)

onProfileChange(() => {
  if (!content) return
  cancelAssistantRender(content)
  cancelCoachRender(content)
  resetSidebarAfterProfileChange()
  // 角色绑定会话/课程；切换后统一回首页，避免停在旧角色的 coach/tree URL
  navigateHash('/', { reload: true })
})

standalone?.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('#switch-profile-btn')
  if (!btn) return
  e.preventDefault()
  if (isEmbeddedApp()) return
  void showProfilePicker({ required: false })
})

