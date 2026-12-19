import type { DomainRow, KnowledgeTree } from './academy.ts'
import { loadCourses } from './course.ts'
import { skillParentSlug, topicRoot } from './relation.ts'

export interface CourseLinks {
  parent?: { domainId: string; name: string; slug?: string }
  derivations?: {
    childDomainId: string
    childName: string
    childSlug?: string
    afterNodeKey?: string
    afterModuleKey?: string
    layerKey: string
    label: string
  }[]
}

function parentSlugOf(domain: DomainRow, assetsDir: string): string {
  return domain.parentSlug.trim() || skillParentSlug(assetsDir, domain.slug)
}

function isChildOfParentSlug(domain: DomainRow, want: string, wantRoot: string, assetsDir: string) {
  const parent = parentSlugOf(domain, assetsDir).toLowerCase()
  if (!parent) return false
  if (parent === want || parent === wantRoot) return true
  return topicRoot(parent) === wantRoot && parent !== want && parent !== wantRoot
}

function findParent(
  all: DomainRow[],
  childParentSlug: string,
  excludeId: string,
  assetsDir: string,
) {
  const want = childParentSlug.trim().toLowerCase()
  if (!want) return undefined
  const wantRoot = topicRoot(want)
  let family: DomainRow | undefined
  for (const domain of all) {
    if (domain.id === excludeId) continue
    const slug = domain.slug.trim().toLowerCase()
    if (!slug) continue
    if (slug === want) return domain
    if (!family && (slug === wantRoot || topicRoot(slug) === wantRoot)) {
      if (isChildOfParentSlug(domain, want, wantRoot, assetsDir)) continue
      family = domain
    }
  }
  return family
}

function keywordsFor(child: DomainRow, assetsDir: string): string[] {
  const pack = loadCourses(assetsDir).find((course) => course.slug === child.slug)
  if (pack?.derivationKeywords?.length) return pack.derivationKeywords
  const tokens = child.name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  return tokens
}

function jumpLabel(child: DomainRow, assetsDir: string): string {
  const pack = loadCourses(assetsDir).find((course) => course.slug === child.slug)
  return pack?.jumpLabel?.trim() || child.name.trim() || '专题衍生课程'
}

function matches(title: string, keywords: string[]): boolean {
  const hay = title.trim().toLowerCase()
  return keywords.some((keyword) => {
    const needle = keyword.trim().toLowerCase()
    return Boolean(needle) && hay.includes(needle)
  })
}

export function resolveCourseLinks(
  all: DomainRow[],
  current: DomainRow,
  assetsDir: string,
): CourseLinks {
  const links: CourseLinks = {}
  const parentSlug = parentSlugOf(current, assetsDir)
  if (parentSlug) {
    const parent = findParent(all, parentSlug, current.id, assetsDir)
    if (parent) {
      links.parent = { domainId: parent.id, name: parent.name, slug: parent.slug || undefined }
    }
  }
  if (parentSlug) return links
  const children = all.filter((domain) => {
    if (domain.id === current.id) return false
    const childParent = parentSlugOf(domain, assetsDir)
    if (!childParent) return false
    return findParent(all, childParent, '', assetsDir)?.id === current.id
  })
  const derivations: NonNullable<CourseLinks['derivations']> = []
  for (const child of children) {
    const keywords = keywordsFor(child, assetsDir)
    const label = jumpLabel(child, assetsDir)
    let afterNodeKey = ''
    let afterModuleKey = ''
    let layerKey = ''
    for (const mod of current.tree.modules ?? []) {
      if (matches(mod.label, keywords)) {
        afterModuleKey = mod.key
        layerKey = firstLayerForModule(current.tree, mod.nodes)
        break
      }
    }
    if (!afterModuleKey) {
      for (const layer of current.tree.layers) {
        for (const node of layer.nodes) {
          if (matches(node.title, keywords)) {
            afterNodeKey = node.key
            layerKey = layer.key
          }
        }
      }
    }
    if (!afterNodeKey && !afterModuleKey) continue
    derivations.push({
      childDomainId: child.id,
      childName: child.name,
      childSlug: child.slug || undefined,
      afterNodeKey: afterNodeKey || undefined,
      afterModuleKey: afterModuleKey || undefined,
      layerKey,
      label,
    })
  }
  if (derivations.length) links.derivations = derivations
  return links
}

function firstLayerForModule(tree: KnowledgeTree, nodeKeys: string[]): string {
  const want = new Set(nodeKeys.map((key) => key.trim()).filter(Boolean))
  for (const layer of tree.layers) {
    if (layer.nodes.some((node) => want.has(node.key))) return layer.key
  }
  return ''
}
