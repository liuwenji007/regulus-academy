import React, { useEffect, useRef } from 'react'
import { mountRegulus, unmountRegulus } from '../../../../web/src/main.ts'
import { installApiProxy } from './proxy.ts'

export function ProductPage() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const restore = installApiProxy()
    void mountRegulus(root)
    return () => {
      unmountRegulus()
      restore()
      root.replaceChildren()
    }
  }, [])
  return <div ref={ref} className="ra-product" />
}
