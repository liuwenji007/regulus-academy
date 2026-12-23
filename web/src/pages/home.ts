import { buildDomain, exportCoachSkillZip, getPublicDomains, ApiError } from '../lib/api'
import {
  PUBLIC_CATALOG_PREVIEW,
  bindPublicDomainStarts,
  renderPublicCard,
} from '../lib/public-catalog'
import {
  applyServerBuildProgress,
  clearPendingBuild,
  finishDomainBuildJobError,
  finishDomainBuildJobSuccess,
  getDomainBuildJob,
  isDomainBuildRunning,
  onDomainBuildJobChange,
  savePendingBuild,
  tryStartDomainBuildJob,
} from '../lib/domain-build-job'
import { setHomeBuildLoading, syncHomeBuildOverlay } from '../lib/home-build-loading'
import { stashAutoAuditHint } from '../lib/auto-audit-hint'
import { stashPrefetchTree } from '../lib/course-prefetch'
import { navigateHash } from '../lib/navigate'
import {
  invalidateSidebarCourses,
  refreshLLMStatusAfterBusy,
  setBreadcrumb,
  updateSidebar,
} from '../components/layout'
import { embeddedCatalog, embeddedHome, loadEmbeddedHome } from '../components/embedded-home'
import { embeddedSignal, isEmbeddedApp } from '../lib/app-hash'
import { fetchCloudInfo, fetchCloudStats, fetchLLMQuota, isCloudDeployment, tryRecoverFromQuotaError } from '../lib/cloud'
import { showRelatedBuildConfirm } from '../components/related-build-confirm'

const LAST_DOMAIN_KEY = 'regulus:lastDomainId'
const TREE_FOCUS_PREFIX = 'regulus:treeFocus:'
let homeBuildUnsub: (() => void) | null = null

function saveTreeFocus(domainId: string, focusNodeKeys?: string[], focusLabel?: string): void {
  if (!focusNodeKeys?.length) {
    sessionStorage.removeItem(TREE_FOCUS_PREFIX + domainId)
    return
  }
  sessionStorage.setItem(
    TREE_FOCUS_PREFIX + domainId,
    JSON.stringify({ keys: focusNodeKeys, label: focusLabel ?? '' })
  )
}

function navigateToTree(domainId: string, result?: { focusNodeKeys?: string[]; focusLabel?: string; message?: string }, toastEl?: HTMLElement | null): void {
  saveTreeFocus(domainId, result?.focusNodeKeys, result?.focusLabel)
  if (result?.message && toastEl) {
    toastEl.innerHTML = `<div class="alert alert-success">${escapeHtml(result.message)}</div>`
  }
  localStorage.setItem(LAST_DOMAIN_KEY, domainId)
  invalidateSidebarCourses()
  navigateHash(`/tree/${domainId}`)
}

