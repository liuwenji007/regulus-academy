import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { packConstellations } from '../../../web/src/lib/constellation-packing.ts'
import { loadCourses } from '../src/host/course.ts'

const courses = loadCourses(resolve(dirname(fileURLToPath(import.meta.url)), '../assets'))

describe('constellation layout', () => {
  it('places a topic star for every built-in node', () => {
    const packed = packConstellations(
      courses.map((course) => ({
        domainId: course.slug,
        slug: course.slug,
        name: course.title,
        nodeTotal: course.nodes.length,
        completed: 0,
        tree: {
          domainId: course.slug,
          domainName: course.title,
          layers: ['entry', 'intermediate', 'advanced'].map((key) => ({
            key,
            label: key,
            time: '',
            goal: '',
            nodes: course.nodes
              .filter((node) => node.layer === key)
              .map((node) => ({ key: node.key, title: node.title, requires: node.requires })),
          })),
        },
      })),
      'chart',
    )
    expect(packed).toHaveLength(courses.length)
    for (const course of courses) {
      const layout = packed.find((item) => item.domainId === course.slug)?.layout
      const topics = new Set(
        (layout?.stars ?? [])
          .filter((star) => star.role === 'topic')
          .map((star) => star.id.slice(star.id.lastIndexOf(':') + 1)),
      )
      for (const node of course.nodes) expect(topics.has(node.key)).toBe(true)
    }
  })
})
