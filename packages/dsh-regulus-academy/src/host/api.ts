import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { Academy, DomainRow } from './academy.ts'
import { publicUser } from './academy.ts'
import { listOpenChatSignals } from './chat-signals.ts'
import { Coach, type CoachResult } from './coach.ts'
import { loadCourses } from './course.ts'
import { resolveCourseLinks } from './course-links.ts'
import { domainPackFiles, vaultFiles } from './export-pack.ts'
import type { Complete } from './llm.ts'
import { extractJson } from './llm.ts'
import { extractPdfText } from './pdf.ts'
import { slugifyTopic } from './relation.ts'
import { fetchPublicPage } from './url-guard.ts'
import { zipResponse } from './zip.ts'

export interface ApiDeps {
  academy: Academy
  assetsDir: string
  complete: () => Complete
  modelName: () => string
  defaultUserId?: () => string
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function error(message: string, status = 400): Response {
  return json({ error: message }, status)
}

function userId(request: Request, deps?: ApiDeps): string {
  const fallback = deps?.defaultUserId?.().trim() ?? ''
  if (fallback) {
    if (!deps?.academy.getUser(fallback)) deps?.academy.ensureUser(fallback, '本地学习者')
    return fallback
  }
  return request.headers.get('x-user-id')?.trim() ?? ''
}

function planningPhase(phase: unknown): string {
  return phase === 'planned' ? 'plan_ready' : String(phase ?? 'intake')
}

function wantsPlanUpdate(content: string): boolean {
  return /整理|更新规划|更新方案|更新计划|重做计划|精简今日|重新规划/.test(content)
}

function domainSummary(academy: Academy, user: string, domain: DomainRow) {
  const progress = academy.progress(user, domain.id)
  const total = domain.tree.layers.reduce((sum, layer) => sum + layer.nodes.length, 0)
  return {
    id: domain.id,
    name: domain.name,
    slug: domain.slug,
    parentSlug: domain.parentSlug || undefined,
    field: domain.field || undefined,
    source: domain.source,
    createdAt: domain.createdAt,
    nodeTotal: total,
    completed: progress.filter((item) => item.status === 'completed').length,
  }
}

function nodeTitle(domain: DomainRow, nodeKey: string): string {
  for (const layer of domain.tree.layers) {
    const node = layer.nodes.find((item) => item.key === nodeKey)
    if (node) return node.title
  }
  return nodeKey
}

async function startOrResumeSession(
  deps: ApiDeps,
  uid: string,
  domain: DomainRow,
  nodeKey: string,
) {
  const academy = deps.academy
  const existing = academy.latestSession(uid, domain.id, nodeKey)
  if (existing) {
    academy.touchAccess(uid, domain.id, nodeKey)
    if (existing.phase !== 'completed' && academy.messages(existing.id).length === 0) {
      const coach = new Coach(academy, deps.assetsDir, deps.complete())
      const content = await coach.begin(existing)
      return {
        sessionId: existing.id,
        nodeKey,
        domainId: domain.id,
        phase: 'explain',
        content,
      }
    }
    return {
      sessionId: existing.id,
      nodeKey,
      domainId: domain.id,
      phase: existing.phase,
      resumed: true,
    }
  }
  const progress = academy.progress(uid, domain.id).find((item) => item.nodeKey === nodeKey)
  const session = academy.createSession(uid, domain, nodeKey)
  academy.touchAccess(uid, domain.id, nodeKey)
  if (progress?.status === 'completed') {
    session.phase = 'completed'
    session.status = 'completed'
    academy.saveSession(session)
    return {
      sessionId: session.id,
      nodeKey,
      domainId: domain.id,
      phase: 'completed',
      content: '',
    }
  }
  const coach = new Coach(academy, deps.assetsDir, deps.complete())
  const content = await coach.begin(session)
  return {
    sessionId: session.id,
    nodeKey,
    domainId: domain.id,
    phase: 'explain',
    content,
  }
}

export async function handleApi(
  deps: ApiDeps,
  request: Request,
  path: string,
  method: string,
): Promise<Response> {
  const url = new URL(path, 'http://regulus.local')
  const route = url.pathname
  const academy = deps.academy
  const uid = userId(request, deps)

  try {
    if (route === '/api/cloud/info') {
      return json({
        deployment: 'selfhosted',
        githubUrl: '',
        docsUrl: '',
        demoUrl: '',
        demoLabel: '',
        selfHostHint: '',
        quotaDaily: 0,
        quotaDailyBuilds: 0,
      })
    }
    if (route === '/api/llm/info' || route === '/api/llm/config') {
      const model = deps.modelName()
      return json({ provider: 'dsh', model, configured: Boolean(model), profiles: [] })
    }
    if (route === '/api/gateway/info') {
      return json({ enabled: false, platforms: [] })
    }
    if (route === '/api/users/current' && method === 'GET') {
      const user = academy.getUser(uid)
      if (!user) return error('请先选择学习角色', 400)
      return json(publicUser(user))
    }
    if (route === '/api/users' && method === 'GET') {
      if (deps.defaultUserId) {
        const user = academy.getUser(uid)
        return json({ users: user ? [publicUser(user)] : [] })
      }
      return json({ users: academy.listUsers().map(publicUser) })
    }
    if (route === '/api/users' && method === 'POST') {
      if (deps.defaultUserId) return error('嵌入模式不能新建学习角色', 403)
      const body = (await request.json()) as { displayName?: string }
      return json(publicUser(academy.createUser(String(body.displayName ?? ''))))
    }
    const userDelete = route.match(/^\/api\/users\/([^/]+)$/)
    if (userDelete && method === 'DELETE') {
      const id = decodeURIComponent(userDelete[1])
      if (deps.defaultUserId && id !== uid) return error('不能删除其他学习者', 403)
      const body = (await request.json()) as { confirmName?: string }
      academy.deleteUser(id, String(body.confirmName ?? ''))
      return json({ status: 'ok' })
    }
    const onboard = route.match(/^\/api\/users\/([^/]+)\/onboarding$/)
    if (onboard && method === 'POST') {
      const id = decodeURIComponent(onboard[1])
      if (deps.defaultUserId && id !== uid) return error('不能修改其他学习者', 403)
      const body = (await request.json()) as {
        role?: string
        background?: string
        goal?: string
        skip?: boolean
      }
      if (!body.skip) {
        const raw = await deps.complete()(
          '根据学员填写的角色、基础和目标生成画像。只输出 JSON：background, goal, preference, summary。',
          [
            {
              role: 'user',
              text: `角色：${body.role ?? ''}\n基础：${body.background ?? ''}\n目标：${body.goal ?? ''}`,
            },
          ],
        )
        const parsed = extractJson(raw) as {
          background?: string
          goal?: string
          preference?: string
          summary?: string
        }
        academy.saveProfile(id, {
          profileSummary:
            parsed.summary || [parsed.background, parsed.goal].filter(Boolean).join('；'),
          profileBackground: parsed.background ?? body.background ?? '',
          profileGoal: parsed.goal ?? body.goal ?? '',
          profilePreference: parsed.preference ?? '',
        })
      }
      academy.markOnboarded(id)
      return json(publicUser(academy.getUser(id)!))
    }
    if (route === '/api/users/profile' && method === 'GET') {
      const user = academy.getUser(uid)
      if (!user) return error('请先选择学习角色', 400)
      return json(publicUser(user))
    }
    if (route === '/api/users/profile' && (method === 'PATCH' || method === 'POST')) {
      const body = (await request.json()) as Record<string, string>
      academy.saveProfile(uid, body)
      return json(publicUser(academy.getUser(uid)!))
    }
    if (route === '/api/users/profile/refine' && method === 'POST') {
      const body = (await request.json()) as { supplement?: string }
      const user = academy.getUser(uid)
      if (!user) return error('请先选择学习角色')
      const text = await deps.complete()('把学员补充的一句话合并进画像，只输出合并后的画像正文。', [
        { role: 'user', text: `${user.profileSummary}\n${body.supplement ?? ''}` },
      ])
      academy.saveProfile(uid, { profileSummary: text })
      return json(publicUser(academy.getUser(uid)!))
    }
    if (route === '/api/users/profile/migrate' && method === 'POST') {
      return json(publicUser(migrateProfile(academy, uid)))
    }
    if (route === '/api/domains' && method === 'GET') {
      if (uid && !deps.defaultUserId) academy.seedBuiltins(uid)
      return json({
        domains: academy.listDomains(uid).map((domain) => domainSummary(academy, uid, domain)),
      })
    }
    if (route === '/api/domains/public' && method === 'GET') {
      const courses = loadCourses(deps.assetsDir)
      // Built-ins are seeded per learner. Open the existing tree, preserving progress.
      const existing = new Map(
        academy
          .listDomains(uid)
          .filter((d) => d.source === 'skill_pack')
          .map((d) => [d.slug, d.id]),
      )
      return json({
        domains: courses.map((course) => ({
          domainId: existing.get(course.slug),
          slug: course.slug,
          name: course.title,
          description: course.description,
          version: 1,
          nodeCount: course.nodes.length,
        })),
      })
    }
    if (route === '/api/domain-fields') {
      const presets = [
        '编程语言',
        'AI 与数据',
        '工程与架构',
        '运维与基础设施',
        '语言与沟通',
        '人文与通识',
      ]
      const used = academy
        .listDomains(uid)
        .map((item) => item.field)
        .filter(Boolean)
      return json({ presets, fields: [...new Set([...presets, ...used])] })
    }
    const tree = route.match(/^\/api\/domain\/([^/]+)\/tree$/)
    if (tree && method === 'GET') {
      const domain = academy.getDomain(uid, decodeURIComponent(tree[1]))
      if (!domain) return error('课程不存在', 404)
      const node = url.searchParams.get('node') ?? ''
      academy.touchAccess(uid, domain.id, Object.hasOwn(domain.nodes, node) ? node : '')
      return json(domain.tree)
    }
    const notes = route.match(/^\/api\/domain\/([^/]+)\/notes$/)
    if (notes && method === 'GET') {
      return json({
        notes: academy.notes(
          uid,
          decodeURIComponent(notes[1]),
          url.searchParams.get('nodeKey') ?? undefined,
        ),
      })
    }
    const mistakes = route.match(/^\/api\/domain\/([^/]+)\/mistakes$/)
    if (mistakes && method === 'GET') {
      return json({
        mistakes: academy.mistakes(
          uid,
          decodeURIComponent(mistakes[1]),
          url.searchParams.get('nodeKey') ?? undefined,
        ),
      })
    }
    const links = route.match(/^\/api\/domain\/([^/]+)\/course-links$/)
    if (links && method === 'GET') {
      const domain = academy.getDomain(uid, decodeURIComponent(links[1]))
      if (!domain) return error('课程不存在', 404)
      return json(resolveCourseLinks(academy.listDomains(uid), domain, deps.assetsDir))
    }
    const field = route.match(/^\/api\/domain\/([^/]+)\/field$/)
    if (field && (method === 'PATCH' || method === 'POST')) {
      const body = (await request.json()) as { field?: string }
      academy.setField(uid, decodeURIComponent(field[1]), String(body.field ?? ''))
      return json({ field: String(body.field ?? ''), fieldSource: 'user' })
    }
    const remove = route.match(/^\/api\/domain\/([^/]+)$/)
    if (remove && method === 'DELETE') {
      const domain = academy.getDomain(uid, decodeURIComponent(remove[1]))
      if (!domain) return error('课程不存在', 404)
      const body = (await request.json()) as { confirmName?: string }
      if (String(body.confirmName ?? '').trim() !== domain.name) {
        return error('输入的课程名不匹配，请完整输入课程名')
      }
      academy.removeCourse(uid, domain)
      return json({ status: 'ok' })
    }
    if (route === '/api/user/progress') {
      const domainId = url.searchParams.get('domainId') ?? ''
      return json({ progress: academy.progress(uid, domainId) })
    }
    if (route === '/api/session/start' && method === 'POST') {
      const body = (await request.json()) as { domainId?: string; nodeKey?: string }
      const domain = academy.getDomain(uid, String(body.domainId ?? ''))
      if (!domain) return error('课程不存在', 404)
      const nodeKey = String(body.nodeKey ?? '')
      return json(await startOrResumeSession(deps, uid, domain, nodeKey))
    }
    if (route === '/api/session/message' && method === 'POST') {
      const body = (await request.json()) as { sessionId?: string; content?: string }
      const session = academy.getSession(String(body.sessionId ?? ''))
      if (!session || session.userId !== uid) return error('会话不存在', 404)
      const coach = new Coach(academy, deps.assetsDir, deps.complete())
      return json(await coach.handle(session, String(body.content ?? '')))
    }
    if (route === '/api/session/next' && method === 'POST') {
      const body = (await request.json()) as { sessionId?: string }
      const session = academy.getSession(String(body.sessionId ?? ''))
      if (!session || session.userId !== uid) return error('会话不存在', 404)
      if (session.phase !== 'completed') {
        const lit = academy
          .progress(uid, session.domainId)
          .some((item) => item.nodeKey === session.nodeKey && item.status === 'completed')
        if (!lit) return error('这一节还没点亮')
        session.phase = 'completed'
        session.status = 'completed'
        academy.saveSession(session)
      }
      const domain = academy.getDomain(uid, session.domainId)
      if (!domain) return error('课程不存在', 404)
      const done = new Set(
        academy
          .progress(uid, domain.id)
          .filter((item) => item.status === 'completed')
          .map((item) => item.nodeKey),
      )
      const nodes = domain.tree.layers.flatMap((layer) => layer.nodes)
      const index = nodes.findIndex((item) => item.key === session.nodeKey)
      const next = nodes.slice(index + 1).find((item) => !done.has(item.key))
      if (!next) return error('没有下一节')
      return json(await startOrResumeSession(deps, uid, domain, next.key))
    }
    const sessionGet = route.match(/^\/api\/session\/([^/]+)$/)
    if (sessionGet && method === 'GET') {
      let session = academy.getSession(decodeURIComponent(sessionGet[1]))
      if (!session || session.userId !== uid) return error('会话不存在', 404)
      academy.touchAccess(uid, session.domainId, session.nodeKey)
      if (session.phase !== 'completed' && academy.messages(session.id).length === 0) {
        const coach = new Coach(academy, deps.assetsDir, deps.complete())
        await coach.begin(session)
        session = academy.getSession(session.id) ?? session
      }
      const domain = academy.getDomain(uid, session.domainId)
      const ctx = JSON.parse(session.contextJson || '{}') as {
        exercise?: {
          answerFormat: string
          questionType?: string
          choices?: string[]
          choiceMode?: string
        }
      }
      const payload: Record<string, unknown> = {
        sessionId: session.id,
        domainId: session.domainId,
        nodeKey: session.nodeKey,
        nodeTitle: domain ? nodeTitle(domain, session.nodeKey) : session.nodeKey,
        phase: session.phase,
        messages: academy.messages(session.id),
        exercise: ctx.exercise
          ? {
              answerFormat: ctx.exercise.answerFormat,
              questionType: ctx.exercise.questionType,
              choices: ctx.exercise.choices,
              choiceMode: ctx.exercise.choiceMode || undefined,
            }
          : null,
      }
      if (session.phase === 'completed' && domain) {
        const done = new Set(
          academy
            .progress(uid, domain.id)
            .filter((item) => item.status === 'completed')
            .map((item) => item.nodeKey),
        )
        const nodes = domain.tree.layers.flatMap((layer) => layer.nodes)
        const index = nodes.findIndex((item) => item.key === session.nodeKey)
        const next = nodes.slice(index + 1).find((item) => !done.has(item.key))
        if (next) {
          payload.nextNodeKey = next.key
          payload.nextNodeTitle = next.title
        }
      }
      return json(payload)
    }
    if (route === '/api/sessions/active') {
      const domainId = url.searchParams.get('domainId') ?? ''
      const nodeKey = url.searchParams.get('nodeKey') ?? ''
      if (!domainId || !nodeKey) return error('domainId 和 nodeKey 不能为空')
      const session = academy.latestSession(uid, domainId, nodeKey)
      if (
        !session ||
        (session.phase !== 'completed' && academy.messages(session.id).length === 0)
      ) {
        return json({ sessionId: null })
      }
      return json({
        sessionId: session.id,
        phase: session.phase,
        nodeKey: session.nodeKey,
        domainId: session.domainId,
      })
    }
    if (route === '/api/learning/shortcuts') {
      return json(learningShortcuts(academy, uid))
    }
    if (route === '/api/domain/build' && method === 'POST') {
      const body = (await request.json()) as {
        name?: string
        goal?: string
        action?: string
        force?: boolean
      }
      const name = String(body.name ?? '').trim()
      if (!name) return error('领域名称不能为空')
      const action = body.force ? 'separate' : body.action
      if (action !== 'merge' && action !== 'separate') {
        const related = academy.findRelated(uid, name)
        if (related) {
          const jobId = academy.createJob(uid, name, String(body.goal ?? ''), 'build')
          academy.finishJob(
            jobId,
            {
              status: 'related',
              message: `已有相近课程「${related.name}」，请选择合并或分开。`,
              relation: 'existing_subtopic',
              existingDomain: domainSummary(academy, uid, related),
              intent: { displayName: name, slug: name },
            },
            '发现相近课程',
          )
          return json({ status: 'accepted', jobId })
        }
      }
      const jobId = academy.createJob(uid, name, String(body.goal ?? ''), 'build')
      void runBuild(deps, jobId, uid, name, String(body.goal ?? ''), action === 'merge')
      return json({ status: 'accepted', jobId })
    }
    const job = route.match(/^\/api\/domain\/build\/jobs\/([^/]+)$/)
    if (job && method === 'GET') {
      const row = academy.getJob(uid, decodeURIComponent(job[1]))
      if (!row) return error('任务不存在', 404)
      return json({
        status: row.status,
        phase: row.phase,
        message: row.message,
        topic: row.topic,
        jobKind: row.job_kind,
        domainId: row.domain_id || undefined,
        result: row.result_json ? JSON.parse(String(row.result_json)) : undefined,
        error: row.error ?? undefined,
      })
    }
    if (route === '/api/domain/build/from-source' && method === 'POST') {
      const ingested = await readSource(request)
      if (!ingested.topic) return error('请上传 PDF 或填写网页 URL')
      const jobId = academy.createJob(uid, ingested.topic, ingested.goal, 'build')
      void runBuild(
        deps,
        jobId,
        uid,
        `${ingested.topic}\n${ingested.text.slice(0, 12000)}`,
        ingested.goal,
        false,
        ingested,
      )
      return json({ status: 'accepted', jobId })
    }
    const regen = route.match(/^\/api\/domain\/([^/]+)\/regenerate$/)
    if (regen && method === 'POST') {
      const domain = academy.getDomain(uid, decodeURIComponent(regen[1]))
      if (!domain) return error('课程不存在', 404)
      const body = (await request.json()) as { confirmName?: string }
      if (String(body.confirmName ?? '').trim() !== domain.name) {
        return error('输入的课程名不匹配，请完整输入要重新生成的课程名')
      }
      const sources = academy.sourceTexts(uid, domain.id).join('\n').slice(0, 12000)
      await rebuildDomain(deps, uid, domain, sources)
      const next = academy.getDomain(uid, domain.id)!
      const valid = new Set(
        next.tree.layers.flatMap((layer) => layer.nodes.map((node) => node.key)),
      )
      const migrated = academy.dropMissingProgress(uid, domain.id, valid)
      const message =
        migrated.kept || migrated.skipped
          ? `课程已重新生成，已保留 ${migrated.kept} 个已掌握节点${
              migrated.skipped ? `（${migrated.skipped} 个因新路径未包含而未迁移）` : ''
            }`
          : '课程已重新生成'
      return json({
        status: 'ready',
        tree: next.tree,
        generated: true,
        progressKept: migrated.kept,
        progressSkipped: migrated.skipped,
        message,
      })
    }
    const eligibility = route.match(/^\/api\/domain\/([^/]+)\/extend\/eligibility$/)
    if (eligibility && method === 'GET') {
      const domain = academy.getDomain(uid, decodeURIComponent(eligibility[1]))
      if (!domain) return error('课程不存在', 404)
      return json(extendEligibility(academy, uid, domain))
    }
    const extend = route.match(/^\/api\/domain\/([^/]+)\/extend$/)
    if (extend && method === 'POST') {
      const domain = academy.getDomain(uid, decodeURIComponent(extend[1]))
      if (!domain) return error('课程不存在', 404)
      const body = (await request.json()) as { confirm?: boolean; goal?: string }
      if (!body.confirm) return error('需要 confirm: true 才能扩展课程')
      const gate = extendEligibility(academy, uid, domain)
      if (!gate.eligible) return error(`暂不可扩展（${gate.completed}/${gate.total}）`, 409)
      const jobId = academy.createJob(
        uid,
        domain.name,
        String(body.goal ?? ''),
        'extend',
        domain.id,
      )
      void runExtend(deps, jobId, uid, domain.id, String(body.goal ?? ''))
      return json({ status: 'accepted', jobId })
    }
    const audit = route.match(/^\/api\/domain\/([^/]+)\/audit$/)
    if (audit && method === 'POST') {
      const domain = academy.getDomain(uid, decodeURIComponent(audit[1]))
      if (!domain) return error('课程不存在', 404)
      const jobId = academy.createJob(uid, domain.name, '', 'audit', domain.id)
      void runAudit(deps, jobId, uid, domain.id)
      return json({ status: 'accepted', jobId })
    }
    const optimize = route.match(/^\/api\/domain\/([^/]+)\/optimize$/)
    if (optimize && method === 'POST') {
      const domain = academy.getDomain(uid, decodeURIComponent(optimize[1]))
      if (!domain) return error('课程不存在', 404)
      const body = (await request.json()) as { findingIds?: string[]; auditJobId?: string }
      if (!body.findingIds?.length) return error('请选择至少一项可优化建议')
      const jobId = academy.createJob(uid, domain.name, '', 'optimize', domain.id)
      void runOptimize(deps, jobId, uid, domain.id, body.auditJobId ?? '', body.findingIds)
      return json({ status: 'accepted', jobId })
    }
    const apply = route.match(/^\/api\/domain\/([^/]+)\/optimize\/apply$/)
    if (apply && method === 'POST') {
      const domain = academy.getDomain(uid, decodeURIComponent(apply[1]))
      if (!domain) return error('课程不存在', 404)
      const body = (await request.json()) as {
        jobId?: string
        patchIds?: string[]
        confirm?: boolean
      }
      if (!body.confirm) return error('需要 confirm: true 才能应用优化')
      const row = academy.getJob(uid, String(body.jobId ?? ''))
      if (!row || row.status !== 'done' || !row.result_json) return error('优化任务尚未完成', 409)
      const patch = JSON.parse(String(row.result_json)) as {
        patches?: { id: string; nodeKey: string; after: Record<string, unknown> }[]
      }
      const selected = new Set(
        body.patchIds?.length ? body.patchIds : (patch.patches ?? []).map((item) => item.id),
      )
      const nodes = { ...domain.nodes }
      for (const item of patch.patches ?? []) {
        if (!selected.has(item.id) || !nodes[item.nodeKey]) continue
        const patch = camelSpec(item.after)
        nodes[item.nodeKey] = {
          ...nodes[item.nodeKey],
          coreConcepts: patch.coreConcepts ?? nodes[item.nodeKey].coreConcepts,
          commonMistakes: patch.commonMistakes ?? nodes[item.nodeKey].commonMistakes,
          boundaries: patch.boundaries ?? nodes[item.nodeKey].boundaries,
          exerciseIdeas: patch.exerciseIdeas ?? nodes[item.nodeKey].exerciseIdeas,
          gradingHints: patch.gradingHints ?? nodes[item.nodeKey].gradingHints,
        }
      }
      const next = academy.updateDomain(uid, domain.id, { nodes })
      return json({
        tree: next.tree,
        treeVersion: next.treeVersion,
        message: `已应用 ${selected.size} 项优化，学习进度已保留`,
      })
    }
    const exportDomain = route.match(/^\/api\/domain\/([^/]+)\/export$/)
    if (exportDomain && method === 'GET') {
      const domain = academy.getDomain(uid, decodeURIComponent(exportDomain[1]))
      if (!domain) return error('课程不存在', 404)
      return zipResponse(`${domain.slug || domain.name}-domain.zip`, domainPackFiles(domain))
    }
    const exportVault = route.match(/^\/api\/domain\/([^/]+)\/export\/vault$/)
    if (exportVault && method === 'GET') {
      const domain = academy.getDomain(uid, decodeURIComponent(exportVault[1]))
      if (!domain) return error('课程不存在', 404)
      return zipResponse(`${domain.name}-vault.zip`, vaultFiles(academy, uid, domain))
    }
    const sourceRoute = route.match(/^\/api\/domain\/([^/]+)\/sources$/)
    if (sourceRoute && method === 'GET') {
      const domain = academy.getDomain(uid, decodeURIComponent(sourceRoute[1]))
      if (!domain) return error('课程不存在', 404)
      return json({ sources: academy.listSources(uid, domain.id) })
    }
    if (sourceRoute && method === 'POST') {
      const domain = academy.getDomain(uid, decodeURIComponent(sourceRoute[1]))
      if (!domain) return error('课程不存在', 404)
      const ingested = await readSource(request)
      academy.addSource(
        uid,
        domain.id,
        ingested.kind,
        ingested.filename,
        ingested.url,
        ingested.text,
      )
      return json({ sources: academy.listSources(uid, domain.id) })
    }
    if (route === '/api/coach/export') {
      return zipResponse('regulus-coach.zip', skillPackFiles(deps.assetsDir))
    }
    if (route === '/api/coach/cli') {
      return error('桌面插件不提供独立 CLI 二进制', 404)
    }
    if (route === '/api/search/info') return json({ enabled: false })
    if (route === '/api/planning/start' && method === 'POST') {
      return json(await startPlanning(deps, uid, await request.json().catch(() => ({}))))
    }
    if (route === '/api/planning/active') {
      const row = academy.db.get<Record<string, unknown>>(
        `SELECT id, phase FROM planning_sessions WHERE user_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1`,
        [uid],
      )
      return json(
        row ? { sessionId: row.id, phase: planningPhase(row.phase) } : { sessionId: null },
      )
    }
    if (route === '/api/planning/message' && method === 'POST') {
      const body = (await request.json()) as { sessionId?: string; content?: string }
      return json(
        await planningMessage(deps, uid, String(body.sessionId ?? ''), String(body.content ?? '')),
      )
    }
    const planningFocus = route.match(/^\/api\/planning\/([^/]+)\/focus$/)
    if (planningFocus && (method === 'PATCH' || method === 'POST')) {
      return json(
        patchPlanningFocus(
          academy,
          uid,
          decodeURIComponent(planningFocus[1]),
          await request.json(),
        ),
      )
    }
    const planningGet = route.match(/^\/api\/planning\/([^/]+)$/)
    if (planningGet && method === 'GET') {
      return json(getPlanning(academy, uid, decodeURIComponent(planningGet[1])))
    }
    if (route === '/api/aside/explain' && method === 'POST') {
      return json(await asideExplain(deps, uid, await request.json()))
    }
    if (route === '/api/aside/terms') {
      return json({ terms: listAsideTerms(academy, uid, url.searchParams.get('domainId') ?? '') })
    }
    if (route === '/api/aside/messages') {
      return json({
        messages: listAsideMessages(academy, uid, url.searchParams.get('domainId') ?? ''),
      })
    }
    if (route === '/api/aside/gaps') {
      return json({ gaps: listAsideGaps(academy, uid, url.searchParams.get('domainId') ?? '') })
    }
    const gapResolve = route.match(/^\/api\/aside\/gaps\/([^/]+)\/resolve$/)
    if (gapResolve && method === 'POST') {
      academy.db.run('UPDATE knowledge_gaps SET resolved_at = ? WHERE id = ? AND user_id = ?', [
        new Date().toISOString(),
        Number(gapResolve[1]),
        uid,
      ])
      return json({ status: 'ok' })
    }
    if (
      route.startsWith('/api/cloud/') ||
      route.startsWith('/api/user/llm') ||
      route.startsWith('/api/channel/')
    ) {
      return json({ enabled: false, platforms: [], users: [] })
    }
    return error(`未实现 ${method} ${route}`, 404)
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'failed'
    const status = message.includes('稍候') ? 409 : 400
    return error(message, status)
  }
}

export async function handleSessionStream(deps: ApiDeps, request: Request): Promise<Response> {
  const uid = userId(request, deps)
  const body = (await request.json()) as { sessionId?: string; content?: string }
  const session = deps.academy.getSession(String(body.sessionId ?? ''))
  if (!session || session.userId !== uid) return error('会话不存在', 404)
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
      }
      try {
        const coach = new Coach(deps.academy, deps.assetsDir, deps.complete())
        const result: CoachResult = await coach.handle(
          session,
          String(body.content ?? ''),
          (event) => send(event),
        )
        send({ type: 'message', message: result })
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : 'failed'
        send({
          type: 'error',
          error: message,
          code: message.includes('稍候') ? 'busy' : 'error',
        })
      } finally {
        controller.close()
      }
    },
  })
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
    },
  })
}

