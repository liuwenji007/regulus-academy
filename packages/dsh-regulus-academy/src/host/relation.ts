import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import type { DomainRow } from './academy.ts'

export function slugifyTopic(topic: string): string {
  return topic
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

export function topicRoot(slug: string): string {
  const value = slug.trim().toLowerCase()
  if (!value) return ''
  if (value === 'go' || value === 'golang' || value === 'go-language' || value.startsWith('go-')) {
    return 'go'
  }
  return value
}

export function skillParentSlug(assetsDir: string, slug: string): string {
  if (!slug) return ''
  try {
    const tree = parse(readFileSync(join(assetsDir, 'domains', slug, 'tree.yaml'), 'utf8')) as {
      parent_slug?: string
    }
    return String(tree.parent_slug ?? '').trim()
  } catch {
    return ''
  }
}

function parentOf(assetsDir: string, domain: Pick<DomainRow, 'slug' | 'parentSlug'>): string {
  return domain.parentSlug.trim() || skillParentSlug(assetsDir, domain.slug)
}

export function isSubtopicOf(
  assetsDir: string,
  narrow: Pick<DomainRow, 'slug' | 'parentSlug'>,
  broadSlug: string,
): boolean {
  const narrowSlug = narrow.slug.trim().toLowerCase()
  const broad = broadSlug.trim().toLowerCase()
  if (!narrowSlug || !broad || narrowSlug === broad) return false
  const broadRoot = topicRoot(broad)
  const narrowRoot = topicRoot(narrowSlug)
  if (broadRoot && narrowRoot && broadRoot !== narrowRoot) return false
  for (let current = narrowSlug; current; ) {
    const parent = (
      current === narrowSlug ? parentOf(assetsDir, narrow) : skillParentSlug(assetsDir, current)
    )
      .trim()
      .toLowerCase()
    if (parent === broad || parent === broadRoot) return true
    if (!parent || parent === current) break
    current = parent
  }
  const parent = parentOf(assetsDir, narrow)
  if (broadRoot && narrowRoot === broadRoot && parent) {
    if (broad === broadRoot || broad.includes(broadRoot)) return true
  }
  return false
}

export function findRelatedDomain(
  domains: DomainRow[],
  topic: string,
  assetsDir: string,
): DomainRow | undefined {
  const name = topic.trim()
  const slug = slugifyTopic(name)
  const broad = slug || topicRoot(name)
  if (!broad) return undefined
  return domains.find((domain) => {
    if (domain.name === name || (slug && domain.slug === slug)) return false
    return isSubtopicOf(assetsDir, domain, broad)
  })
}
