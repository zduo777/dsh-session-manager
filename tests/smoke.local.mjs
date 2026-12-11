/**
 * 本机冒烟：用真实的桌面 Harness 数据喂给插件，但不经过 DSH 启动。
 *
 * 目的：在重启 Harness 之前，确认 sessionPersistence / 投影缓存 / 工作区
 * 三个服务的真实形状与插件假设一致，并核对总览的标题命中率与耗时。
 *
 * 运行：node tests/smoke.local.mjs [会话数量上限]
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'

import { apply } from '../dsh/index.js'

const HARNESS = join(homedir(), 'Library', 'Application Support', 'dsh-desktop', 'harness')
const SESSIONS = join(HARNESS, 'sessions')
const LIMIT = Number(process.argv[2] ?? 60)

/** 读会话日志的文件头（第一行是 session header 帧）。 */
function readHeader(path) {
  const compressed = readFileSync(path)
  const text = zstdDecompressSync(compressed).toString('utf8')
  const line = text.slice(0, text.indexOf('\n') === -1 ? text.length : text.indexOf('\n'))
  return JSON.parse(line)
}

function listSnapshots(limit) {
  const snapshots = []
  for (const project of readdirSync(SESSIONS, { withFileTypes: true })) {
    if (!project.isDirectory()) continue
    const projectDir = join(SESSIONS, project.name)
    for (const session of readdirSync(projectDir, { withFileTypes: true })) {
      if (!session.isDirectory()) continue
      const log = join(projectDir, session.name, 'session.v4.jsonl.zstd')
      if (!existsSync(log)) continue
      const header = readHeader(log)
      const size = statSync(log).size
      snapshots.push({ header, sizeBytes: size, formatStatus: 'current' })
      if (snapshots.length >= limit) return snapshots
    }
  }
  return snapshots
}

function loadProjectionCache() {
  const dir = join(HARNESS, 'storages', 'session_projcache', 'sessions')
  const table = new Map()
  if (!existsSync(dir)) return table
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      table.set(name.replace(/\.json$/, '').replace(/^session-/, ''), parsed)
    } catch {
      /* 坏缓存忽略 */
    }
  }
  return table
}

const idOfFile = (name) => name.replace(/^session-/, '')

function loadWorkspaces() {
  const raw = JSON.parse(readFileSync(join(HARNESS, 'storages', 'workspace.json'), 'utf8'))
  const records = Object.entries(raw.tables?.workspaces ?? {}).map(([id, record]) => ({
    id,
    title: record.title,
    path: record.path,
    sessionIds: record.sessionIds ?? []
  }))
  return { records, archived: raw.global?.archivedSessionIds ?? [], pinned: raw.global?.pinnedSessionIds ?? [] }
}

const cacheTable = loadProjectionCache()
const { records: workspaces, archived, pinned } = loadWorkspaces()

const fakeReq = (method, url, body) => {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  setImmediate(() => {
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)))
    req.emit('end')
  })
  return req
}

const fakeRes = () => {
  const res = {
    statusCode: 0,
    headers: {},
    chunks: [],
    setHeader(key, value) {
      this.headers[key] = value
    },
    end(chunk) {
      if (chunk) this.chunks.push(Buffer.from(chunk))
      this.done = true
    }
  }
  return res
}

const call = async (handler, method, path, body) => {
  const res = fakeRes()
  await handler(fakeReq(method, path, body), res)
  const text = Buffer.concat(res.chunks).toString('utf8')
  return { status: res.statusCode, json: JSON.parse(text) }
}

