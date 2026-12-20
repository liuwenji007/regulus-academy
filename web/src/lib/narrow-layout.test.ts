import { describe, expect, it } from 'vitest'
import { isNarrowLayout } from './narrow-layout'

describe('isNarrowLayout', () => {
  it('uses the product pane width in embed mode', () => {
    expect(isNarrowLayout({ embedded: true, productWidth: 640, windowWidth: 1440 })).toBe(true)
    expect(isNarrowLayout({ embedded: true, productWidth: 960, windowWidth: 700 })).toBe(false)
  })

  it('uses the window width on the standalone site', () => {
    expect(isNarrowLayout({ embedded: false, productWidth: 960, windowWidth: 700 })).toBe(true)
    expect(isNarrowLayout({ embedded: false, productWidth: 640, windowWidth: 1440 })).toBe(false)
  })
})