export async function handleAsideStream(deps: ApiDeps, request: Request): Promise<Response> {
  const uid = userId(request, deps)
  const body = (await request.json()) as {
    domainId?: string
    nodeKey?: string
    coachSessionId?: string
    anchorText?: string
    question?: string
  }
  const question = String(body.question ?? '').trim()
  if (!question) return error('question 不能为空')
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
      }
      try {
        const text = await deps.complete()(
          '你是划词助教。根据选中文本和课程上下文回答问题，不要出练习题。',
          [
            {
              role: 'user',
              text: `选中：${body.anchorText ?? ''}\n问题：${question}`,
            },
          ],
          (delta) => send({ type: 'delta', text: delta }),
        )
        deps.academy.db.run(
          `INSERT INTO aside_messages (user_id, domain_id, node_key, coach_session_id, role, content, anchor_text, intent, created_at)
           VALUES (?, ?, ?, ?, 'user', ?, ?, 'ask', ?)`,
          [
            uid,
            body.domainId ?? '',
            body.nodeKey ?? '',
            body.coachSessionId ?? '',
            question,
            body.anchorText ?? '',
            new Date().toISOString(),
          ],
        )
        deps.academy.db.run(
          `INSERT INTO aside_messages (user_id, domain_id, node_key, coach_session_id, role, content, anchor_text, intent, created_at)
           VALUES (?, ?, ?, ?, 'assistant', ?, ?, 'ask', ?)`,
          [
            uid,
            body.domainId ?? '',
            body.nodeKey ?? '',
            body.coachSessionId ?? '',
            text,
            body.anchorText ?? '',
            new Date().toISOString(),
          ],
        )
        send({ type: 'message', content: text })
      } catch (cause) {
        send({ type: 'error', error: cause instanceof Error ? cause.message : 'failed' })
      } finally {
        controller.close()
      }
    },
  })
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
    },
  })
}

