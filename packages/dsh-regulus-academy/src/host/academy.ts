import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { type Course, loadCourses } from './course.ts'
import { type AcademyDb, nowIso } from './db.ts'
import { findRelatedDomain } from './relation.ts'

export interface UserRow {
  id: string
  displayName: string
  profileSummary: string
  profileBackground: string
  profileGoal: string
  profilePreference: string
  onboardedAt: string | null
  createdAt: string
}

export interface TreeNode {
  key: string
  title: string
  requires?: string[]
}

export interface KnowledgeTree {
  domainId: string
  domainName: string
  layers: { key: string; label: string; time: string; goal: string; nodes: TreeNode[] }[]
  modules?: { key: string; label: string; goal?: string; order?: number; nodes: string[] }[]
}

export interface DomainRow {
  id: string
  userId: string
  name: string
  slug: string
  description: string
  tree: KnowledgeTree
  nodes: Record<string, Course['nodes'][number]['spec']>
  source: string
  field: string
  parentSlug: string
  treeVersion: number
  createdAt: string
}

export interface SessionRow {
  id: string
  userId: string
  domainId: string
  nodeKey: string
  status: string
  phase: string
  contextJson: string
  domainSlug: string
  createdAt: string
  updatedAt: string
}

export interface MessageRow {
  id: number
  sessionId: string
  role: string
  content: string
  createdAt: string
}

function userFrom(row: Record<string, unknown>): UserRow {
  return {
    id: String(row.id),
    displayName: String(row.display_name ?? ''),
    profileSummary: String(row.profile_summary ?? ''),
    profileBackground: String(row.profile_background ?? ''),
    profileGoal: String(row.profile_goal ?? ''),
    profilePreference: String(row.profile_preference ?? ''),
    onboardedAt: row.onboarded_at ? String(row.onboarded_at) : null,
    createdAt: String(row.created_at),
  }
}

export function publicUser(user: UserRow) {
  return {
    id: user.id,
    displayName: user.displayName,
    profileSummary: user.profileSummary || undefined,
    profileBackground: user.profileBackground || undefined,
    profileGoal: user.profileGoal || undefined,
    profilePreference: user.profilePreference || undefined,
    onboardedAt: user.onboardedAt || undefined,
    createdAt: user.createdAt,
  }
}

export class Academy {
  constructor(
    readonly db: AcademyDb,
    readonly assetsDir: string,
  ) {}

  listUsers(): UserRow[] {
    return this.db
      .all<Record<string, unknown>>('SELECT * FROM users ORDER BY created_at')
      .map(userFrom)
  }

  getUser(id: string): UserRow | undefined {
    const row = this.db.get<Record<string, unknown>>('SELECT * FROM users WHERE id = ?', [id])
    return row ? userFrom(row) : undefined
  }

  createUser(displayName: string): UserRow {
    const name = displayName.trim()
    if (!name) throw new Error('请填写名字')
    const id = randomUUID()
    return this.ensureUser(id, name)
  }

  ensureUser(id: string, displayName: string): UserRow {
    const existing = this.getUser(id)
    if (existing) {
      this.seedBuiltins(id)
      return existing
    }
    const name = displayName.trim() || '本地学习者'
    this.db.run('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)', [
      id,
      name,
      nowIso(),
    ])
    this.seedBuiltins(id)
    return this.getUser(id)!
  }

  deleteUser(id: string, confirmName: string): void {
    const user = this.getUser(id)
    if (!user) throw new Error('角色不存在')
    if (user.displayName !== confirmName.trim()) throw new Error('名字不一致')
    this.db.run('DELETE FROM users WHERE id = ?', [id])
  }

  markOnboarded(id: string): void {
    this.db.run('UPDATE users SET onboarded_at = ? WHERE id = ?', [nowIso(), id])
  }

  saveProfile(
    id: string,
    patch: {
      profileSummary?: string
      profileBackground?: string
      profileGoal?: string
      profilePreference?: string
    },
  ): void {
    const user = this.getUser(id)
    if (!user) throw new Error('角色不存在')
    this.db.run(
      `UPDATE users SET profile_summary = ?, profile_background = ?, profile_goal = ?, profile_preference = ? WHERE id = ?`,
      [
        patch.profileSummary ?? user.profileSummary,
        patch.profileBackground ?? user.profileBackground,
        patch.profileGoal ?? user.profileGoal,
        patch.profilePreference ?? user.profilePreference,
        id,
      ],
    )
  }

