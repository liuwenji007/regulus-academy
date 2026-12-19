import React, { type ReactNode } from 'react'
import type { SessionSnapshot } from '../host/snapshot.ts'
import { ProductPage } from './ProductPage.tsx'
import { productCss } from './product-css.ts'
import { ProgressChip, RightTab } from './RightTab.tsx'
import { scopeProductCss } from './scope-css.ts'

const PLUGIN_ID = 'dsh-regulus-academy'
const KIND = 'regulus-academy'
const NS = 'regulus'

const zh: Record<string, string> = {
  'type.label': 'Regulus 学习',
  'nav.label': 'Regulus 学习',
  'guide.title': 'Regulus 学习',
  'guide.description': '在学习工作区里按节点讲练并点亮',
  'page.title': 'Regulus 学习',
  'page.workspace': '学习工作区：{path}',
  loading: '正在读取课程…',
  'onboarding.title': '选择学习工作区',
  'onboarding.body': '课程会话会归到这个目录下，和日常对话分开。目录不存在时会创建。',
  'onboarding.path': '工作区目录',
  'onboarding.submit': '使用这个目录',
  'onboarding.failed': '没能创建工作区',
  'action.learn': '开始学习',
  'action.review': '再学一遍',
  'status.new': '未学',
  'status.in_progress': '进行中',
  'status.completed': '已点亮',
  'status.locked': '未解锁',
  'prompt.learn':
    '请用 regulus_open_node 打开课程 {slug} 的节点 {key}（{title}），然后按工具返回的讲解要求带我学。不要自己宣布点亮。',
  'side.empty': '当前对话还没有学习节点。从左侧课程页开始。',
  'side.phase': '阶段',
  'phase.explain': '讲解',
  'phase.exercise': '练习',
  'phase.review': '巩固',
  'phase.completed': '已点亮',
  'chip.open': '打开学习进度',
}

const en: Record<string, string> = {
  'type.label': 'Regulus',
  'nav.label': 'Regulus',
  'guide.title': 'Regulus learning',
  'guide.description': 'Practice one node at a time in a learning workspace',
  'page.title': 'Regulus learning',
  'page.workspace': 'Workspace: {path}',
  loading: 'Loading courses…',
  'onboarding.title': 'Choose a learning workspace',
  'onboarding.body':
    'Lesson sessions stay in this directory, apart from other chats. It is created if missing.',
  'onboarding.path': 'Workspace directory',
  'onboarding.submit': 'Use this directory',
  'onboarding.failed': 'Could not create the workspace',
  'action.learn': 'Start',
  'action.review': 'Study again',
  'status.new': 'New',
  'status.in_progress': 'In progress',
  'status.completed': 'Lit',
  'status.locked': 'Locked',
  'prompt.learn':
    'Call regulus_open_node for course {slug} node {key} ({title}), then teach from the tool result. Do not declare the node complete yourself.',
  'side.empty': 'This conversation has no lesson yet. Start from the course page.',
  'side.phase': 'Phase',
  'phase.explain': 'Explain',
  'phase.exercise': 'Exercise',
  'phase.review': 'Review',
  'phase.completed': 'Lit',
  'chip.open': 'Open progress',
}

function fill(template: string, vars?: Record<string, string>): string {
  if (!vars) return template
  return template.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? '')
}

const STYLE = `
.ra-page,.ra-side,.ra-onboard{color:var(--dsw-alias-label-primary,#1f2329);font-size:13px;line-height:1.5}
.ra-page{height:100%;display:flex;flex-direction:column;gap:12px;padding:16px 18px;box-sizing:border-box}
.ra-page h1{margin:0;font-size:20px}
.ra-page header p,.ra-muted{color:var(--dsw-alias-label-secondary,#5f6672)}
.ra-layout{display:grid;grid-template-columns:220px 1fr;gap:16px;min-height:0;flex:1}
.ra-layout nav{display:flex;flex-direction:column;gap:6px;overflow:auto}
.ra-layout nav button,.ra-layout article button,.ra-onboard button,.ra-chip{border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28));background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;border-radius:10px;padding:8px 10px;cursor:pointer;text-align:left}
.ra-layout nav button.is-active{border-color:var(--dsw-alias-brand-primary,#4d6bfe)}
.ra-layout nav span,.ra-layout article span{display:block;color:var(--dsw-alias-label-tertiary,#8f959e);font-size:12px}
.ra-layout section{overflow:auto;display:flex;flex-direction:column;gap:8px}
.ra-layout article{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.16))}
.ra-layout article.completed b{color:var(--dsw-alias-brand-primary,#4d6bfe)}
.ra-onboard{display:flex;flex-direction:column;gap:10px;padding:24px;max-width:520px}
.ra-onboard input{height:36px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28));padding:0 10px;background:transparent;color:inherit}
.ra-error{color:var(--dsw-alias-state-danger-primary,#d14343)}
.ra-side{padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.ra-side pre{white-space:pre-wrap;margin:0}
.ra-chip{height:28px;border-radius:999px;padding:0 12px}
.ra-graph{width:100%;flex:1;min-height:420px;border-radius:12px;cursor:pointer}
.ra-lesson{height:100%;display:flex;flex-direction:column;gap:10px;padding:16px 18px;box-sizing:border-box}
.ra-lesson header{display:flex;gap:12px;align-items:center}
.ra-lesson h1{margin:0;font-size:18px}
.ra-transcript{flex:1;overflow:auto;display:flex;flex-direction:column;gap:8px}
.ra-transcript p{margin:0;white-space:pre-wrap;padding:8px 10px;border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff)}
.ra-transcript p.is-user{align-self:flex-end;max-width:80%}
.ra-lesson textarea{width:100%;box-sizing:border-box;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28));padding:8px;background:transparent;color:inherit}
.ra-actions{display:flex;gap:8px;margin-top:8px}
.ra-actions button,.ra-lesson header button{border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28));background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;border-radius:10px;padding:6px 10px;cursor:pointer}
`

