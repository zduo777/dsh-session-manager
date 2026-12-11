/**
 * 会话管理插件的服务端入口。
 *
 * 只做四件事：
 *   1. 把「会话快照 + 投影缓存 + 工作区 + 标签」拼成一份总览；
 *   2. 收标签、备注，落在插件自己的数据目录；
 *   3. 批量归档 / 取消归档；
 *   4. 把选中的会话导出成 Markdown，或整体搬进可恢复的回收站。
 *
 * 不读会话日志也能出总览；只有导出和内容搜索才会真的打开日志。
 */
import { mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { buildOverview, describeSchedule, summarizeSchedules } from './overview.js'
import { exportFileName, renderSessionMarkdown } from './markdown.js'
import { createOutcomeStore, summarizeForRow } from './outcomes.js'
import { createSyncer } from './sync.js'
import { createMetaStore } from './store.js'
import { createTrash, locateSessionDirs, sessionRootCandidates } from './trash.js'

export const name = 'qingchen-session-manager'
export const inject = ['webServer', 'connection', 'sessionPersistence', 'workspaceRegistry']

const PREFIX = '/api/qingchen-session-manager'
const MAX_BODY = 512 * 1024
const MAX_EXPORT_SESSIONS = 30
const MAX_MARKDOWN_CHARS = 2_500_000

const json = (response, status, payload) => {
  const body = JSON.stringify(payload)
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(body)
}

const readBody = (request) =>
  new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('请求体过大。'), { status: 413 }))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) return resolve({})
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON。'), { status: 400 }))
      }
    })
    request.on('error', reject)
  })

const idsOf = (value) =>
  Array.isArray(value)
    ? [...new Set(value.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim()))]
    : []

/** 服务可能没装：拿不到就当没有，不影响别处。 */
const optional = (ctx, key) => {
  try {
    return ctx.get?.(key) ?? undefined
  } catch {
    return undefined
  }
}