interface BuiltCourse {
  domain?: string
  slug?: string
  description?: string
  layers?: Record<
    string,
    {
      label?: string
      nodes?: {
        key?: string
        title?: string
        requires?: string[]
        core_concepts?: string[]
        common_mistakes?: string[]
        boundaries?: string[]
        exercise_ideas?: string[]
        grading_hints?: string[]
      }[]
    }
  >
}

function nodesFromBuilt(built: BuiltCourse) {
  return ['entry', 'intermediate', 'advanced']
    .flatMap((layer) =>
      (built.layers?.[layer]?.nodes ?? []).map((node) => ({
        key: String(node.key ?? ''),
        title: String(node.title ?? node.key ?? ''),
        layer,
        layerLabel: built.layers?.[layer]?.label ?? layer,
        requires: node.requires ?? [],
        spec: {
          node: String(node.title ?? ''),
          key: String(node.key ?? ''),
          layer,
          requires: node.requires ?? [],
          coreConcepts: node.core_concepts ?? [],
          commonMistakes: node.common_mistakes ?? [],
          boundaries: node.boundaries ?? [],
          exerciseIdeas: node.exercise_ideas ?? [],
          gradingHints: node.grading_hints ?? [],
          teachingBeats: [],
        },
      })),
    )
    .filter((node) => node.key)
}

