import { isEmbeddedApp } from './app-hash'

export function overlayHost(): HTMLElement {
  if (isEmbeddedApp()) {
    return document.querySelector<HTMLElement>('.ra-product') ?? document.body
  }
  return document.body
}

export function mountOverlay(overlay: HTMLElement): void {
  overlayHost().appendChild(overlay)
}