const services = {
  sessionPersistence: {
    async list() {
      return snapshots
    }
  },
  sessionProjectionCache: {
    cachedSnapshot(header) {
      const record = cacheTable.get(idOfFile(header.id))
      if (!record) return undefined
      const rows = record.record?.rows ?? {}
      return {
        asOfSeq: 0,
        values: {
          title: rows.title?.val,
          sessionStats: rows.sessionStats?.val,
          sessionListMetadata: rows.sessionListMetadata?.val
        }
      }
    }
  },
  workspaceRegistry: {
    list: () => workspaces,
    archivedSessionIds: archived,
    pinnedSessionIds: pinned,
    async archiveSession() {},
    async unarchiveSession() {}
  },
  sessions: { list: () => [] },
  schedule: {
    async catalog() {
      const first = snapshots[0]?.header?.id
      return [
        { id: 'st1', sessionId: first, title: '冒烟定时任务', kind: 'daily', time: '09:30:00', status: 'active', scheduledAt: '2026-11-07T01:30:00.000Z' },
        { id: 'st2', sessionId: first, title: '冒烟周任务', kind: 'weekly', time: '09:00:00', weekdays: [5], status: 'active', scheduledAt: '2026-11-06T01:00:00.000Z' }
      ]
    }
  },
  sessionQuery: {
    async readSession() {
      throw new Error('冒烟测试不导出')
    },
    async searchSessions() {
      return { items: [] }
    }
  }
}

const routes = []
const fakeCtx = {
  get: (key) => services[key],
  effect: (fn) => {
    const dispose = fn()
    return () => (typeof dispose === 'function' ? dispose() : undefined)
  },
  webServer: {
    register(route) {
      routes.push(route)
      return () => {}
    }
  },
  connection: { requestRejection: () => undefined },
  ...services,
  sessionProjectionCache: services.sessionProjectionCache,
  workspaceRegistry: services.workspaceRegistry,
  sessionPersistence: services.sessionPersistence
}

const dataDir = mkdtempSync(join(tmpdir(), 'dsh-session-manager-smoke-'))
const snapshots = listSnapshots(LIMIT)
apply(fakeCtx, { root: dataDir })
const handler = routes[0].handler

const started = performance.now()
const overview = await call(handler, 'GET', '/api/qingchen-session-manager/overview')
const elapsed = Math.round(performance.now() - started)

const sessions = overview.json.sessions ?? []
const titled = sessions.filter((row) => row.title).length
const withWorkspace = sessions.filter((row) => row.workspaceId).length
const archivedCount = sessions.filter((row) => row.archived).length
const blank = sessions.filter((row) => row.blank).length
const withTurns = sessions.filter((row) => row.turns !== null).length

console.log(JSON.stringify({
  sample: snapshots.length,
  status: overview.status,
  elapsedMs: elapsed,
  sessions: sessions.length,
  titled,
  withWorkspace,
  archivedCount,
  blank,
  withTurns,
  totals: overview.json.totals,
  workspaces: overview.json.workspaces.map((item) => ({ title: item.title, sessions: item.sessions, bytes: item.bytes })),
  sampleRows: sessions.slice(0, 5).map((row) => ({
    id: row.id.slice(0, 18),
    title: row.title,
    workspace: row.workspaceTitle,
    turns: row.turns,
    blank: row.blank,
    bytes: row.bytes
  }))
}, null, 2))

// 标签与备注往返
const saved = await call(handler, 'POST', '/api/qingchen-session-manager/meta', {
  id: sessions[0].id,
  tags: ['数仓', '数仓', ' 冒烟 '],
  note: '冒烟测试备注'
})
const after = await call(handler, 'GET', '/api/qingchen-session-manager/overview')
const updated = after.json.sessions.find((row) => row.id === sessions[0].id)
console.log('meta roundtrip:', saved.status, updated?.tags, updated?.note)

const search = await call(handler, 'POST', '/api/qingchen-session-manager/search', { query: '会话' })
console.log('search:', search.status, search.json.contentSearch, search.json.ids.length)

const schedules = await call(handler, 'GET', '/api/qingchen-session-manager/schedules')
console.log('schedules:', schedules.status, JSON.stringify({
  available: schedules.json.available,
  count: schedules.json.tasks.length,
  first: schedules.json.tasks[0],
  boundSession: schedules.json.tasks[0]?.sessionTitle
}))
const withSchedule = (await call(handler, 'GET', '/api/qingchen-session-manager/overview')).json
console.log('scheduled totals:', JSON.stringify(withSchedule.totals))
const rowWithSchedule = withSchedule.sessions.find((row) => row.schedules?.count)
console.log('row schedules:', JSON.stringify(rowWithSchedule?.schedules))

process.exit(0)