async function generateCourse(deps: ApiDeps, topic: string, goal: string): Promise<BuiltCourse> {
  const raw = await deps.complete()(
    '根据学习主题生成课程。只输出 JSON：domain, slug, description, layers。layers 含 entry/intermediate/advanced，每层 nodes 为 {key,title,requires,core_concepts,common_mistakes,boundaries,exercise_ideas,grading_hints}。',
    [{ role: 'user', text: `主题：${topic}\n目标：${goal || '无'}` }],
  )
  return extractJson(raw) as BuiltCourse
}

async function runBuild(
  deps: ApiDeps,
  jobId: string,
  userId: string,
  topic: string,
  goal: string,
  merge: boolean,
  source?: { kind: string; filename: string; url: string; text: string },
): Promise<void> {
  const academy = deps.academy
  try {
    academy.updateJob(jobId, 'build', '正在生成知识树')
    const built = await generateCourse(deps, topic, goal)
    const nodes = nodesFromBuilt(built)
    if (!nodes.length) throw new Error('没有生成节点')
    const related = merge ? academy.findRelated(userId, topic) : undefined
    const slug = slugifyTopic(built.slug ?? topic) || slugifyTopic(topic) || `course-${Date.now()}`
    let domain = academy.insertCourse(
      userId,
      {
        slug: related ? slugifyTopic(related.parentSlug) || slug : slug,
        title: built.domain ?? topic,
        description: built.description ?? '',
        nodes,
      },
      source ? 'imported' : 'generated',
    )
    if (related) {
      const mergedNodes = { ...domain.nodes, ...related.nodes }
      const layers = domain.tree.layers.map((layer) => ({ ...layer, nodes: [...layer.nodes] }))
      for (const layer of related.tree.layers) {
        const target = layers.find((item) => item.key === layer.key)
        if (!target) {
          layers.push({ ...layer, nodes: [...layer.nodes] })
          continue
        }
        for (const node of layer.nodes) {
          if (!target.nodes.some((item) => item.key === node.key)) target.nodes.push(node)
        }
      }
      domain = academy.updateDomain(userId, domain.id, {
        tree: { ...domain.tree, layers },
        nodes: mergedNodes,
      })
      const valid = new Set(
        domain.tree.layers.flatMap((layer) => layer.nodes.map((node) => node.key)),
      )
      academy.migrateProgress(userId, related.id, domain.id, valid)
      academy.migrateSessions(userId, related.id, domain.id, domain.slug, valid)
      academy.deleteDomain(userId, related.id)
    }
    if (source?.text) {
      academy.addSource(userId, domain.id, source.kind, source.filename, source.url, source.text)
    }
    academy.finishJob(
      jobId,
      { status: 'ready', tree: domain.tree, generated: true, message: '课程已生成' },
      '课程已生成',
      domain.id,
    )
  } catch (cause) {
    academy.failJob(jobId, cause instanceof Error ? cause.message : '建课失败')
  }
}

