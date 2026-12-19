import { stringify } from 'yaml'
import type { Academy, DomainRow } from './academy.ts'

export function domainPackFiles(domain: DomainRow) {
  const tree = {
    domain: domain.tree.domainName,
    slug: domain.slug,
    parent_slug: domain.parentSlug,
    version: domain.treeVersion,
    description: domain.description,
    modules: domain.tree.modules,
    layers: Object.fromEntries(
      domain.tree.layers.map((layer) => [
        layer.key,
        {
          label: layer.label,
          time: layer.time,
          goal: layer.goal,
          nodes: layer.nodes.map((node) => ({ key: node.key, title: node.title })),
        },
      ]),
    ),
  }
  const files = [{ name: 'tree.yaml', data: stringify(tree) }]
  for (const layer of domain.tree.layers) {
    for (const node of layer.nodes) {
      const spec = domain.nodes[node.key]
      if (!spec) continue
      files.push({
        name: `nodes/${node.key}.yaml`,
        data: stringify({
          node: spec.node || node.title,
          key: spec.key || node.key,
          layer: spec.layer || layer.key,
          requires: spec.requires ?? node.requires ?? [],
          core_concepts: spec.coreConcepts ?? [],
          common_mistakes: spec.commonMistakes ?? [],
          boundaries: spec.boundaries ?? [],
          exercise_ideas: spec.exerciseIdeas ?? [],
          grading_hints: spec.gradingHints ?? [],
        }),
      })
    }
  }
  return files
}

function sanitizeFileBase(title: string): string {
  const cleaned = title.trim().replace(/[\\/:*?"<>|]/g, '-')
  return cleaned || 'note'
}

function masteryIcon(mastery: number, status: string): string {
  if (status === 'completed' && mastery >= 0.8) return '✅'
  if (mastery >= 0.4 || status === 'completed') return '🔄'
  return '⬜'
}

export function vaultFiles(academy: Academy, userId: string, domain: DomainRow) {
  const today = new Date().toISOString().slice(0, 10)
  const progress = new Map(
    academy.progress(userId, domain.id).map((row) => [row.nodeKey, row] as const),
  )
  const notes = new Map(academy.notes(userId, domain.id).map((row) => [row.nodeKey, row.contentMd]))
  const mistakes = new Map(
    academy.mistakes(userId, domain.id).map((row) => [row.nodeKey, row.concepts]),
  )
  const used = new Map<string, string>()
  const index = new Map<string, { title: string; fileBase: string; module: string }>()
  for (const layer of domain.tree.layers) {
    for (const node of layer.nodes) {
      const spec = domain.nodes[node.key]
      const title = spec?.node?.trim() || node.title.trim() || node.key
      let fileBase = sanitizeFileBase(title)
      if (used.has(fileBase) && used.get(fileBase) !== node.key) {
        fileBase = sanitizeFileBase(`${title} (${node.key})`)
      }
      used.set(fileBase, node.key)
      const module =
        domain.tree.modules?.find((item) => item.nodes.includes(node.key))?.label ?? layer.label
      index.set(node.key, { title, fileBase, module })
    }
  }
  const dir = `${domain.name}/`
  const files: { name: string; data: string }[] = []
  for (const layer of domain.tree.layers) {
    for (const node of layer.nodes) {
      const meta = index.get(node.key)
      if (!meta) continue
      const row = progress.get(node.key)
      const status = row?.status || 'pending'
      const mastery = row?.mastery ?? 0
      const note = notes.get(node.key) ?? ''
      const pits = mistakes.get(node.key) ?? []
      const spec = domain.nodes[node.key]
      let md = '---\n'
      md += `domain: ${JSON.stringify(domain.name)}\n`
      if (meta.module) md += `module: ${JSON.stringify(meta.module)}\n`
      md += `layer: ${JSON.stringify(layer.label)}\n`
      md += `node: ${JSON.stringify(node.key)}\n`
      md += `mastery: ${mastery.toFixed(2)}\n`
      md += `status: ${JSON.stringify(status)}\n`
      md += `updated: ${today}\n`
      if (meta.fileBase !== node.key) md += `aliases:\n  - ${JSON.stringify(node.key)}\n`
      md += `---\n\n# ${meta.title}\n\n`
      if (note) md += `${note}\n`
      else if (status === 'completed' || mastery > 0) {
        md += '## 关键概念\n\n'
        if (spec?.coreConcepts.length) {
          for (const concept of spec.coreConcepts) md += `- ${concept}\n`
        } else md += '_（笔记待生成）_\n'
        md += '\n'
        if (pits.length) {
          md += '## 踩过的坑\n\n'
          for (const pit of pits) md += `- ${pit}\n`
          md += '\n'
        }
      } else md += '_尚未学习_\n'
      files.push({ name: `${dir}${meta.fileBase}.md`, data: md })
    }
  }
  let moc = `---\ndomain: ${JSON.stringify(domain.name)}\ntype: MOC\nupdated: ${today}\n---\n\n# ${domain.name} — 学习地图\n\n`
  const modules =
    domain.tree.modules && domain.tree.modules.length
      ? domain.tree.modules
      : domain.tree.layers.map((layer, order) => ({
          key: layer.key,
          label: layer.label,
          goal: layer.goal,
          order: order + 1,
          nodes: layer.nodes.map((node) => node.key),
        }))
  for (const mod of modules) {
    moc += `## ${mod.label}\n\n`
    if (mod.goal) moc += `_${mod.goal}_\n\n`
    for (const key of mod.nodes) {
      const meta = index.get(key)
      if (!meta) continue
      const row = progress.get(key)
      moc += `- [[${meta.fileBase}]] ${masteryIcon(row?.mastery ?? 0, row?.status ?? '')}`
      if ((row?.mastery ?? 0) > 0) moc += ` 掌握度 ${Math.round((row?.mastery ?? 0) * 100)}%`
      else if (!row?.status) moc += ' 未开始'
      moc += '\n'
    }
    moc += '\n'
  }
  moc += '---\n\n掌握度图例：✅ ≥ 80%　🔄 40~79%　⬜ < 40% 或未开始\n'
  files.push({ name: `${dir}_MOC.md`, data: moc })
  return files
}