export function renderHome(container: HTMLElement): void {
  homeBuildUnsub?.()
  homeBuildUnsub = onDomainBuildJobChange(() => {
    const job = getDomainBuildJob()
    if (!job || !isDomainBuildRunning()) {
      void setHomeBuildLoading(container, false)
      return
    }
    void setHomeBuildLoading(container, true, job.message)
  })

  void updateSidebar({ active: 'home' })
  setBreadcrumb([{ label: '开始学习' }])

  const embedded = isEmbeddedApp()
  container.innerHTML = embedded ? embeddedHome() : `
    <section class="page page-home">
      <div class="home-hero-row">
        <div class="page-hero">
          <p class="page-eyebrow">碎片化微训练</p>
          <h1 class="page-title">你想学什么？</h1>
          <p class="page-sub">用一句话说出你的目标，我会帮你规划学习路径。</p>
        </div>
        <div class="home-agent-entry">
          <button
            type="button"
            class="home-agent-link"
            id="home-coach-export-btn"
            title="下载 Coach Skill 包（lite，解压到 Agent skills 目录）"
          >Skill 下载</button>
        </div>
      </div>

      <div class="card card-elevated home-form-card">
      <div id="home-toast"></div>
      <div id="home-error"></div>
      <label class="field-label" for="domain-input">学习主题</label>
      <input class="input input-lg" id="domain-input" type="text" placeholder="例如：Rust、Go 并发、Agent 原理" autocomplete="off" />
      <button class="btn btn-primary btn-lg" id="start-btn">开始学习</button>
      <p class="home-courses-link"><a href="#/import">从 PDF/网页导入</a> · <a href="#/catalog">内置课程</a> · <a href="#/courses">查看我的课程</a> · <a href="#/graph">知识图谱</a></p>
    </div>

    <div id="home-public"></div>
    </section>
  `

  const input = container.querySelector<HTMLInputElement>('#domain-input')!
  const btn = container.querySelector<HTMLButtonElement>('#start-btn')!
  const errEl = container.querySelector<HTMLDivElement>('#home-error')!
  const toastEl = container.querySelector<HTMLDivElement>('#home-toast')!
  const publicEl = container.querySelector<HTMLDivElement>('#home-public')!

  container.querySelector<HTMLButtonElement>('#home-coach-export-btn')?.addEventListener('click', () => {
    void (async () => {
      const linkBtn = container.querySelector<HTMLButtonElement>('#home-coach-export-btn')
      if (!linkBtn) return
      linkBtn.disabled = true
      const prev = linkBtn.textContent
      linkBtn.textContent = '下载中…'
      try {
        const filename = await exportCoachSkillZip()
        toastEl.innerHTML = `<div class="alert alert-success">已下载 <code>${escapeHtml(filename)}</code>，解压后放入 Agent skills 目录。首次使用请读包内 <code>SKILL.md</code>，Agent 会引导选择 Linked / Agent-lite / 可选 CLI。</div>`
      } catch (e) {
        toastEl.innerHTML = `<div class="alert alert-error">${escapeHtml(e instanceof ApiError ? e.message : '下载失败')}</div>`
      } finally {
        linkBtn.disabled = false
        linkBtn.textContent = prev ?? 'Skill 下载'
      }
    })()
  })

  void loadPublicCatalog(publicEl, container)
  if (embedded) loadEmbeddedHome(container)
  else void loadCloudChrome(container)
  syncHomeBuildOverlay(container)

  let submitting = false
  let composing = false
  let lastEnterSubmitAt = 0
  const ENTER_SUBMIT_COOLDOWN_MS = 600

  const submit = async (opts?: { action?: 'merge' | 'separate' }): Promise<void> => {
    if (submitting) return
    const name = input.value.trim()
    if (!name) {
      errEl.innerHTML = '<div class="alert alert-error">请输入想学的领域</div>'
      return
    }
    const scope = embeddedSignal()
    const isRetry = Boolean(opts?.action)
    if (!isRetry) {
      if (!tryStartDomainBuildJob(name)) {
        errEl.innerHTML = '<div class="alert alert-error">已有课程正在创建，请稍候或查看右上角进度</div>'
        return
      }
    }
    submitting = true
    btn.disabled = true
    btn.textContent = '创建中…'
    errEl.innerHTML = ''
    toastEl.innerHTML = ''
    await setHomeBuildLoading(container, true, '任务已创建…')
    let handoffToTree = false
    try {
      if (scope?.aborted) return
      const result = await buildDomain(name, {
        action: opts?.action,
        onJobAccepted: (jobId) => savePendingBuild({ jobId, topic: name }),
        onProgress: (status) => {
          applyServerBuildProgress(status)
          void setHomeBuildLoading(container, true, status.message || '正在创建课程…')
        },
      })
      if (scope?.aborted) return
      clearPendingBuild()
      if (result.status === 'related' && result.existingDomain) {
        await setHomeBuildLoading(container, false)
        if (scope?.aborted) return
        const choice = await showRelatedBuildConfirm({
          message: result.message,
          relation: result.relation,
          existingDomain: result.existingDomain,
          newCourseName: result.intent?.displayName ?? name,
        })
        if (scope?.aborted) return
        submitting = false
        btn.disabled = false
        btn.textContent = '开始学习'
        if (choice === 'merge') {
          await submit({ action: 'merge' })
          return
        }
        if (choice === 'separate') {
          await submit({ action: 'separate' })
          return
        }
        finishDomainBuildJobError('已取消建课', refreshLLMStatusAfterBusy)
        return
      }
      if (result.status !== 'ready' || !result.tree) {
        const msg = result.message ?? '无法加载学习路径'
        errEl.innerHTML = `<div class="alert alert-error">${escapeHtml(msg)}</div>`
        finishDomainBuildJobError(msg, refreshLLMStatusAfterBusy)
        return
      }
      if (result.message && !result.focusNodeKeys?.length) {
        toastEl.innerHTML = `<div class="alert alert-success">${escapeHtml(result.message)}</div>`
      }
      handoffToTree = true
      stashPrefetchTree(result.tree)
      stashAutoAuditHint(result.tree.domainId, result.autoAudit)
      finishDomainBuildJobSuccess(
        { domainId: result.tree.domainId, message: result.message },
        refreshLLMStatusAfterBusy
      )
      navigateToTree(result.tree.domainId, result, toastEl)
    } catch (e) {
      if (scope?.aborted) return
      clearPendingBuild()
      if (await tryRecoverFromQuotaError(e)) {
        finishDomainBuildJobError('已取消或已配置 Key', refreshLLMStatusAfterBusy)
        return
      }
      const msg = e instanceof ApiError ? e.message : '网络错误，请稍后重试'
      errEl.innerHTML = `<div class="alert alert-error">${escapeHtml(msg)}</div>`
      finishDomainBuildJobError(msg, refreshLLMStatusAfterBusy)
    } finally {
      if (!handoffToTree) {
        await setHomeBuildLoading(container, false)
      }
      submitting = false
      btn.disabled = false
      btn.textContent = '开始学习'
    }
  }

  btn.addEventListener('click', () => void submit())
  input.addEventListener('compositionstart', () => {
    composing = true
  })
  input.addEventListener('compositionend', () => {
    composing = false
  })
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    if (e.isComposing || composing) return
    e.preventDefault()
    const now = Date.now()
    if (now - lastEnterSubmitAt < ENTER_SUBMIT_COOLDOWN_MS) return
    lastEnterSubmitAt = now
    void submit()
  })
  input.focus()
}