async function rebuildDomain(
  deps: ApiDeps,
  userId: string,
  domain: DomainRow,
  sourceText: string,
): Promise<void> {
  const built = await generateCourse(deps, `${domain.name}\n${sourceText}`, '')
  const nodes = nodesFromBuilt(built)
  if (!nodes.length) throw new Error('没有生成节点')
  const tree = {
    ...domain.tree,
    domainName: built.domain ?? domain.name,
    layers: ['entry', 'intermediate', 'advanced'].flatMap((key) => {
      const layerNodes = nodes
        .filter((node) => node.layer === key)
        .map((node) => ({ key: node.key, title: node.title, requires: node.requires }))
      if (!layerNodes.length) return []
      return [{ key, label: key, time: '', goal: '', nodes: layerNodes }]
    }),
  }
  deps.academy.updateDomain(userId, domain.id, {
    description: built.description ?? domain.description,
    tree,
    nodes: Object.fromEntries(nodes.map((node) => [node.key, node.spec])),
  })
}

function extendEligibility(academy: Academy, userId: string, domain: DomainRow) {
  const total = domain.tree.layers.reduce((sum, layer) => sum + layer.nodes.length, 0)
  const completed = academy
    .progress(userId, domain.id)
    .filter((item) => item.status === 'completed').length
  const minRatio = 0.8
  const eligible = total > 0 && completed / total >= minRatio
  return {
    eligible,
    completed,
    total,
    minRatio,
    reason: eligible ? '' : '完成度未达标',
    treeVersion: domain.treeVersion,
  }
}

async function runExtend(
  deps: ApiDeps,
  jobId: string,
  userId: string,
  domainId: string,
  goal: string,
): Promise<void> {
  try {
    deps.academy.updateJob(jobId, 'extend', '正在生成进阶节点')
    const domain = deps.academy.getDomain(userId, domainId)
    if (!domain) throw new Error('课程不存在')
    const raw = await deps.complete()(
      '为已有课程补充进阶节点。只输出 JSON：nodes，每项含 key,title,requires,core_concepts,common_mistakes,boundaries,exercise_ideas,grading_hints。',
      [{ role: 'user', text: `课程：${domain.name}\n目标：${goal || '继续深入'}` }],
    )
    const built = extractJson(raw) as {
      nodes?: BuiltCourse['layers'] extends infer _ ? never : never
    }
    const extra = (
      (
        built as {
          nodes?: {
            key?: string
            title?: string
            requires?: string[]
            core_concepts?: string[]
            common_mistakes?: string[]
            boundaries?: string[]
            exercise_ideas?: string[]
            grading_hints?: string[]
          }[]
        }
      ).nodes ?? []
    )
      .map((node) => ({
        key: String(node.key ?? ''),
        title: String(node.title ?? node.key ?? ''),
        requires: node.requires ?? [],
        spec: {
          node: String(node.title ?? ''),
          key: String(node.key ?? ''),
          layer: 'advanced',
          requires: node.requires ?? [],
          coreConcepts: node.core_concepts ?? [],
          commonMistakes: node.common_mistakes ?? [],
          boundaries: node.boundaries ?? [],
          exerciseIdeas: node.exercise_ideas ?? [],
          gradingHints: node.grading_hints ?? [],
          teachingBeats: [],
        },
      }))
      .filter((node) => node.key)
    if (!extra.length) throw new Error('没有生成进阶节点')
    const layers = domain.tree.layers.map((layer) =>
      layer.key === 'advanced'
        ? {
            ...layer,
            nodes: [
              ...layer.nodes,
              ...extra.map((node) => ({
                key: node.key,
                title: node.title,
                requires: node.requires,
              })),
            ],
          }
        : layer,
    )
    if (!layers.some((layer) => layer.key === 'advanced')) {
      layers.push({
        key: 'advanced',
        label: '进阶',
        time: '',
        goal: '',
        nodes: extra.map((node) => ({ key: node.key, title: node.title, requires: node.requires })),
      })
    }
    const nodes = { ...domain.nodes }
    for (const node of extra) nodes[node.key] = node.spec
    const next = deps.academy.updateDomain(userId, domain.id, {
      tree: { ...domain.tree, layers },
      nodes,
    })
    deps.academy.finishJob(
      jobId,
      {
        tree: next.tree,
        addedNodeKeys: extra.map((node) => node.key),
        treeVersion: next.treeVersion,
        message: '已解锁进阶节点',
      },
      '已解锁进阶节点',
    )
  } catch (cause) {
    deps.academy.failJob(jobId, cause instanceof Error ? cause.message : '扩展失败')
  }
}

async function runAudit(
  deps: ApiDeps,
  jobId: string,
  userId: string,
  domainId: string,
): Promise<void> {
  try {
    deps.academy.updateJob(jobId, 'audit', '正在分析课程结构')
    const domain = deps.academy.getDomain(userId, domainId)
    if (!domain) throw new Error('课程不存在')
    const findings: {
      id: string
      severity: 'fail' | 'warn' | 'info'
      dimension: string
      nodeKey?: string
      code: string
      message: string
      suggestion: string
      autoFixable: boolean
      fixKind: string
    }[] = []
    for (const layer of domain.tree.layers) {
      for (const node of layer.nodes) {
        const spec = domain.nodes[node.key]
        if (!spec?.coreConcepts.length) {
          findings.push({
            id: `missing-concepts-${node.key}`,
            severity: 'fail',
            dimension: 'coverage',
            nodeKey: node.key,
            code: 'missing_concepts',
            message: `「${node.title}」缺少核心概念`,
            suggestion: '补上该节点必须掌握的核心概念',
            autoFixable: true,
            fixKind: 'concepts',
          })
        }
        if (!spec?.exerciseIdeas.length) {
          findings.push({
            id: `missing-exercise-${node.key}`,
            severity: 'warn',
            dimension: 'practice',
            nodeKey: node.key,
            code: 'missing_exercise',
            message: `「${node.title}」缺少练习设计`,
            suggestion: '补充至少一道应用练习',
            autoFixable: true,
            fixKind: 'exercise',
          })
        }
      }
    }
    const failCount = findings.filter((item) => item.severity === 'fail').length
    const warnCount = findings.filter((item) => item.severity === 'warn').length
    const score = Math.max(0, 100 - failCount * 15 - warnCount * 5)
    deps.academy.finishJob(
      jobId,
      {
        version: 1,
        domainId: domain.id,
        domainName: domain.name,
        source: domain.source,
        treeVersion: domain.treeVersion,
        auditedAt: new Date().toISOString(),
        summary: {
          score,
          grade: score >= 85 ? 'A' : score >= 70 ? 'B' : 'C',
          failCount,
          warnCount,
          infoCount: 0,
          headline: findings.length ? '课程还有可改进的地方' : '课程结构完整',
        },
        dimensions: {
          coverage: { score, findingCount: findings.length },
        },
        findings,
      },
      '体检报告已生成',
    )
  } catch (cause) {
    deps.academy.failJob(jobId, cause instanceof Error ? cause.message : '体检失败')
  }
}

