import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'

export const LAYER_ORDER = ['entry', 'intermediate', 'advanced'] as const

export interface ConceptBeat {
  concept: string
  mustTeach: string[]
  contextType?: string
  firstExerciseLevel?: string
}

export interface NodeSpec {
  node: string
  key: string
  layer: string
  requires: string[]
  coreConcepts: string[]
  commonMistakes: string[]
  boundaries: string[]
  exerciseIdeas: string[]
  gradingHints: string[]
  teachingBeats: ConceptBeat[]
  firstExerciseLevel?: string
  domainKind?: string
}

export interface CourseNode {
  key: string
  title: string
  layer: string
  layerLabel: string
  requires: string[]
  spec: NodeSpec
}

export interface Course {
  slug: string
  title: string
  description: string
  parentSlug?: string
  derivationKeywords?: string[]
  jumpLabel?: string
  nodes: CourseNode[]
}

interface TreeFile {
  domain?: string
  slug?: string
  parent_slug?: string
  description?: string
  derivation?: {
    parent_anchor_keywords?: string[]
    jump_label?: string
  }
  layers?: Record<
    string,
    {
      label?: string
      nodes?: { key?: string; title?: string; requires?: string[] }[]
    }
  >
}

interface NodeFile {
  node?: string
  key?: string
  layer?: string
  requires?: string[]
  core_concepts?: string[]
  common_mistakes?: string[]
  boundaries?: string[]
  exercise_ideas?: string[]
  grading_hints?: string[]
  teaching_beats?: {
    concept?: string
    must_teach?: string[]
    context_type?: string
    first_exercise_level?: string
  }[]
  first_exercise_level?: string
  domain_kind?: string
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => String(item).trim()).filter((item) => item !== '')
}

export function requiresApplyExercise(layer: string): boolean {
  const key = layer.trim().toLowerCase()
  return key !== '入门' && key !== 'entry'
}

export function unmetRequireKeys(requires: string[], completed: ReadonlySet<string>): string[] {
  return requires.filter((key) => !completed.has(key))
}

export function nextNodeAfter(
  nodes: readonly CourseNode[],
  nodeKey: string,
  skipCompleted?: ReadonlySet<string>,
): CourseNode | undefined {
  const index = nodes.findIndex((node) => node.key === nodeKey)
  if (index < 0) return undefined
  for (const node of nodes.slice(index + 1)) {
    if (skipCompleted?.has(node.key)) continue
    return node
  }
  return undefined
}

export function loadCourses(assetsDir: string): Course[] {
  const root = join(assetsDir, 'domains')
  const courses: Course[] = []
  for (const slug of readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()) {
    const tree = parse(readFileSync(join(root, slug, 'tree.yaml'), 'utf8')) as TreeFile
    const specs = new Map<string, NodeSpec>()
    const nodesDir = join(root, slug, 'nodes')
    for (const file of readdirSync(nodesDir).filter((name) => name.endsWith('.yaml'))) {
      const raw = parse(readFileSync(join(nodesDir, file), 'utf8')) as NodeFile
      const key = (raw.key ?? file.replace(/\.yaml$/, '')).trim()
      specs.set(key, {
        node: (raw.node ?? key).trim(),
        key,
        layer: (raw.layer ?? '').trim(),
        requires: strings(raw.requires),
        coreConcepts: strings(raw.core_concepts),
        commonMistakes: strings(raw.common_mistakes),
        boundaries: strings(raw.boundaries),
        exerciseIdeas: strings(raw.exercise_ideas),
        gradingHints: strings(raw.grading_hints),
        firstExerciseLevel: raw.first_exercise_level,
        domainKind: raw.domain_kind,
        teachingBeats: (raw.teaching_beats ?? []).map((beat) => ({
          concept: (beat.concept ?? '').trim(),
          mustTeach: strings(beat.must_teach),
          contextType: beat.context_type,
          firstExerciseLevel: beat.first_exercise_level,
        })),
      })
    }
    const nodes: CourseNode[] = []
    for (const layerKey of LAYER_ORDER) {
      const layer = tree.layers?.[layerKey]
      if (!layer) continue
      for (const item of layer.nodes ?? []) {
        const key = (item.key ?? '').trim()
        if (!key) continue
        const spec = specs.get(key)
        const requires = spec?.requires.length ? spec.requires : strings(item.requires)
        nodes.push({
          key,
          title: (item.title ?? spec?.node ?? key).trim(),
          layer: layerKey,
          layerLabel: (layer.label ?? layerKey).trim(),
          requires,
          spec: spec ?? {
            node: key,
            key,
            layer: layerKey,
            requires,
            coreConcepts: [],
            commonMistakes: [],
            boundaries: [],
            exerciseIdeas: [],
            gradingHints: [],
            teachingBeats: [],
          },
        })
      }
    }
    courses.push({
      slug: (tree.slug ?? slug).trim(),
      title: (tree.domain ?? slug).trim(),
      description: (tree.description ?? '').trim(),
      parentSlug: (tree.parent_slug ?? '').trim(),
      derivationKeywords: strings(tree.derivation?.parent_anchor_keywords),
      jumpLabel: (tree.derivation?.jump_label ?? '').trim(),
      nodes,
    })
  }
  return courses
}

export function courseBySlug(courses: readonly Course[], slug: string): Course | undefined {
  return courses.find((course) => course.slug === slug)
}
