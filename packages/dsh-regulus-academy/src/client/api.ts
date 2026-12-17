export const API_ROUTE = 'api/regulus-academy'

export interface CatalogNode {
  key: string
  title: string
  layer: string
  layerLabel: string
  requires: string[]
  locked: boolean
  status: string
  concepts: string[]
}

export interface CatalogCourse {
  slug: string
  title: string
  description: string
  completed: number
  total: number
  nodes: CatalogNode[]
}

export interface Catalog {
  workspaceId: string
  workspacePath: string
  courses: CatalogCourse[]
}

export async function loadCatalog(): Promise<Catalog> {
  const response = await fetch(new URL(API_ROUTE, document.baseURI).href, {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`catalog ${response.status}`)
  return (await response.json()) as Catalog
}

export async function saveWorkspace(path: string): Promise<Catalog> {
  const response = await fetch(new URL(API_ROUTE, document.baseURI).href, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ type: 'workspace', path }),
  })
  const body = (await response.json()) as Catalog & { error?: string }
  if (!response.ok) throw new Error(body.error ?? `workspace ${response.status}`)
  return body
}