interface ClientCtx {
  effect: (run: () => void) => void
  locale: {
    register: (ns: string, packs: Record<string, Record<string, string>>) => void
    bind: (ns: string) => (key: string) => string
  }
  sidebarRightTabs: { register: (definition: object) => () => void }
  sidebarRight: { openTab: (kind: string) => void }
  slots: {
    inject: (name: string, run: () => () => void) => () => void
    register: (definition: object, component?: (props: SlotProps) => ReactNode) => () => void
  }
  get?: (name: string) =>
    | {
        startSession?: (
          workspaceId: string | undefined,
          options?: { prompt?: string; whenDraftExists?: string },
        ) => void
      }
    | undefined
}

interface SlotProps {
  useProjection?: (key: string) => SessionSnapshot | null
  t?: (key: string) => string
}

function snapshotOf(props: SlotProps): SessionSnapshot | null {
  try {
    return props.useProjection?.(KIND) ?? null
  } catch {
    return null
  }
}

export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight']

export function apply(ctx: ClientCtx): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }))
  const bound = ctx.locale.bind(NS)
  const t = (key: string, vars?: Record<string, string>) =>
    fill(bound(key) === key ? (zh[key] ?? key) : bound(key), vars)
  const style = document.createElement('style')
  style.textContent = `${STYLE}\n${scopeProductCss(productCss)}\n.ra-product{height:100%;min-height:0;overflow:auto;background:var(--dsw-alias-bg-base,var(--bg));color:var(--dsw-alias-label-primary,var(--text))}.ra-product{--brand:var(--dsw-alias-brand-primary,#4d6bfe);--brand-hover:var(--dsw-alias-brand-primary,#4d6bfe);--text:var(--dsw-alias-label-primary,#1f2329);--text-bright:var(--dsw-alias-label-primary,#1f2329);--muted:var(--dsw-alias-label-secondary,#5f6672)}.ra-product .vis-network{outline:none}`
  document.head.append(style)
  ctx.effect(() => () => style.remove())

  ctx.effect(() =>
    ctx.sidebarRightTabs.register({
      id: PLUGIN_ID,
      kind: KIND,
      keepMounted: true,
      title: () => t('type.label'),
      guide: [
        {
          id: KIND,
          order: 60,
          title: () => t('guide.title'),
          description: () => t('guide.description'),
        },
      ],
    }),
  )
  ctx.effect(() =>
    ctx.slots.inject('sidebar.right.pane.tab', () =>
      ctx.slots.register(
        { name: 'sidebar.right.pane.tab', key: PLUGIN_ID, locale: NS },
        (props) => <RightTab t={t} snapshot={snapshotOf(props)} />,
      ),
    ),
  )
  ctx.effect(() =>
    ctx.slots.inject('conversation.composer.dock', () =>
      ctx.slots.register(
        {
          name: 'conversation.composer.dock',
          id: PLUGIN_ID,
          order: 50,
          locale: NS,
          inject: () => ({ onOpen: () => ctx.sidebarRight.openTab(KIND) }),
        },
        (props) => (
          <ProgressChip
            t={t}
            snapshot={snapshotOf(props)}
            onOpen={() => ctx.sidebarRight.openTab(KIND)}
          />
        ),
      ),
    ),
  )
  ctx.effect(() =>
    ctx.slots.inject('main', () =>
      ctx.slots.register({ name: 'main', key: PLUGIN_ID, locale: NS }, () => <ProductPage />),
    ),
  )
  ctx.effect(() =>
    ctx.slots.inject('sidebar.panellist', () =>
      ctx.slots.register(
        {
          name: 'sidebar.panellist',
          id: PLUGIN_ID,
          order: 20,
          locale: NS,
          label: () => t('nav.label'),
        },
        () => <span aria-hidden="true">R</span>,
      ),
    ),
  )
}
