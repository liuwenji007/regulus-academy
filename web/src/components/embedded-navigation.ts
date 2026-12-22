import { iconHome, iconCourses, iconGraph, iconAssistant } from '../lib/icons'
import type { NavKey } from './sidebar'

const destinations = [
  ['home', '#/', '开始学习', iconHome],
  ['courses', '#/courses', '我的课程', iconCourses],
  ['graph', '#/graph', '知识图谱', iconGraph],
  ['assistant', '#/assistant', '行动助手', iconAssistant],
] as const

export function embeddedNavigation(): string {
  return `<nav class="ra-nav" aria-label="学习导航">
    ${destinations.map(([key, href, label, icon]) =>
      `<a data-nav="${key}" href="${href}" title="${label}">${icon()}<span>${label}</span></a>`
    ).join('')}
  </nav>`
}

export function syncEmbeddedNavigation(shell: HTMLElement, active: NavKey): void {
  const key = active === 'tree' || active === 'coach' ? 'courses' : active
  shell.querySelectorAll<HTMLElement>('.ra-nav [data-nav]').forEach(link => {
    if (link.dataset.nav === key) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  })
}
