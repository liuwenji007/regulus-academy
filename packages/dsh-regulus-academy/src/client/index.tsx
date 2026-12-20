import React, { type ReactNode } from 'react'
import { ProductPage } from './ProductPage.tsx'
import { productCss } from './product-css.ts'
import { scopeProductCss } from './scope-css.ts'

const PLUGIN_ID = 'dsh-regulus-academy'
const NS = 'regulus'

const zh: Record<string, string> = {
  'nav.label': 'Regulus 学习',
}

const en: Record<string, string> = {
  'nav.label': 'Regulus',
}

interface ClientCtx {
  effect: (run: () => void) => void
  locale: {
    register: (ns: string, packs: Record<string, Record<string, string>>) => void
    bind: (ns: string) => (key: string) => string
  }
  slots: {
    inject: (name: string, run: () => () => void) => () => void
    register: (definition: object, component?: (props: SlotProps) => ReactNode) => () => void
  }
}

interface SlotProps {
  t?: (key: string) => string
}

export const inject = ['slots', 'locale']

export function apply(ctx: ClientCtx): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }))
  const bound = ctx.locale.bind(NS)
  const t = (key: string) => (bound(key) === key ? (zh[key] ?? key) : bound(key))
  const style = document.createElement('style')
  style.textContent = `${scopeProductCss(productCss)}
.ra-product{position:relative;height:100%;min-height:0;overflow:hidden;container-type:inline-size;background:var(--dsw-alias-bg-base,var(--bg));color:var(--dsw-alias-label-primary,var(--text));font-family:var(--dsw-alias-font-family,var(--font-body))}
.ra-product .app-shell{height:100%}
.ra-product{--bg:var(--dsw-alias-bg-base,#f7f3eb);--sidebar-bg:var(--dsw-alias-bg-layer-1,#fffcf7);--surface:var(--dsw-alias-bg-layer-1,#fff);--surface-raised:var(--dsw-alias-bg-layer-1,#fff);--surface-elevated:var(--dsw-alias-bg-layer-2,#fff);--surface-hover:var(--dsw-alias-bg-layer-2,#f5f0e6);--border:var(--dsw-alias-border-l1,rgba(28,25,23,.08));--border-strong:var(--dsw-alias-border-l2,rgba(28,25,23,.14));--brand:var(--dsw-alias-brand-primary,#4d6bfe);--brand-hover:var(--dsw-alias-brand-primary,#4d6bfe);--text:var(--dsw-alias-label-primary,#1f2329);--text-bright:var(--dsw-alias-label-primary,#1f2329);--muted:var(--dsw-alias-label-secondary,#5f6672);--font-display:var(--dsw-alias-font-family,var(--font-display));--font-body:var(--dsw-alias-font-family,var(--font-body))}
.ra-product .vis-network{outline:none}
.ra-product .profile-overlay,.ra-product .tree-session-overlay,.ra-product .aside-selection-bubble,.ra-product .build-job-notification-host,.ra-product .sidebar,.ra-product .sidebar-backdrop{position:absolute}
.ra-product.has-tree-session-overlay{overflow:hidden}
.ra-product.ra-narrow #sidebar-slot,.ra-product.ra-narrow .app-shell.sidebar-open #sidebar-slot{width:0;overflow:visible}
.ra-product.ra-narrow .sidebar{position:absolute;left:0;top:0;bottom:0;z-index:50;transform:translateX(-100%);transition:transform 220ms ease;box-shadow:var(--shadow-md)}
.ra-product.ra-narrow .app-shell.sidebar-open .sidebar{transform:translateX(0)}
.ra-product.ra-narrow .sidebar-backdrop{position:absolute}`
  document.head.append(style)
  ctx.effect(() => () => style.remove())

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
