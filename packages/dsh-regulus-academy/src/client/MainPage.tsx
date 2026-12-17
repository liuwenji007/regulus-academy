import React, { useEffect, useState } from 'react'
import { type Catalog, type CatalogNode, loadCatalog } from './api.ts'
import { Onboarding } from './Onboarding.tsx'

export function MainPage(props: {
  t: (key: string, vars?: Record<string, string>) => string
  home: string
  startSession: (workspaceId: string, prompt: string) => void
}) {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [error, setError] = useState('')
  const [slug, setSlug] = useState('')
  useEffect(() => {
    void loadCatalog()
      .then(setCatalog)
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'failed'))
  }, [])
  if (!catalog) return <p className="ra-muted">{error || props.t('loading')}</p>
  if (!catalog.workspaceId) {
    return (
      <Onboarding
        t={(key) => (key === 'home' ? props.home : props.t(key))}
        onReady={(next) => setCatalog(next)}
      />
    )
  }
  const course = catalog.courses.find((item) => item.slug === slug) ?? catalog.courses[0]
  const learn = (node: CatalogNode) => {
    const prompt = props.t('prompt.learn', { title: node.title, slug: course.slug, key: node.key })
    props.startSession(catalog.workspaceId, prompt)
  }
  return (
    <div className="ra-page">
      <header>
        <h1>{props.t('page.title')}</h1>
        <p>{props.t('page.workspace', { path: catalog.workspacePath })}</p>
      </header>
      <div className="ra-layout">
        <nav>
          {catalog.courses.map((item) => (
            <button
              key={item.slug}
              type="button"
              className={item.slug === course?.slug ? 'is-active' : ''}
              onClick={() => setSlug(item.slug)}
            >
              <b>{item.title}</b>
              <span>
                {item.completed}/{item.total}
              </span>
            </button>
          ))}
        </nav>
        <section>
          {course ? <h2>{course.title}</h2> : null}
          <p>{course?.description}</p>
          {course?.nodes.map((node) => (
            <article key={node.key} className={node.status}>
              <div>
                <b>{node.title}</b>
                <span>
                  {node.layerLabel} · {props.t(`status.${node.locked ? 'locked' : node.status}`)}
                </span>
              </div>
              <button type="button" disabled={node.locked} onClick={() => learn(node)}>
                {node.status === 'completed' ? props.t('action.review') : props.t('action.learn')}
              </button>
            </article>
          ))}
        </section>
      </div>
    </div>
  )
}