  seedBuiltins(userId: string): void {
    const courses = loadCourses(this.assetsDir)
    for (const course of courses) {
      const exists = this.db.get<{ id: string }>(
        'SELECT id FROM domains WHERE user_id = ? AND slug = ?',
        [userId, course.slug],
      )
      if (exists) {
        if (course.parentSlug) {
          this.db.run(`UPDATE domains SET parent_slug = ? WHERE id = ? AND parent_slug = ''`, [
            course.parentSlug,
            exists.id,
          ])
        }
        continue
      }
      this.insertCourse(userId, course, 'skill_pack')
    }
  }

  insertCourse(userId: string, course: Course, source: string, field = ''): DomainRow {
    const id = randomUUID()
    const tree = treeFromCourse(this.assetsDir, id, course)
    const nodes = Object.fromEntries(course.nodes.map((node) => [node.key, node.spec]))
    const created = nowIso()
    this.db.run(
      `INSERT INTO domains (id, user_id, name, slug, description, tree_json, nodes_json, source, field, parent_slug, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        userId,
        course.title,
        course.slug,
        course.description,
        JSON.stringify(tree),
        JSON.stringify(nodes),
        source,
        field,
        course.parentSlug ?? '',
        created,
      ],
    )
    return this.getDomain(userId, id)!
  }

  listDomains(userId: string): DomainRow[] {
    return this.db
      .all<Record<string, unknown>>('SELECT * FROM domains WHERE user_id = ? ORDER BY created_at', [
        userId,
      ])
      .map(domainFrom)
  }

  getDomain(userId: string, id: string): DomainRow | undefined {
    const row = this.db.get<Record<string, unknown>>(
      'SELECT * FROM domains WHERE user_id = ? AND (id = ? OR slug = ?)',
      [userId, id, id],
    )
    return row ? domainFrom(row) : undefined
  }

  removeCourse(userId: string, domain: DomainRow): void {
    const params = [userId, domain.id]
    const reset = domain.source === 'skill_pack'
    this.db.sql.exec('BEGIN')
    try {
      this.db.run(
        'DELETE FROM session_messages WHERE session_id IN (SELECT id FROM sessions WHERE user_id = ? AND domain_id = ?)',
        params,
      )
      const tables = [
        'sessions',
        'user_progress',
        'mistakes',
        'aside_messages',
        'user_domain_access',
        'knowledge_gaps',
      ]
      if (!reset) {
        tables.push(
          'node_notes',
          'term_cards',
          'domain_sources',
          'user_domain_profiles',
          'domain_build_jobs',
        )
        this.db.run(
          "UPDATE knowledge_gaps SET matched_domain_id = '', matched_node_key = '' WHERE user_id = ? AND matched_domain_id = ?",
          params,
        )
      }
      for (const table of tables) {
        this.db.run(`DELETE FROM ${table} WHERE user_id = ? AND domain_id = ?`, params)
      }
      if (!reset) this.deleteDomain(userId, domain.id)
      this.db.sql.exec('COMMIT')
    } catch (error) {
      this.db.sql.exec('ROLLBACK')
      throw error
    }
  }

  deleteDomain(userId: string, id: string): void {
    this.db.run('DELETE FROM domains WHERE user_id = ? AND id = ?', [userId, id])
  }

  updateDomain(
    userId: string,
    id: string,
    patch: {
      name?: string
      description?: string
      tree?: KnowledgeTree
      nodes?: DomainRow['nodes']
    },
  ): DomainRow {
    const current = this.getDomain(userId, id)
    if (!current) throw new Error('课程不存在')
    const tree = patch.tree ?? current.tree
    const nodes = patch.nodes ?? current.nodes
    this.db.run(
      `UPDATE domains SET name = ?, description = ?, tree_json = ?, nodes_json = ?, tree_version = tree_version + 1 WHERE user_id = ? AND id = ?`,
      [
        patch.name ?? current.name,
        patch.description ?? current.description,
        JSON.stringify(tree),
        JSON.stringify(nodes),
        userId,
        current.id,
      ],
    )
    return this.getDomain(userId, current.id)!
  }

  findRelated(userId: string, topic: string): DomainRow | undefined {
    return findRelatedDomain(this.listDomains(userId), topic, this.assetsDir)
  }

  setField(userId: string, id: string, field: string): void {
    this.db.run('UPDATE domains SET field = ?, field_source = ? WHERE user_id = ? AND id = ?', [
      field,
      'user',
      userId,
      id,
    ])
  }

  progress(userId: string, domainId: string) {
    return this.db
      .all<Record<string, unknown>>(
        'SELECT * FROM user_progress WHERE user_id = ? AND domain_id = ?',
        [userId, domainId],
      )
      .map((row) => ({
        userId: String(row.user_id),
        domainId: String(row.domain_id),
        nodeKey: String(row.node_key),
        layer: String(row.layer),
        status: String(row.status),
        mastery: Number(row.mastery ?? 0),
      }))
  }

  upsertProgress(
    userId: string,
    domainId: string,
    nodeKey: string,
    layer: string,
    status: string,
    mastery = 0,
  ): void {
    this.db.run(
      `INSERT INTO user_progress (user_id, domain_id, node_key, layer, status, mastery, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, domain_id, node_key) DO UPDATE SET
         status = excluded.status, mastery = excluded.mastery, updated_at = excluded.updated_at, layer = excluded.layer`,
      [userId, domainId, nodeKey, layer, status, mastery, nowIso()],
    )
  }

  addMistake(userId: string, domainId: string, nodeKey: string, concept: string): void {
    const text = concept.trim()
    if (!text) return
    const existing = this.db.get<{ id: number }>(
      'SELECT id FROM mistakes WHERE user_id = ? AND domain_id = ? AND node_key = ? AND concept = ?',
      [userId, domainId, nodeKey, text],
    )
    if (existing) {
      this.db.run(
        'UPDATE mistakes SET wrong_count = wrong_count + 1, last_wrong = ? WHERE id = ?',
        [nowIso(), existing.id],
      )
      return
    }
    this.db.run(
      `INSERT INTO mistakes (user_id, domain_id, node_key, concept, wrong_count, last_wrong)
       VALUES (?, ?, ?, ?, 1, ?)`,
      [userId, domainId, nodeKey, text, nowIso()],
    )
  }

  upsertGap(input: {
    userId: string
    domainId: string
    nodeKey: string
    concept: string
    source: string
    reason: string
    matchedDomainId?: string
    matchedNodeKey?: string
  }): void {
    const concept = input.concept.trim()
    if (!concept) return
    const stamp = nowIso()
    this.db.run(
      `INSERT INTO knowledge_gaps (user_id, domain_id, node_key, concept, source, reason, matched_domain_id, matched_node_key, last_hit_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, domain_id, concept, source) DO UPDATE SET
         hit_count = hit_count + 1,
         last_hit_at = excluded.last_hit_at,
         resolved_at = NULL,
         reason = excluded.reason,
         node_key = excluded.node_key,
         matched_domain_id = excluded.matched_domain_id,
         matched_node_key = excluded.matched_node_key`,
      [
        input.userId,
        input.domainId,
        input.nodeKey,
        concept,
        input.source,
        input.reason,
        input.matchedDomainId ?? '',
        input.matchedNodeKey ?? '',
        stamp,
        stamp,
      ],
    )
  }

  resolveGapsByNode(userId: string, domainId: string, nodeKey: string): void {
    this.db.run(
      `UPDATE knowledge_gaps SET resolved_at = ?
       WHERE user_id = ? AND resolved_at IS NULL AND matched_domain_id = ? AND matched_node_key = ?`,
      [nowIso(), userId, domainId, nodeKey],
    )
  }

  matchConceptToNode(userId: string, domainId: string, concept: string): string {
    const domain = this.getDomain(userId, domainId)
    if (!domain || !concept.trim()) return ''
    const needle = concept.trim().toLowerCase()
    let best = ''
    let score = 0
    for (const layer of domain.tree.layers) {
      for (const node of layer.nodes) {
        const spec = domain.nodes[node.key]
        let current = 0
        for (const item of spec?.coreConcepts ?? []) {
          if (item.toLowerCase().includes(needle) || needle.includes(item.toLowerCase()))
            current += 3
        }
        if (
          node.title.toLowerCase().includes(needle) ||
          needle.includes(node.title.toLowerCase())
        ) {
          current += 2
        }
        if (current > score) {
          score = current
          best = node.key
        }
      }
    }
    return best
  }

  mistakes(userId: string, domainId: string, nodeKey?: string) {
    const rows = nodeKey
      ? this.db.all<Record<string, unknown>>(
          'SELECT node_key, concept FROM mistakes WHERE user_id = ? AND domain_id = ? AND node_key = ?',
          [userId, domainId, nodeKey],
        )
      : this.db.all<Record<string, unknown>>(
          'SELECT node_key, concept FROM mistakes WHERE user_id = ? AND domain_id = ?',
          [userId, domainId],
        )
    const grouped = new Map<string, string[]>()
    for (const row of rows) {
      const key = String(row.node_key)
      const list = grouped.get(key) ?? []
      const concept = String(row.concept)
      if (!list.includes(concept)) list.push(concept)
      grouped.set(key, list)
    }
    return [...grouped.entries()].map(([key, concepts]) => ({ nodeKey: key, concepts }))
  }

  notes(userId: string, domainId: string, nodeKey?: string) {
    const rows = nodeKey
      ? this.db.all<Record<string, unknown>>(
          'SELECT node_key, content_md FROM node_notes WHERE user_id = ? AND domain_id = ? AND node_key = ?',
          [userId, domainId, nodeKey],
        )
      : this.db.all<Record<string, unknown>>(
          'SELECT node_key, content_md FROM node_notes WHERE user_id = ? AND domain_id = ?',
          [userId, domainId],
        )
    return rows.map((row) => ({ nodeKey: String(row.node_key), contentMd: String(row.content_md) }))
  }

  saveNote(userId: string, domainId: string, nodeKey: string, content: string): void {
    this.db.run(
      `INSERT INTO node_notes (user_id, domain_id, node_key, content_md, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, domain_id, node_key) DO UPDATE SET content_md = excluded.content_md, updated_at = excluded.updated_at`,
      [userId, domainId, nodeKey, content, nowIso()],
    )
  }

  touchAccess(userId: string, domainId: string, nodeKey: string): void {
    this.db.run(
      `INSERT INTO user_domain_access (user_id, domain_id, node_key, accessed_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, domain_id) DO UPDATE SET
         node_key = CASE WHEN excluded.node_key != '' THEN excluded.node_key ELSE user_domain_access.node_key END,
         accessed_at = excluded.accessed_at`,
      [userId, domainId, nodeKey, nowIso()],
    )
  }

  createSession(userId: string, domain: DomainRow, nodeKey: string): SessionRow {
    const id = randomUUID()
    const created = nowIso()
    this.db.run(
      `INSERT INTO sessions (id, user_id, domain_id, node_key, phase, domain_slug, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'explain', ?, ?, ?)`,
      [id, userId, domain.id, nodeKey, domain.slug, created, created],
    )
    return this.getSession(id)!
  }

  getSession(id: string): SessionRow | undefined {
    const row = this.db.get<Record<string, unknown>>('SELECT * FROM sessions WHERE id = ?', [id])
    return row ? sessionFrom(row) : undefined
  }

  activeSession(userId: string, domainId: string, nodeKey: string): SessionRow | undefined {
    const row = this.db.get<Record<string, unknown>>(
      `SELECT * FROM sessions WHERE user_id = ? AND domain_id = ? AND node_key = ? AND status = 'active'
       ORDER BY updated_at DESC LIMIT 1`,
      [userId, domainId, nodeKey],
    )
    return row ? sessionFrom(row) : undefined
  }

  saveSession(session: SessionRow): void {
    this.db.run(
      'UPDATE sessions SET phase = ?, context_json = ?, status = ?, updated_at = ? WHERE id = ?',
      [session.phase, session.contextJson, session.status, nowIso(), session.id],
    )
  }

  addMessage(sessionId: string, role: string, content: string): void {
    this.db.run(
      'INSERT INTO session_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)',
      [sessionId, role, content, nowIso()],
    )
    this.db.run('UPDATE sessions SET updated_at = ? WHERE id = ?', [nowIso(), sessionId])
  }

  replaceLastAssistant(sessionId: string, content: string): void {
    const last = this.messages(sessionId).at(-1)
    if (!last || last.role !== 'assistant') throw new Error('没有可更新的教练回复')
    this.db.run('UPDATE session_messages SET content = ? WHERE id = ?', [content, last.id])
    this.db.run('UPDATE sessions SET updated_at = ? WHERE id = ?', [nowIso(), sessionId])
  }

  messages(sessionId: string): MessageRow[] {
    return this.db
      .all<Record<string, unknown>>(
        'SELECT * FROM session_messages WHERE session_id = ? ORDER BY id',
        [sessionId],
      )
      .map((row) => ({
        id: Number(row.id),
        sessionId: String(row.session_id),
        role: String(row.role),
        content: String(row.content),
        createdAt: String(row.created_at),
      }))
  }

  lastStudiedSession(userId: string): SessionRow | undefined {
    const row = this.db.get<Record<string, unknown>>(
      'SELECT * FROM sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1',
      [userId],
    )
    return row ? sessionFrom(row) : undefined
  }

  latestSessionInDomain(userId: string, domainId: string): SessionRow | undefined {
    const row = this.db.get<Record<string, unknown>>(
      'SELECT * FROM sessions WHERE user_id = ? AND domain_id = ? ORDER BY updated_at DESC LIMIT 1',
      [userId, domainId],
    )
    return row ? sessionFrom(row) : undefined
  }

  latestSession(userId: string, domainId: string, nodeKey: string): SessionRow | undefined {
    const row = this.db.get<Record<string, unknown>>(
      `SELECT * FROM sessions WHERE user_id = ? AND domain_id = ? AND node_key = ?
       ORDER BY updated_at DESC LIMIT 1`,
      [userId, domainId, nodeKey],
    )
    return row ? sessionFrom(row) : undefined
  }

  createJob(userId: string, topic: string, goal: string, kind: string, domainId = ''): string {
    const id = randomUUID()
    const created = nowIso()
    this.db.run(
      `INSERT INTO domain_build_jobs (id, user_id, topic, goal, status, phase, message, job_kind, domain_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'running', 'queued', '正在处理', ?, ?, ?, ?)`,
      [id, userId, topic, goal, kind, domainId, created, created],
    )
    return id
  }

  updateJob(id: string, phase: string, message: string): void {
    this.db.run(
      'UPDATE domain_build_jobs SET phase = ?, message = ?, updated_at = ? WHERE id = ?',
      [phase, message, nowIso(), id],
    )
  }

  finishJob(id: string, result: unknown, message: string, domainId = ''): void {
    this.db.run(
      `UPDATE domain_build_jobs SET status = 'done', phase = 'done', message = ?, result_json = ?, domain_id = CASE WHEN ? != '' THEN ? ELSE domain_id END, updated_at = ? WHERE id = ?`,
      [message, JSON.stringify(result), domainId, domainId, nowIso(), id],
    )
  }

  migrateProgress(
    userId: string,
    fromId: string,
    toId: string,
    validKeys: ReadonlySet<string>,
  ): { kept: number; skipped: number } {
    let kept = 0
    let skipped = 0
    for (const row of this.progress(userId, fromId)) {
      if (row.status === 'completed') {
        if (validKeys.has(row.nodeKey)) {
          this.upsertProgress(userId, toId, row.nodeKey, row.layer, row.status, row.mastery)
          kept += 1
        } else skipped += 1
      } else if (validKeys.has(row.nodeKey)) {
        this.upsertProgress(userId, toId, row.nodeKey, row.layer, row.status, row.mastery)
      }
    }
    return { kept, skipped }
  }

  migrateSessions(
    userId: string,
    fromId: string,
    toId: string,
    slug: string,
    validKeys: ReadonlySet<string>,
  ): void {
    const rows = this.db.all<{ id: string; node_key: string }>(
      'SELECT id, node_key FROM sessions WHERE user_id = ? AND domain_id = ?',
      [userId, fromId],
    )
    for (const row of rows) {
      if (!validKeys.has(row.node_key)) continue
      this.db.run('UPDATE sessions SET domain_id = ?, domain_slug = ? WHERE id = ?', [
        toId,
        slug,
        row.id,
      ])
    }
  }

  dropMissingProgress(
    userId: string,
    domainId: string,
    validKeys: ReadonlySet<string>,
  ): {
    kept: number
    skipped: number
  } {
    let kept = 0
    let skipped = 0
    for (const row of this.progress(userId, domainId)) {
      if (validKeys.has(row.nodeKey)) {
        if (row.status === 'completed') kept += 1
        continue
      }
      if (row.status === 'completed') skipped += 1
      this.db.run(
        'DELETE FROM user_progress WHERE user_id = ? AND domain_id = ? AND node_key = ?',
        [userId, domainId, row.nodeKey],
      )
    }
    const sessions = this.db.all<{ id: string; node_key: string }>(
      'SELECT id, node_key FROM sessions WHERE user_id = ? AND domain_id = ?',
      [userId, domainId],
    )
    for (const session of sessions) {
      if (validKeys.has(session.node_key)) continue
      this.db.run('DELETE FROM session_messages WHERE session_id = ?', [session.id])
      this.db.run('DELETE FROM sessions WHERE id = ?', [session.id])
    }
    return { kept, skipped }
  }

  failJob(id: string, error: string): void {
    this.db.run(
      `UPDATE domain_build_jobs SET status = 'failed', error = ?, message = ?, updated_at = ? WHERE id = ?`,
      [error, error, nowIso(), id],
    )
  }

  getJob(userId: string, id: string): Record<string, unknown> | undefined {
    return this.db.get<Record<string, unknown>>(
      'SELECT * FROM domain_build_jobs WHERE id = ? AND user_id = ?',
      [id, userId],
    )
  }

  addSource(
    userId: string,
    domainId: string,
    kind: string,
    filename: string,
    url: string,
    text: string,
  ): void {
    this.db.run(
      `INSERT INTO domain_sources (id, user_id, domain_id, kind, filename, url, text, byte_size, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
        userId,
        domainId,
        kind,
        filename,
        url,
        text,
        Buffer.byteLength(text),
        nowIso(),
      ],
    )
  }