async function runOptimize(
  deps: ApiDeps,
  jobId: string,
  userId: string,
  domainId: string,
  auditJobId: string,
  findingIds: string[],
): Promise<void> {
  try {
    deps.academy.updateJob(jobId, 'optimize', '正在生成优化方案')
    const domain = deps.academy.getDomain(userId, domainId)
    if (!domain) throw new Error('课程不存在')
    const audit = auditJobId ? deps.academy.getJob(userId, auditJobId) : undefined
    const report = audit?.result_json
      ? (JSON.parse(String(audit.result_json)) as {
          findings?: { id: string; nodeKey?: string; suggestion: string }[]
        })
      : { findings: [] }
    const selected = (report.findings ?? []).filter((item) => findingIds.includes(item.id))
    const patches = selected.map((finding, index) => {
      const nodeKey = finding.nodeKey ?? ''
      const before = domain.nodes[nodeKey] ?? {}
      return {
        id: `patch-${index + 1}`,
        findingId: finding.id,
        nodeKey,
        nodeTitle: nodeKey,
        before,
        after: {
          ...before,
          coreConcepts:
            'coreConcepts' in before &&
            Array.isArray(before.coreConcepts) &&
            before.coreConcepts.length
              ? before.coreConcepts
              : ['核心概念'],
          exerciseIdeas:
            'exerciseIdeas' in before &&
            Array.isArray(before.exerciseIdeas) &&
            before.exerciseIdeas.length
              ? before.exerciseIdeas
              : [finding.suggestion],
        },
        summary: finding.suggestion,
      }
    })
    deps.academy.finishJob(
      jobId,
      { domainId, baseTreeVersion: domain.treeVersion, patches },
      '优化方案已生成',
    )
  } catch (cause) {
    deps.academy.failJob(jobId, cause instanceof Error ? cause.message : '优化失败')
  }
}

function camelSpec(after: Record<string, unknown>) {
  return {
    coreConcepts: (after.coreConcepts ?? after.core_concepts) as string[] | undefined,
    commonMistakes: (after.commonMistakes ?? after.common_mistakes) as string[] | undefined,
    boundaries: after.boundaries as string[] | undefined,
    exerciseIdeas: (after.exerciseIdeas ?? after.exercise_ideas) as string[] | undefined,
    gradingHints: (after.gradingHints ?? after.grading_hints) as string[] | undefined,
  }
}

async function readSource(request: Request): Promise<{
  topic: string
  goal: string
  text: string
  kind: string
  filename: string
  url: string
}> {
  const contentType = request.headers.get('content-type') ?? ''
  if (contentType.includes('multipart/form-data')) {
    const form = await request.formData()
    const file = form.get('file')
    const topic = String(form.get('name') ?? '')
    const goal = String(form.get('goal') ?? '')
    if (file && typeof file !== 'string') {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const pdf =
        file.name.toLowerCase().endsWith('.pdf') ||
        Buffer.from(bytes).subarray(0, 4).toString() === '%PDF'
      const text = pdf ? await extractPdfText(bytes) : Buffer.from(bytes).toString('utf8')
      return {
        topic: topic || file.name.replace(/\.pdf$/i, ''),
        goal,
        text,
        kind: pdf ? 'pdf' : 'file',
        filename: file.name,
        url: '',
      }
    }
    return { topic, goal, text: '', kind: 'text', filename: '', url: '' }
  }
  const body = (await request.json()) as {
    url?: string
    name?: string
    goal?: string
    text?: string
  }
  if (body.url) {
    const parsed = new URL(body.url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('只支持 http 或 https 网页')
    }
    const page = await fetchPublicPage(parsed.href)
    const bytes = new Uint8Array(await page.arrayBuffer())
    if (bytes.byteLength > 2_000_000) throw new Error('网页内容过大')
    const html = new TextDecoder().decode(bytes)
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return {
      topic: body.name?.trim() || body.url,
      goal: body.goal ?? '',
      text,
      kind: 'url',
      filename: '',
      url: body.url,
    }
  }
  return {
    topic: body.name?.trim() || '未命名资料',
    goal: body.goal ?? '',
    text: body.text ?? '',
    kind: 'text',
    filename: body.name ?? '',
    url: '',
  }
}

function skillPackFiles(assetsDir: string) {
  const files: { name: string; data: string }[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else files.push({ name: relative(assetsDir, path), data: readFileSync(path, 'utf8') })
    }
  }
  walk(assetsDir)
  return files
}

async function startPlanning(deps: ApiDeps, userId: string, body: { forceNew?: boolean }) {
  if (!userId) throw new Error('请先选择学习角色')
  if (!body.forceNew) {
    const existing = deps.academy.db.get<Record<string, unknown>>(
      `SELECT * FROM planning_sessions WHERE user_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1`,
      [userId],
    )
    if (existing) {
      return {
        sessionId: existing.id,
        phase: planningPhase(existing.phase),
        resumed: true,
        messages: planningMessages(deps.academy, String(existing.id)),
        plan: parsePlan(String(existing.plan_json ?? '{}')),
      }
    }
  }
  const id = `plan-${Date.now()}`
  const created = new Date().toISOString()
  deps.academy.db.run(
    `INSERT INTO planning_sessions (id, user_id, phase, created_at, updated_at) VALUES (?, ?, 'intake', ?, ?)`,
    [id, userId, created, created],
  )
  const signals = listOpenChatSignals(deps.academy, userId)
  const hint =
    signals.length > 0
      ? `日常对话里反复出现：${signals.map((item) => item.concept).join('、')}。可以问要不要从这里开始，但不要强迫。`
      : ''
  const content = await deps.complete()(
    `你是行动助手。先倾听学员当前卡住的事，用一两句中文邀请他继续说。不要急着给方案。${hint}`,
    [],
  )
  deps.academy.db.run(
    'INSERT INTO planning_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)',
    [id, 'assistant', content, created],
  )
  return {
    sessionId: id,
    phase: 'intake',
    resumed: false,
    content,
    messages: planningMessages(deps.academy, id),
  }
}

async function planningMessage(deps: ApiDeps, userId: string, sessionId: string, content: string) {
  const session = deps.academy.db.get<Record<string, unknown>>(
    'SELECT * FROM planning_sessions WHERE id = ? AND user_id = ?',
    [sessionId, userId],
  )
  if (!session) throw new Error('会话不存在')
  const stamp = new Date().toISOString()
  deps.academy.db.run(
    'INSERT INTO planning_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)',
    [sessionId, 'user', content, stamp],
  )
  const history = planningMessages(deps.academy, sessionId)
  const phase = planningPhase(session.phase)
  if (phase === 'plan_ready' && !wantsPlanUpdate(content)) {
    const raw = await deps.complete()(
      '你是行动助手。方案已经给出。只输出 JSON：reply。继续陪学员聊当前安排，不要重写整份计划。',
      history.map((item) => ({
        role: item.role === 'user' ? ('user' as const) : ('assistant' as const),
        text: item.content,
      })),
    )
    let reply = '我在听，你可以继续说。'
    try {
      const turn = extractJson(raw) as { reply?: string }
      reply = String(turn.reply ?? '').trim() || reply
    } catch {
      reply = raw.trim() || reply
    }
    deps.academy.db.run(
      'INSERT INTO planning_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)',
      [sessionId, 'assistant', reply, stamp],
    )
    return { role: 'assistant', content: reply, phase: 'plan_ready', synthesized: false }
  }
  const wantsPlan =
    wantsPlanUpdate(content) || /方案|规划|计划/.test(content) || history.length >= 4
  if (!wantsPlan) {
    const raw = await deps.complete()(
      '你是行动助手。只输出 JSON：reply, ready_to_plan。继续倾听并最多追问两个问题。',
      history.map((item) => ({
        role: item.role === 'user' ? ('user' as const) : ('assistant' as const),
        text: item.content,
      })),
    )
    const turn = extractJson(raw) as { reply?: string; ready_to_plan?: boolean }
    const reply = String(turn.reply ?? '').trim() || '我在听，你可以继续说。'
    deps.academy.db.run(
      'INSERT INTO planning_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)',
      [sessionId, 'assistant', reply, stamp],
    )
    if (!turn.ready_to_plan) {
      return { role: 'assistant', content: reply, phase: 'intake', synthesized: false }
    }
  }
  const domains = deps.academy.listDomains(userId)
  const raw = await deps.complete()(
    '根据对话生成行动规划。只输出 JSON：situation_summary, focus, clear_first, matrix, action_plan, learning_focus, mindset_note。matched_domain_id 必须来自给定课程。',
    [
      {
        role: 'user',
        text: `${history.map((item) => `${item.role}: ${item.content}`).join('\n')}\n课程：${domains
          .map((item) => `${item.id}:${item.name}`)
          .join('；')}`,
      },
    ],
  )
  const plan = extractJson(raw) as Record<string, unknown>
  deps.academy.db.run(
    `UPDATE planning_sessions SET phase = 'plan_ready', plan_json = ?, updated_at = ? WHERE id = ?`,
    [JSON.stringify(plan), stamp, sessionId],
  )
  const reply = String(plan.situation_summary ?? '规划已经整理好。')
  deps.academy.db.run(
    'INSERT INTO planning_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)',
    [sessionId, 'assistant', reply, stamp],
  )
  return { role: 'assistant', content: reply, phase: 'plan_ready', synthesized: true, plan }
}

