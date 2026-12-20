import React, { useEffect, useRef } from 'react'
import { mountRegulus, unmountRegulus } from '../../../../web/src/main.ts'
import { installApiProxy } from './proxy.ts'

async function currentLearnerId(): Promise<string> {
  try {
    const response = await fetch('/api/users/current')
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
    const restore = installApiProxy()
    let learner = ''
    let timer = 0
    const mount = async () => {
      unmountRegulus()
      root.replaceChildren()
      await mountRegulus(root)
      learner = await currentLearnerId()
    }
    void mount()
    timer = window.setInterval(() => {
      void currentLearnerId().then((next) => {
        if (next && learner && next !== learner) void mount()
        if (next) learner = next
      })
    }, 2000)
    return () => {
      window.clearInterval(timer)
      unmountRegulus()
      restore()
      root.replaceChildren()
    }
  }, [])
  return <div ref={ref} className="ra-product" />
}
