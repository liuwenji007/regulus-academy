import { deleteDomain, regenerateDomain, getUserProgress, ApiError, type BuildDomainResult } from '../lib/api'
import { isEmbeddedApp } from '../lib/app-hash'
import { mountOverlay } from '../lib/overlay-host'
import { tryRecoverFromQuotaError } from '../lib/cloud'
import { setAppBusy, clearAppBusyIf } from '../lib/app-busy'

export type DomainConfirmAction = 'delete' | 'regenerate'

export type DomainConfirmResult =
  | { ok: false }
  | { ok: true; action: 'delete' }
  | { ok: true; action: 'regenerate'; result: BuildDomainResult }

export interface DomainConfirmOptions {
  domainId: string
  domainName: string
  action: DomainConfirmAction
  source?: string
}

export function removalLabel(source?: string): string {
  return removalCopy(source).title
}

function removalCopy(source?: string) {
  return isEmbeddedApp() && source === 'skill_pack' ? COPY.reset : COPY.delete
}

const COPY: Record<
  DomainConfirmAction | 'reset',
  {
    title: string
    description: string
    confirmLabel: string
    busyTitle: string
    busyHint: string
  }
> = {
  reset: {
    title: '重置学习进度',
    description: '将清空这门内置课程的学习进度、对话、错题和知识缺口，无法恢复。课程内容、笔记和术语卡会保留。',
    confirmLabel: '确认重置',
    busyTitle: '正在重置学习进度',
    busyHint: '请稍候…',
  },
  delete: {
    title: '移除课程',
    description: '将永久删除该课程的知识树、学习进度和全部聊天记录，且无法恢复。',
    confirmLabel: '确认移除',
    busyTitle: '正在移除课程',
    busyHint: '请稍候…',
  },
  regenerate: {
    title: '重新生成课程',
    description:
      '重建将按您当前的学习画像重新规划本主题的知识路径，节点结构与旧课可能不同。聊天记录会清空；仅「已掌握」且仍出现在新路径中的节点会尽力保留进度，学了一半的节点需重新学习。',
    confirmLabel: '确认重新生成',
    busyTitle: '正在重新生成课程',
    busyHint: 'AI 正在根据您当前的学习画像规划新知识树，通常需要 30 秒～2 分钟，请稍候',
  },
}

export function showDomainConfirm(options: DomainConfirmOptions): Promise<DomainConfirmResult> {
  const { domainId, domainName, action } = options
  const copy = action === 'delete' ? removalCopy(options.source) : COPY[action]

  return new Promise((resolve) => {
    const overlay = document.createElement('div')
    overlay.className = 'profile-overlay'
    const progressHintId = 'domain-action-progress-hint'
    overlay.innerHTML = `
      <div class="profile-modal card profile-delete-modal domain-action-modal" role="alertdialog" aria-labelledby="domain-action-title">
        <div class="domain-action-form">
          <h3 id="domain-action-title" class="profile-modal-title">${escapeHtml(copy.title)}</h3>
          <p class="profile-modal-sub">
            ${escapeHtml(copy.description)}
            <span id="${progressHintId}"></span>
            <br><br>
            课程：<strong>${escapeHtml(domainName)}</strong>
          </p>
          <div id="domain-action-error"></div>
          <label class="field-label" for="domain-action-confirm-name">
            请输入 <strong>${escapeHtml(domainName)}</strong> 以确认
          </label>
          <input class="input" id="domain-action-confirm-name" type="text" placeholder="输入课程名" autocomplete="off" />
          <div class="profile-delete-actions">
            <button type="button" class="btn btn-ghost" id="domain-action-cancel-btn">取消</button>
            <button type="button" class="btn ${action === 'delete' ? 'btn-danger' : 'btn-primary'}" id="domain-action-confirm-btn" disabled>${escapeHtml(copy.confirmLabel)}</button>
          </div>
        </div>
        <div class="domain-action-loading" hidden>
          <div class="spinner domain-action-spinner" aria-hidden="true"></div>
          <p class="domain-action-loading-title">${escapeHtml(copy.busyTitle)}</p>
          <p class="domain-action-loading-course">课程：${escapeHtml(domainName)}</p>
          <p class="domain-action-loading-hint">${escapeHtml(copy.busyHint)}</p>
        </div>
      </div>
    `
    mountOverlay(overlay)

    const modalEl = overlay.querySelector<HTMLElement>('.domain-action-modal')!
    const loadingEl = overlay.querySelector<HTMLElement>('.domain-action-loading')!
    const errEl = overlay.querySelector<HTMLDivElement>('#domain-action-error')!
    const confirmInput = overlay.querySelector<HTMLInputElement>('#domain-action-confirm-name')!
    const confirmBtn = overlay.querySelector<HTMLButtonElement>('#domain-action-confirm-btn')!
    const cancelBtn = overlay.querySelector<HTMLButtonElement>('#domain-action-cancel-btn')!

    let busy = false

    const dismiss = (result: DomainConfirmResult) => {
      overlay.remove()
      resolve(result)
    }

    const syncConfirmBtn = () => {
      if (busy) return
      confirmBtn.disabled = confirmInput.value.trim() !== domainName
    }

    const setBusy = (next: boolean) => {
      busy = next
      modalEl.classList.toggle('is-busy', next)
      loadingEl.hidden = !next
      confirmInput.disabled = next
      cancelBtn.disabled = next
      confirmBtn.disabled = next
      if (next) {
        overlay.setAttribute('aria-busy', 'true')
      } else {
        overlay.removeAttribute('aria-busy')
        syncConfirmBtn()
      }
    }

    confirmInput.addEventListener('input', syncConfirmBtn)
    cancelBtn.addEventListener('click', () => {
      if (busy) return
      dismiss({ ok: false })
    })
    overlay.addEventListener('click', (e) => {
      if (busy) return
      if (e.target === overlay) dismiss({ ok: false })
    })

    confirmBtn.addEventListener('click', () => {
      void (async () => {
        setBusy(true)
        errEl.innerHTML = ''
        if (action === 'regenerate') setAppBusy(true, 'build')
        try {
          const confirmName = confirmInput.value.trim()
          if (action === 'delete') {
            await deleteDomain(domainId, confirmName)
            dismiss({ ok: true, action: 'delete' })
            return
          }
          const result = await regenerateDomain(domainId, confirmName)
          if (result.status !== 'ready' || !result.tree) {
            throw new ApiError(result.message ?? '重新生成失败')
          }
          // busy 保持到 handleDomainRegenerate → 课程树 renderTree 完成后再清除
          dismiss({ ok: true, action: 'regenerate', result })
        } catch (e) {
          clearAppBusyIf('build')
          setBusy(false)
          if (await tryRecoverFromQuotaError(e)) {
            errEl.innerHTML = ''
            return
          }
          errEl.innerHTML = `<div class="alert alert-error">${escapeHtml(e instanceof ApiError ? e.message : '操作失败，请重试')}</div>`
        }
      })()
    })

    confirmInput.focus()

    if (action === 'regenerate') {
      const hintEl = overlay.querySelector<HTMLSpanElement>(`#${progressHintId}`)
      void getUserProgress(domainId)
        .then((list) => {
          const n = list.filter((p) => p.status === 'completed').length
          if (!hintEl || n <= 0) return
          hintEl.innerHTML = `<br><br>当前已掌握 <strong>${n}</strong> 个节点。重建后仅仍在新路径中的节点可保留进度，不保证全部迁移。`
        })
        .catch(() => {})
    }
  })
}

function escapeHtml(s: string): string {
  const d = document.createElement('div')
  d.textContent = s
  return d.innerHTML
}