async function loadPublicCatalog(el: HTMLElement, pageContainer: HTMLElement): Promise<void> {
  try {
    const domains = await getPublicDomains()
    if (domains.length === 0) {
      el.innerHTML = ''
      return
    }
    const preview = domains.slice(0, PUBLIC_CATALOG_PREVIEW)
    const moreLink =
      domains.length > PUBLIC_CATALOG_PREVIEW
        ? `<a href="#/catalog" class="section-more-link">查看全部内置课程 (${domains.length})</a>`
        : ''
    el.innerHTML = isEmbeddedApp() ? embeddedCatalog(domains) : `
      <section class="home-public-section home-public-section--compact">
        <div class="section-head section-head--row">
          <div>
            <h2 class="section-title section-title--soft">或者试试这些主题</h2>
            <p class="section-desc">不确定学什么时，可以从社区维护的路径起步。</p>
          </div>
          ${moreLink}
        </div>
        <div class="public-grid">${preview.map(renderPublicCard).join('')}</div>
      </section>
    `
    bindPublicDomainStarts(el, {
      errEl: pageContainer.querySelector<HTMLDivElement>('#home-error'),
      toastEl: pageContainer.querySelector<HTMLDivElement>('#home-toast'),
      pageContainer,
      input: pageContainer.querySelector<HTMLInputElement>('#domain-input'),
    })
  } catch {
    el.innerHTML = ''
  }
}

async function loadCloudChrome(container: HTMLElement): Promise<void> {
  const info = await fetchCloudInfo()
  if (!isCloudDeployment(info)) return

  const hero = container.querySelector<HTMLElement>('.page-hero')
  const titleEl = container.querySelector<HTMLElement>('.page-title')
  if (!hero || !titleEl) return

  const metaEl = document.createElement('div')
  metaEl.id = 'home-cloud-meta'
  metaEl.className = 'home-cloud-meta'

  const statsEl = document.createElement('span')
  statsEl.id = 'home-cloud-stats'
  statsEl.className = 'home-cloud-chip'
  statsEl.hidden = true

  const quotaEl = document.createElement('span')
  quotaEl.id = 'home-quota-bar'
  quotaEl.className = 'home-cloud-chip home-cloud-chip--quota'
  quotaEl.hidden = true

  metaEl.append(statsEl, quotaEl)
  hero.insertBefore(metaEl, titleEl)

  let hasMeta = false
  try {
    const stats = await fetchCloudStats()
    statsEl.hidden = false
    statsEl.innerHTML = `<strong>${stats.totalLearners}</strong> 人共学 · 7 日活跃 <strong>${stats.activeLast7Days}</strong>`
    hasMeta = true
  } catch {
    /* ignore */
  }
  try {
    const q = await fetchLLMQuota()
    if (!q.hasByok) {
      quotaEl.hidden = false
      quotaEl.innerHTML = `今日额度 消息 <strong>${q.remaining}</strong>/${q.limit} · 建课 <strong>${q.buildRemaining}</strong>/${q.buildLimit}`
      hasMeta = true
    }
  } catch {
    /* ignore */
  }
  if (!hasMeta) metaEl.remove()
}

function escapeHtml(s: string): string {
  const d = document.createElement('div')
  d.textContent = s
  return d.innerHTML
}