function planningMessages(academy: Academy, sessionId: string) {
  return academy.db
    .all<Record<string, unknown>>(
      'SELECT id, session_id, role, content FROM planning_messages WHERE session_id = ? ORDER BY id',
      [sessionId],
    )
    .map((row) => ({
      id: Number(row.id),
      sessionId: String(row.session_id),
      role: String(row.role),
      content: String(row.content),
    }))
}

function parsePlan(raw: string) {
  try {
    const plan = JSON.parse(raw) as Record<string, unknown>
    return plan.situation_summary ? plan : null
  } catch {
    return null
  }
}

function getPlanning(academy: Academy, userId: string, sessionId: string) {
  const session = academy.db.get<Record<string, unknown>>(
    'SELECT * FROM planning_sessions WHERE id = ? AND user_id = ?',
    [sessionId, userId],
  )
  if (!session) throw new Error('会话不存在')
  return {
    sessionId: session.id,
    phase: planningPhase(session.phase),
    status: session.status,
    messages: planningMessages(academy, sessionId),
    plan: parsePlan(String(session.plan_json ?? '{}')),
  }
}

function patchPlanningFocus(academy: Academy, userId: string, sessionId: string, body: unknown) {
  const session = academy.db.get<Record<string, unknown>>(
    'SELECT * FROM planning_sessions WHERE id = ? AND user_id = ?',
    [sessionId, userId],
  )
  if (!session) throw new Error('会话不存在')
  const plan = (parsePlan(String(session.plan_json ?? '{}')) ?? {}) as Record<string, unknown>
  const patch = body as {
    north_star_pinned?: boolean
    north_star?: string
    checked?: Record<string, boolean>
  }
  const focus = (plan.focus as Record<string, unknown> | undefined) ?? {}
  if (patch.north_star) focus.north_star = patch.north_star
  plan.focus = focus
  plan.ui_state = {
    ...((plan.ui_state as Record<string, unknown> | undefined) ?? {}),
    north_star_pinned: patch.north_star_pinned,
    checked: patch.checked,
  }
  academy.db.run('UPDATE planning_sessions SET plan_json = ?, updated_at = ? WHERE id = ?', [
    JSON.stringify(plan),
    new Date().toISOString(),
    sessionId,
  ])
  return { sessionId, plan }
}

