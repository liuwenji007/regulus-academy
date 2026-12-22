import React, { type ReactNode } from 'react'
import { setBrushAssets } from '../../../../web/src/lib/paper-brush.ts'
import { ProductPage } from './ProductPage.tsx'
import { brushes, embeddedCss, productCss } from './product-css.ts'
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
  setBrushAssets(brushes)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }))
  const bound = ctx.locale.bind(NS)
  const t = (key: string) => (bound(key) === key ? (zh[key] ?? key) : bound(key))
  const style = document.createElement('style')
  style.textContent = scopeProductCss(productCss) + embeddedCss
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
        () => (
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 10C9 8 6 7 2 7v12c4 0 7 1 10 3 3-2 6-3 10-3V7c-4 0-7 1-10 3v12" />
            <path
              d="m12 1 1.1 2.4L16 4.5l-2.9 1L12 8l-1.1-2.5-2.9-1 2.9-1.1Z"
              fill="currentColor"
              stroke="none"
            />
          </svg>
        ),
      ),
    ),
  )
}
