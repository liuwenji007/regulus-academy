import React, { useEffect, useRef } from 'react'
import { setApiFetch } from '../../../../web/src/lib/api-fetch.ts'
import { mountRegulus, unmountRegulus } from '../../../../web/src/main.ts'
import { proxyFetch } from './proxy.ts'

setApiFetch(proxyFetch)

async function currentLearnerId(): Promise<string> {
  try {
    const response = await proxyFetch('/api/users/current')
    if (!response.ok) return ''
    const body = (await response.json()) as { id?: string }
    return body.id ?? ''
  } catch {
    return ''
  }
}

export function ProductPage() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = ref.current
    if (!root) return
    let disposed = false
    let learner = ''
    const mount = async () => {
      learner = ''
      unmountRegulus()
      root.replaceChildren()
      try {
        learner = await mountRegulus(root)
      } catch {
        if (disposed) return
        const retry = document.createElement('button')
        retry.className = 'btn btn-secondary'
        retry.textContent = '学习空间加载失败，点击重试'
        retry.onclick = mount
        root.replaceChildren(retry)
      }
    }
    void mount()
    let checking = false
    const timer = window.setInterval(() => {
      if (checking || !learner) return
      checking = true
      void currentLearnerId().then((next) => {
        checking = false
        if (!disposed && next && learner && next !== learner) void mount()
      })
    }, 2000)
    return () => {
      disposed = true
      window.clearInterval(timer)
      unmountRegulus()
      root.replaceChildren()
    }
  }, [])
  return <div ref={ref} className="ra-product" />
}