  listSources(userId: string, domainId: string) {
    return this.db
      .all<Record<string, unknown>>(
        'SELECT id, kind, filename, url, byte_size, created_at FROM domain_sources WHERE user_id = ? AND domain_id = ? ORDER BY created_at',
        [userId, domainId],
      )
      .map((row) => ({
        id: String(row.id),
        kind: String(row.kind),
        filename: String(row.filename || '') || undefined,
        url: String(row.url || '') || undefined,
        byteSize: Number(row.byte_size ?? 0),
        chunkCount: 1,
        createdAt: String(row.created_at),
      }))
  }

  sourceTexts(userId: string, domainId: string): string[] {
    return this.db
      .all<{ text: string }>(
        'SELECT text FROM domain_sources WHERE user_id = ? AND domain_id = ?',
        [userId, domainId],
      )
      .map((row) => row.text)
  }
}

function domainFrom(row: Record<string, unknown>): DomainRow {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    slug: String(row.slug ?? ''),
    description: String(row.description ?? ''),
    tree: JSON.parse(String(row.tree_json)) as KnowledgeTree,
    nodes: JSON.parse(String(row.nodes_json || '{}')) as DomainRow['nodes'],
    source: String(row.source ?? ''),
    field: String(row.field ?? ''),
    parentSlug: String(row.parent_slug ?? ''),
    treeVersion: Number(row.tree_version ?? 1),
    createdAt: String(row.created_at),
  }
}