export function apply(ctx, config) {
  const dataDir =
    typeof config?.root === 'string' && config.root.trim()
      ? config.root.trim()
      : join(homedir(), '.dsh', 'session-manager')
  const sessionsRoot =
    typeof config?.sessionsRoot === 'string' && config.sessionsRoot.trim() ? config.sessionsRoot.trim() : ''
  const metaStore = createMetaStore(dataDir)
  const outcomeStore = createOutcomeStore({ directory: dataDir })
  const syncRoot =
    sessionRootCandidates({ configured: sessionsRoot, home: homedir() }).find((candidate) => existsSync(candidate)) ?? ''
  const syncer = createSyncer({ root: syncRoot, dataDir, config: config?.sync ?? {} })
  const trash = createTrash(dataDir)

  /** 读投影缓存：标题、轮次、最近提问都来自这里，不打开日志。 */
  const readCache = (header) => {
    const cache = optional(ctx, 'sessionProjectionCache')
    if (cache === undefined || typeof cache.cachedSnapshot !== 'function') return undefined
    let snapshot
    try {
      snapshot = cache.cachedSnapshot(header)
    } catch {
      return undefined
    }
    const values = snapshot?.values ?? snapshot
    if (!values || typeof values !== 'object') return undefined
    return {
      title: typeof values.title === 'string' ? values.title : undefined,
      sessionStats: values.sessionStats,
      sessionListMetadata: values.sessionListMetadata
    }
  }

  const readScheduleCatalog = async () => {
    const scheduleService = optional(ctx, 'schedule')
    if (!scheduleService || typeof scheduleService.catalog !== 'function') return []
    try {
      const tasks = await scheduleService.catalog()
      return Array.isArray(tasks) ? tasks : []
    } catch {
      return []
    }
  }

  const buildState = async () => {
    const [snapshots, meta, scheduleTasks] = await Promise.all([
      ctx.sessionPersistence.list(),
      metaStore.all(),
      readScheduleCatalog()
    ])
    const registry = ctx.workspaceRegistry
    const workspaces = registry.list().map((workspace) => ({
      id: workspace.id,
      title: workspace.title,
      path: workspace.path
    }))
    const liveSessions = optional(ctx, 'sessions')
    const liveIds = new Set(
      (liveSessions && typeof liveSessions.list === 'function' ? liveSessions.list() : []).map((session) => session.id)
    )
    const overview = buildOverview({
      snapshots,
      liveIds,
      archivedIds: new Set(registry.archivedSessionIds ?? []),
      pinnedIds: new Set(registry.pinnedSessionIds ?? []),
      workspaces,
      readCache,
      meta,
      schedules: summarizeSchedules(scheduleTasks)
    })
    return { overview, workspaces, scheduleTasks }
  }

  const handleOverview = async () => {
    const { overview, workspaces } = await buildState()
    const query = optional(ctx, 'sessionQuery')
    return json200({
      ...overview,
      generatedAt: Date.now(),
      dataDir,
      workspaceRecords: workspaces,
      availability: {
        projectionCache: optional(ctx, 'sessionProjectionCache') !== undefined,
        contentSearch: Boolean(query && typeof query.searchSessions === 'function'),
        schedules: optional(ctx, 'schedule') !== undefined,
        canTrash: true
      }
    })
  }

  const json200 = (payload) => ({ status: 200, payload })

  const handleMeta = async (request) => {
    const body = await readBody(request)
    const id = typeof body.id === 'string' ? body.id.trim() : ''
    if (!id) return { status: 400, payload: { error: '缺少会话 id。' } }
    const patch = {}
    if (body.tags !== undefined) patch.tags = body.tags
    if (body.note !== undefined) patch.note = body.note
    const entry = await metaStore.update(id, patch)
    return { status: 200, payload: { ok: true, id, entry } }
  }

  const handleArchive = async (request) => {
    const body = await readBody(request)
    const ids = idsOf(body.ids)
    const archived = body.archived !== false
    if (ids.length === 0) return { status: 400, payload: { error: '没有选中会话。' } }
    const changed = []
    const failed = []
    for (const id of ids) {
      try {
        if (archived) await ctx.workspaceRegistry.archiveSession(id, { stopActivity: true })
        else await ctx.workspaceRegistry.unarchiveSession(id)
        changed.push(id)
      } catch (error) {
        failed.push({ id, error: error?.message ?? String(error) })
      }
    }
    return { status: 200, payload: { changed, failed } }
  }

  const handleExport = async (request) => {
    const body = await readBody(request)
    const ids = idsOf(body.ids).slice(0, MAX_EXPORT_SESSIONS)
    if (ids.length === 0) return { status: 400, payload: { error: '没有选中会话。' } }
    const query = optional(ctx, 'sessionQuery')
    if (!query || typeof query.readSession !== 'function') {
      return { status: 503, payload: { error: '会话读取服务不可用，暂时无法导出。' } }
    }
    const { overview } = await buildState()
    const byId = new Map(overview.sessions.map((row) => [row.id, row]))
    const documents = []
    const failed = []
    for (const id of ids) {
      try {
        const snapshot = await query.readSession(id)
        const row = byId.get(id)
        let markdown = renderSessionMarkdown({
          session: snapshot.session ?? snapshot.header,
          events: snapshot.events ?? [],
          meta: { tags: row?.tags ?? [], note: row?.note ?? '' },
          workspaceTitle: row?.workspaceTitle ?? '',
          title: row?.title || '未命名会话'
        })
        if (markdown.length > MAX_MARKDOWN_CHARS) {
          markdown = `${markdown.slice(0, MAX_MARKDOWN_CHARS)}\n\n> 内容过长，已按 ${MAX_MARKDOWN_CHARS} 字符截断。\n`
        }
        documents.push({
          id,
          title: row?.title || '未命名会话',
          fileName: exportFileName(row?.title, snapshot.session?.createdAt ?? row?.createdAt, id),
          markdown
        })
      } catch (error) {
        failed.push({ id, error: error?.message ?? String(error) })
      }
    }
    return { status: 200, payload: { documents, failed } }
  }

  /** 内容搜索：走平台全文索引；不可用时由面板退回标题筛选。 */
  const handleSearch = async (request) => {
    const body = await readBody(request)
    const term = typeof body.query === 'string' ? body.query.trim() : ''
    if (!term) return { status: 200, payload: { ids: [], contentSearch: true } }
    const query = optional(ctx, 'sessionQuery')
    if (!query || typeof query.searchSessions !== 'function') {
      return { status: 200, payload: { ids: [], contentSearch: false } }
    }
    try {
      const page = await query.searchSessions({ query: term, limit: 200 })
      const items = page?.items ?? page?.hits ?? page?.results ?? []
      const ids = []
      for (const item of Array.isArray(items) ? items : []) {
        const id = item?.session?.id ?? item?.sessionId ?? item?.id
        if (typeof id === 'string') ids.push(id)
      }
      return { status: 200, payload: { ids: [...new Set(ids)], contentSearch: true } }
    } catch (error) {
      return {
        status: 200,
        payload: { ids: [], contentSearch: false, reason: error?.message ?? String(error) }
      }
    }
  }

  const handleTrash = async (request) => {
    const body = await readBody(request)
    const ids = idsOf(body.ids)
    if (ids.length === 0) return { status: 400, payload: { error: '没有选中会话。' } }
    const liveSessions = optional(ctx, 'sessions')
    const live = new Set(
      (liveSessions && typeof liveSessions.list === 'function' ? liveSessions.list() : []).map((session) => session.id)
    )
    const roots = sessionRootCandidates({ configured: sessionsRoot, home: homedir() })
    const dirs = await locateSessionDirs(roots, ids)
    const { overview } = await buildState()
    const byId = new Map(overview.sessions.map((row) => [row.id, row]))
    const moved = []
    const failed = []
    for (const id of ids) {
      if (live.has(id)) {
        failed.push({ id, error: '会话正在运行，先停止再移入回收站。' })
        continue
      }
      const sourceDir = dirs.get(id)
      if (!sourceDir) {
        failed.push({ id, error: '找不到会话目录（可在插件配置里指定 sessionsRoot）。' })
        continue
      }
      try {
        const record = await trash.move({
          id,
          title: byId.get(id)?.title ?? '',
          sourceDir,
          bytes: byId.get(id)?.bytes ?? null
        })
        moved.push(record)
      } catch (error) {
        failed.push({ id, error: error?.message ?? String(error) })
      }
    }
    return { status: 200, payload: { moved, failed } }
  }

  /** 定时任务目录：给面板一个「所有任务 + 绑定会话」的视图。 */
  const handleSchedules = async () => {
    const { overview, scheduleTasks } = await buildState()
    const byId = new Map(overview.sessions.map((row) => [row.id, row]))
    const tasks = scheduleTasks
      .map((task) => {
        const row = byId.get(task.sessionId)
        const nextAt = typeof task.scheduledAt === 'string' ? Date.parse(task.scheduledAt) : NaN
        return {
          id: typeof task.id === 'string' ? task.id : '',
          title: typeof task.title === 'string' ? task.title : '',
          sessionId: typeof task.sessionId === 'string' ? task.sessionId : '',
          sessionTitle: row?.title || '未命名会话',
          workspaceTitle: row?.workspaceTitle ?? '',
          rule: describeSchedule(task),
          status: task.status === 'inactive' ? 'inactive' : 'active',
          nextAt: Number.isFinite(nextAt) ? nextAt : null,
          lastDeliveredAt:
            typeof task.lastDelivery?.deliveredAt === 'string' ? Date.parse(task.lastDelivery.deliveredAt) : null
        }
      })
      .sort((left, right) => {
        if (left.status !== right.status) return left.status === 'inactive' ? 1 : -1
        return (left.nextAt ?? Infinity) - (right.nextAt ?? Infinity)
      })
    return { status: 200, payload: { tasks, available: optional(ctx, 'schedule') !== undefined } }
  }

  /** 批量删除定时任务：先用目录把 id 映射回绑定会话，再逐条删。 */
  const handleSchedulesDelete = async (request) => {
    const body = await readBody(request)
    const ids = idsOf(body.ids)
    if (ids.length === 0) return { status: 400, payload: { error: '没有选中任务。' } }
    const scheduleService = optional(ctx, 'schedule')
    if (!scheduleService || typeof scheduleService.delete !== 'function') {
      return { status: 503, payload: { error: '定时任务服务不可用。' } }
    }
    const tasks = await readScheduleCatalog()
    const binding = new Map(tasks.map((task) => [task.id, task.sessionId]))
    const deleted = []
    const failed = []
    for (const id of ids) {
      const sessionId = binding.get(id)
      if (typeof sessionId !== 'string') {
        failed.push({ id, error: '任务不存在或已被删除。' })
        continue
      }
      try {
        const result = await scheduleService.delete({ sessionId, id })
        if (result?.deleted === true) deleted.push(id)
        else failed.push({ id, error: result?.code === 'schedule_not_found' ? '任务不存在。' : '删除未生效。' })
      } catch (error) {
        failed.push({ id, error: error?.message ?? String(error) })
      }
    }
    return { status: 200, payload: { deleted, failed } }
  }

  /** 会话结束状态：扫日志里最后一条 turn/end 的原因，按 revision 缓存。 */
  const handleOutcomes = async () => {
    const snapshots = await ctx.sessionPersistence.list()
    const ids = snapshots.map((snapshot) => snapshot?.header?.id).filter((id) => typeof id === 'string')
    const roots = sessionRootCandidates({ configured: sessionsRoot, home: homedir() })
    const dirs = await locateSessionDirs(roots, ids)
    const entries = await outcomeStore.refresh(dirs)
    const items = {}
    for (const [id, entry] of Object.entries(entries)) items[id] = summarizeForRow(entry)
    return {
      status: 200,
      payload: { items, scannedAt: Date.now(), covered: Object.keys(items).length, total: ids.length }
    }
  }

  const handleSyncStatus = async () => ({ status: 200, payload: await syncer.status() })

  const handleSyncCheck = async () => ({ status: 200, payload: await syncer.check() })

  const handleSyncRemote = async () => ({ status: 200, payload: await syncer.remoteSessions() })

  const handleSyncPull = async (request) => {
    const body = await readBody(request)
    const options = { overwrite: body.overwrite === true }
    // 按工作区整组拉回：远端相对路径的第一段就是工作区目录
    if (typeof body.workspace === 'string' && body.workspace) {
      const result = await syncer.pullWorkspace(body.workspace, options)
      return { status: 200, payload: result }
    }
    const rels = Array.isArray(body.rels) ? body.rels.filter((rel) => typeof rel === 'string') : []
    if (rels.length === 0) return { status: 400, payload: { error: '没有选中要恢复的会话。' } }
    const result = await syncer.pull(rels, options)
    return { status: 200, payload: result }
  }

  const handleSyncRun = async () => {
    void syncer.run().catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 20))
    return { status: 202, payload: { started: true, status: await syncer.status() } }
  }

  const handleTrashList = async () => {
    const items = await trash.list()
    return { status: 200, payload: { items } }
  }

  const handleRestore = async (request) => {
    const body = await readBody(request)
    const ids = idsOf(body.ids)
    if (ids.length === 0) return { status: 400, payload: { error: '没有选中条目。' } }
    const restored = []
    const failed = []
    for (const id of ids) {
      try {
        await trash.restore(id)
        restored.push(id)
      } catch (error) {
        failed.push({ id, error: error?.message ?? String(error) })
      }
    }
    return { status: 200, payload: { restored, failed } }
  }

  const handlePurge = async (request) => {
    const body = await readBody(request)
    const ids = idsOf(body.ids)
    const purged = []
    const failed = []
    for (const id of ids) {
      try {
        await trash.purge(id)
        purged.push(id)
      } catch (error) {
        failed.push({ id, error: error?.message ?? String(error) })
      }
    }
    return { status: 200, payload: { purged, failed } }
  }

  const route = async (request) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const path = url.pathname
    if (path === `${PREFIX}/overview` && request.method === 'GET') return handleOverview()
    if (path === `${PREFIX}/meta` && request.method === 'POST') return handleMeta(request)
    if (path === `${PREFIX}/archive` && request.method === 'POST') return handleArchive(request)
    if (path === `${PREFIX}/export` && request.method === 'POST') return handleExport(request)
    if (path === `${PREFIX}/search` && request.method === 'POST') return handleSearch(request)
    if (path === `${PREFIX}/schedules` && request.method === 'GET') return handleSchedules()
    if (path === `${PREFIX}/outcomes` && request.method === 'GET') return handleOutcomes()
    if (path === `${PREFIX}/sync` && request.method === 'GET') return handleSyncStatus()
    if (path === `${PREFIX}/sync/check` && request.method === 'GET') return handleSyncCheck()
    if (path === `${PREFIX}/sync/remote` && request.method === 'GET') return handleSyncRemote()
    if (path === `${PREFIX}/sync/pull` && request.method === 'POST') return handleSyncPull(request)
    if (path === `${PREFIX}/sync/run` && request.method === 'POST') return handleSyncRun()
    if (path === `${PREFIX}/schedules/delete` && request.method === 'POST') return handleSchedulesDelete(request)
    if (path === `${PREFIX}/trash` && request.method === 'POST') return handleTrash(request)
    if (path === `${PREFIX}/trash` && request.method === 'GET') return handleTrashList()
    if (path === `${PREFIX}/trash/restore` && request.method === 'POST') return handleRestore(request)
    if (path === `${PREFIX}/trash/purge` && request.method === 'POST') return handlePurge(request)
    return { status: 404, payload: { error: '接口不存在。' } }
  }

  const handler = async (request, response) => {
    try {
      if (typeof ctx.connection?.requestRejection === 'function') {
        const rejection = ctx.connection.requestRejection(request)
        if (rejection !== undefined) return json(response, rejection, { error: '请求被 DSH 拒绝。' })
      }
      const result = await route(request)
      json(response, result.status, result.payload)
    } catch (error) {
      const status = Number(error?.status) || 500
      json(response, status, { error: error?.message ?? '会话管理服务处理失败。' })
    }
  }

  ctx.effect(() => {
    const dispose = ctx.webServer.register({ kind: 'prefix', path: PREFIX, handler })
    return dispose
  }, 'qingchen-session-manager: api')

  ctx.effect(() => {
    const prepared = mkdir(dataDir, { recursive: true, mode: 0o700 }).catch(() => undefined)
    void prepared
    return () => undefined
  }, 'qingchen-session-manager: data-dir')

  // 自动同步：以前只写了配置没接线，syncer.start() 从没被调用，所以「30 分钟一次」是空话。
  ctx.effect(() => {
    if (config?.sync?.enabled !== true) return () => undefined
    syncer.start()
    return () => syncer.stop()
  }, 'qingchen-session-manager: sync timer')
}
