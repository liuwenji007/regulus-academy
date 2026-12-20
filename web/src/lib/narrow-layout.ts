export function isNarrowLayout(opts: {
  embedded: boolean
  productWidth: number
  windowWidth: number
}): boolean {
  const width = opts.embedded ? opts.productWidth : opts.windowWidth
  return width > 0 && width <= 768
}
