import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadCourses, nextNodeAfter, unmetRequireKeys } from '../src/host/course.ts'

const assets = resolve(dirname(fileURLToPath(import.meta.url)), '../assets')

describe('courses', () => {
  const courses = loadCourses(assets)

  it('loads the four built-in courses in layer order', () => {
    expect(courses.map((course) => course.slug).sort()).toEqual([
      'go-concurrency',
      'prompt-design',
      'python-quickstart',
      'rust-quickstart',
    ])
    const go = courses.find((course) => course.slug === 'go-concurrency')
    expect(go?.nodes[0]?.key).toBe('goroutine_basics')
    expect(go?.nodes.find((node) => node.key === 'channel')?.requires).toEqual(['waitgroup'])
    expect(
      go?.nodes.find((node) => node.key === 'channel')?.spec.coreConcepts.length,
    ).toBeGreaterThan(0)
  })

  it('walks the next unfinished node', () => {
    const nodes = [
      { key: 'a', title: 'A', layer: 'entry', layerLabel: '入门', requires: [], spec: blank('a') },
      { key: 'b', title: 'B', layer: 'entry', layerLabel: '入门', requires: [], spec: blank('b') },
      { key: 'c', title: 'C', layer: 'entry', layerLabel: '入门', requires: [], spec: blank('c') },
    ]
    expect(nextNodeAfter(nodes, 'a')?.key).toBe('b')
    expect(nextNodeAfter(nodes, 'a', new Set(['b']))?.key).toBe('c')
    expect(nextNodeAfter(nodes, 'a', new Set(['b', 'c']))).toBeUndefined()
    expect(unmetRequireKeys(['waitgroup'], new Set())).toEqual(['waitgroup'])
    expect(unmetRequireKeys(['waitgroup'], new Set(['waitgroup']))).toEqual([])
  })
})

function blank(key: string) {
  return {
    node: key,
    key,
    layer: 'entry',
    requires: [],
    coreConcepts: [],
    commonMistakes: [],
    boundaries: [],
    exerciseIdeas: [],
    gradingHints: [],
    teachingBeats: [],
  }
}