async function asideExplain(
  deps: ApiDeps,
  userId: string,
  body: {
    domainId?: string
    nodeKey?: string
    coachSessionId?: string
    anchorText?: string
    intent?: string
  },
) {
  const anchor = String(body.anchorText ?? '').trim()
  if (!anchor) throw new Error('anchorText 不能为空')
  const normalized = anchor.toLowerCase()
  const cached = deps.academy.db.get<Record<string, unknown>>(
    'SELECT * FROM term_cards WHERE user_id = ? AND domain_id = ? AND normalized_term = ?',
    [userId, body.domainId ?? '', normalized],
  )
  if (cached) {
    deps.academy.db.run(
      'UPDATE term_cards SET hit_count = hit_count + 1, last_hit_at = ? WHERE id = ?',
      [new Date().toISOString(), Number(cached.id)],
    )
    const card = JSON.parse(String(cached.card_json))
    return {
      cached: true,
      card,
      markdown: String(card.explanation ?? card.oneLiner ?? ''),
      hitCount: Number(cached.hit_count) + 1,
    }
  }
  const raw = await deps.complete()(
    '解释学员划选的术语。只输出 JSON：term, originalText, oneLiner, explanation, analogy, relationToLesson, prerequisites, confidenceHint。',
    [{ role: 'user', text: `术语：${anchor}\n意图：${body.intent ?? 'what'}` }],
  )
  const card = extractJson(raw) as Record<string, unknown>
  const stamp = new Date().toISOString()
  deps.academy.db.run(
    `INSERT INTO term_cards (user_id, domain_id, node_key, normalized_term, original_text, card_json, last_hit_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId,
      body.domainId ?? '',
      body.nodeKey ?? '',
      normalized,
      anchor,
      JSON.stringify(card),
      stamp,
      stamp,
    ],
  )
  const markdown = String(card.explanation ?? card.oneLiner ?? '')
  const intent = String(body.intent ?? 'what')
  const label = intent === 'expand' ? '展开讲' : intent === 'reading' ? '怎么读' : '这是什么'
  deps.academy.db.run(
    `INSERT INTO aside_messages (user_id, domain_id, node_key, coach_session_id, role, content, anchor_text, intent, created_at)
     VALUES (?, ?, ?, ?, 'user', ?, ?, ?, ?)`,
    [
      userId,
      body.domainId ?? '',
      body.nodeKey ?? '',
      body.coachSessionId ?? '',
      `[${label}] ${anchor}`,
      anchor,
      intent,
      stamp,
    ],
  )
  deps.academy.db.run(
    `INSERT INTO aside_messages (user_id, domain_id, node_key, coach_session_id, role, content, anchor_text, intent, created_at)
     VALUES (?, ?, ?, ?, 'assistant', ?, ?, ?, ?)`,
    [
      userId,
      body.domainId ?? '',
      body.nodeKey ?? '',
      body.coachSessionId ?? '',
      markdown,
      anchor,
      intent,
      stamp,
    ],
  )
  const prerequisites = Array.isArray(card.prerequisites)
    ? card.prerequisites.map((item) => String(item).trim()).filter(Boolean)
    : []
  for (const concept of prerequisites) {
    const matched = deps.academy.matchConceptToNode(userId, body.domainId ?? '', concept)
    deps.academy.upsertGap({
      userId,
      domainId: body.domainId ?? '',
      nodeKey: body.nodeKey ?? '',
      concept,
      source: 'aside_lookup',
      reason: `查询「${String(card.term ?? anchor)}」时推断缺少前置`,
      matchedDomainId: matched ? (body.domainId ?? '') : '',
      matchedNodeKey: matched,
    })
  }
  return {
    cached: false,
    card,
    markdown,
    hitCount: 1,
  }
}

function listAsideTerms(academy: Academy, userId: string, domainId: string) {
  const rows = domainId
    ? academy.db.all<Record<string, unknown>>(
        'SELECT * FROM term_cards WHERE user_id = ? AND domain_id = ? ORDER BY last_hit_at DESC',
        [userId, domainId],
      )
    : academy.db.all<Record<string, unknown>>(
        'SELECT * FROM term_cards WHERE user_id = ? ORDER BY last_hit_at DESC',
        [userId],
      )
  return rows.map((row) => {
    const card = JSON.parse(String(row.card_json || '{}')) as { term?: string; oneLiner?: string }
    return {
      id: Number(row.id),
      domainId: String(row.domain_id),
      nodeKey: String(row.node_key || '') || undefined,
      normalizedTerm: String(row.normalized_term),
      originalText: String(row.original_text),
      hitCount: Number(row.hit_count),
      lastHitAt: String(row.last_hit_at),
      term: card.term,
      oneLiner: card.oneLiner,
      card,
    }
  })
}

function listAsideMessages(academy: Academy, userId: string, domainId: string) {
  const rows = domainId
    ? academy.db.all<Record<string, unknown>>(
        'SELECT * FROM aside_messages WHERE user_id = ? AND domain_id = ? ORDER BY id',
        [userId, domainId],
      )
    : academy.db.all<Record<string, unknown>>(
        'SELECT * FROM aside_messages WHERE user_id = ? ORDER BY id',
        [userId],
      )
  return rows.map((row) => ({
    id: Number(row.id),
    userId: String(row.user_id),
    domainId: String(row.domain_id),
    nodeKey: String(row.node_key || '') || undefined,
    role: String(row.role),
    content: String(row.content),
    anchorText: String(row.anchor_text || '') || undefined,
    intent: String(row.intent || '') || undefined,
    createdAt: String(row.created_at),
  }))
}

function listAsideGaps(academy: Academy, userId: string, domainId: string) {
  const rows = domainId
    ? academy.db.all<Record<string, unknown>>(
        'SELECT * FROM knowledge_gaps WHERE user_id = ? AND domain_id = ? AND resolved_at IS NULL ORDER BY last_hit_at DESC',
        [userId, domainId],
      )
    : academy.db.all<Record<string, unknown>>(
        'SELECT * FROM knowledge_gaps WHERE user_id = ? AND resolved_at IS NULL ORDER BY last_hit_at DESC',
        [userId],
      )
  return rows.map((row) => ({
    id: Number(row.id),
    userId: String(row.user_id),
    domainId: String(row.domain_id),
    nodeKey: String(row.node_key || '') || undefined,
    concept: String(row.concept),
    source: String(row.source),
    hitCount: Number(row.hit_count),
    severity: Number(row.severity),
    matchedDomainId: String(row.matched_domain_id || '') || undefined,
    matchedNodeKey: String(row.matched_node_key || '') || undefined,
    reason: String(row.reason || '') || undefined,
    lastHitAt: String(row.last_hit_at),
  }))
}

function lastLessonFromSession(
  academy: Academy,
  session: NonNullable<ReturnType<Academy['getSession']>>,
) {
  const domain = academy.getDomain(session.userId, session.domainId)
  const lit = session.phase === 'completed' || session.status === 'completed'
  const started = academy.messages(session.id).length > 0
  return {
    domainId: session.domainId,
    domainName: domain?.name ?? '',
    nodeKey: session.nodeKey,
    nodeTitle: domain ? nodeTitle(domain, session.nodeKey) : session.nodeKey,
    sessionId: session.id,
    phase: session.phase,
    status: lit ? 'completed' : session.status,
    lastActiveAt: session.updatedAt,
    canResume: session.status === 'active' && !lit && started,
  }
}

function learningShortcuts(academy: Academy, uid: string) {
  const domains = academy.listDomains(uid)
  const access = academy.db.get<{ domain_id: string; node_key: string; accessed_at: string }>(
    'SELECT domain_id, node_key, accessed_at FROM user_domain_access WHERE user_id = ? ORDER BY accessed_at DESC LIMIT 1',
    [uid],
  )
  const studied = academy.lastStudiedSession(uid)
  const useAccess =
    Boolean(access?.accessed_at) && (!studied || access!.accessed_at >= studied.updatedAt)
  let lastLesson:
    | ReturnType<typeof lastLessonFromSession>
    | {
        domainId: string
        domainName: string
        nodeKey: string
        nodeTitle: string
        sessionId: string
        phase: string
        status: string
        lastActiveAt: string
        canResume: boolean
      }
    | null = null
  if (useAccess && access) {
    const domain = academy.getDomain(uid, access.domain_id)
    const session = access.node_key
      ? academy.latestSession(uid, access.domain_id, access.node_key)
      : academy.latestSessionInDomain(uid, access.domain_id)
    if (session) {
      lastLesson = lastLessonFromSession(academy, session)
      lastLesson.domainName = domain?.name ?? lastLesson.domainName
      if (access.accessed_at > lastLesson.lastActiveAt) lastLesson.lastActiveAt = access.accessed_at
    } else if (domain) {
      lastLesson = {
        domainId: domain.id,
        domainName: domain.name,
        nodeKey: access.node_key,
        nodeTitle: access.node_key ? nodeTitle(domain, access.node_key) : '',
        sessionId: '',
        phase: '',
        status: '',
        lastActiveAt: access.accessed_at,
        canResume: false,
      }
    }
  } else if (studied) {
    lastLesson = lastLessonFromSession(academy, studied)
  }
  const used = new Set<string>()
  if (lastLesson?.domainId) used.add(lastLesson.domainId)
  const recommendations: Record<string, unknown>[] = []
  const planning = academy.db.get<{ plan_json: string }>(
    `SELECT plan_json FROM planning_sessions WHERE user_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1`,
    [uid],
  )
  if (planning) {
    try {
      const plan = JSON.parse(planning.plan_json) as {
        focus?: {
          today_learning?: {
            matched_domain_id?: string
            matchedDomainId?: string
            matched_node_key?: string
            matchedNodeKey?: string
            matched_node_title?: string
            title?: string
            minutes?: number
          }
          todayLearning?: {
            matchedDomainId?: string
            matchedNodeKey?: string
            matchedNodeTitle?: string
            title?: string
            minutes?: number
          }
        }
      }
      const today = plan.focus?.todayLearning ?? plan.focus?.today_learning
      const domainId = String(
        today && 'matchedDomainId' in today
          ? (today.matchedDomainId ?? '')
          : ((today as { matched_domain_id?: string } | undefined)?.matched_domain_id ?? ''),
      )
      const domain = domains.find((item) => item.id === domainId)
      if (domain && today) {
        const progress = academy.progress(uid, domain.id)
        const nodeKey = String(
          ('matchedNodeKey' in today ? today.matchedNodeKey : undefined) ??
            ('matched_node_key' in today ? today.matched_node_key : '') ??
            '',
        )
        recommendations.push({
          source: 'planning',
          domainId: domain.id,
          domainName: domain.name,
          title: today.title,
          nodeKey: nodeKey || undefined,
          nodeTitle:
            ('matchedNodeTitle' in today ? today.matchedNodeTitle : undefined) ||
            (nodeKey ? nodeTitle(domain, nodeKey) : undefined),
          minutes: today.minutes && today.minutes > 0 ? today.minutes : 15,
          completed: progress.filter((row) => row.status === 'completed').length,
          nodeTotal: domain.tree.layers.reduce((sum, layer) => sum + layer.nodes.length, 0),
        })
        used.add(domain.id)
      }
    } catch {
      // 规划 JSON 损坏时跳过这条推荐
    }
  }
  if (recommendations.length < 2) {
    const signal = listOpenChatSignals(academy, uid, 1)[0]
    if (signal) {
      recommendations.push({
        source: 'chat',
        domainId: '',
        domainName: signal.concept,
        title: '对话里反复出现',
        reason: `日常对话里反复碰到「${signal.concept}」`,
        minutes: 15,
        completed: 0,
        nodeTotal: 0,
      })
    }
  }
  if (recommendations.length < 2) {
    const gaps = academy.db.all<Record<string, unknown>>(
      `SELECT * FROM knowledge_gaps WHERE user_id = ? AND resolved_at IS NULL ORDER BY last_hit_at DESC LIMIT 15`,
      [uid],
    )
    for (const gap of gaps) {
      const domainId = String(gap.matched_domain_id || gap.domain_id || '')
      if (!domainId || used.has(domainId)) continue
      const domain = domains.find((item) => item.id === domainId)
      if (!domain) continue
      const progress = academy.progress(uid, domain.id)
      const total = domain.tree.layers.reduce((sum, layer) => sum + layer.nodes.length, 0)
      const completed = progress.filter((row) => row.status === 'completed').length
      if (total > 0 && completed >= total) continue
      const nodeKey =
        String(gap.matched_node_key || '') ||
        academy.matchConceptToNode(uid, domain.id, String(gap.concept))
      recommendations.push({
        source: 'gap',
        domainId: domain.id,
        domainName: domain.name,
        title: '补知识缺口',
        nodeKey: nodeKey || undefined,
        nodeTitle: nodeKey ? nodeTitle(domain, nodeKey) : undefined,
        completed,
        nodeTotal: total,
        reason: String(gap.reason || `你查过「${String(gap.concept)}」，建议先补这块`),
        minutes: 15,
      })
      used.add(domain.id)
      break
    }
  }
  const ranked = domains
    .filter((domain) => {
      if (used.has(domain.id)) return false
      const total = domain.tree.layers.reduce((sum, layer) => sum + layer.nodes.length, 0)
      const completed = academy
        .progress(uid, domain.id)
        .filter((row) => row.status === 'completed').length
      return total > 0 && completed < total
    })
    .sort((left, right) => {
      const leftStarted = academy.progress(uid, left.id).some((row) => row.status === 'completed')
      const rightStarted = academy.progress(uid, right.id).some((row) => row.status === 'completed')
      if (leftStarted !== rightStarted) return leftStarted ? -1 : 1
      return right.createdAt.localeCompare(left.createdAt)
    })
  for (const domain of ranked) {
    if (recommendations.length >= 2) break
    const progress = academy.progress(uid, domain.id)
    recommendations.push({
      source: 'progress',
      domainId: domain.id,
      domainName: domain.name,
      completed: progress.filter((row) => row.status === 'completed').length,
      nodeTotal: domain.tree.layers.reduce((sum, layer) => sum + layer.nodes.length, 0),
    })
  }
  return {
    hasCourses: domains.length > 0,
    lastLesson,
    recommendations,
  }
}

function migrateProfile(academy: Academy, uid: string) {
  const user = academy.getUser(uid)
  if (!user) throw new Error('请先选择学习角色')
  const legacy = user.profileSummary.trim()
  if (!legacy && !user.profileBackground) return user
  let background = user.profileBackground || legacy
  for (const marker of ['【进展】', '【目标】']) {
    const index = background.indexOf(marker)
    if (index >= 0) background = background.slice(0, index).trim()
  }
  background = background.replace(/^【背景】/, '').trim()
  let goal = user.profileGoal
  if (!goal) {
    for (const marker of ['【目标】', '【进展】']) {
      const index = legacy.indexOf(marker)
      if (index >= 0) {
        goal = legacy.slice(index + marker.length).trim()
        break
      }
    }
  }
  academy.saveProfile(uid, {
    profileSummary: user.profileSummary,
    profileBackground: background,
    profileGoal: goal,
    profilePreference: user.profilePreference,
  })
  return academy.getUser(uid)!
}