function sessionFrom(row: Record<string, unknown>): SessionRow {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    domainId: String(row.domain_id),
    nodeKey: String(row.node_key),
    status: String(row.status),
    phase: String(row.phase),
    contextJson: String(row.context_json ?? '{}'),
    domainSlug: String(row.domain_slug ?? ''),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at ?? row.created_at),
  }
}

function treeFromCourse(assetsDir: string, domainId: string, course: Course): KnowledgeTree {
  let raw: {
    layers?: Record<string, { label?: string; time?: string; goal?: string }>
    modules?: { key?: string; label?: string; goal?: string; order?: number; nodes?: string[] }[]
  } = {}
  try {
    raw = parse(
      readFileSync(join(assetsDir, 'domains', course.slug, 'tree.yaml'), 'utf8'),
    ) as typeof raw
  } catch {
    raw = {}
  }
  const layers = ['entry', 'intermediate', 'advanced'].flatMap((key) => {
    const nodes = course.nodes
      .filter((node) => node.layer === key)
      .map((node) => ({ key: node.key, title: node.title, requires: node.requires }))
    if (!nodes.length) return []
    const meta = raw.layers?.[key]
    return [
      {
        key,
        label: meta?.label ?? nodes[0]?.title ?? key,
        time: meta?.time ?? '',
        goal: meta?.goal ?? '',
        nodes,
      },
    ]
  })
  return {
    domainId,
    domainName: course.title,
    layers,
    modules: (raw.modules ?? []).map((mod) => ({
      key: String(mod.key ?? ''),
      label: String(mod.label ?? ''),
      goal: mod.goal,
      order: mod.order,
      nodes: mod.nodes ?? [],
    })),
  }
}
