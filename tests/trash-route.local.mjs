/**
 * 回收站路由的本机冒烟：在临时目录里造两个假会话，走完整 HTTP 路由。
 *
 * 不碰真实会话：config 里显式给 sessionsRoot，服务是假的，
 * 验证 POST /trash、GET /trash、POST /trash/restore 三个路由。
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, writeFile, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply } from '../dsh/index.js'

const base = await mkdtemp(join(tmpdir(), 'dsh-sm-trash-route-'))
const sessionsRoot = join(base, 'sessions')
const dataDir = join(base, 'data')

const makeSession = async (project, id) => {
  const dir = join(sessionsRoot, project, id)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'session.v4.jsonl.zstd'), 'x')
  return dir
}

const dirA = await makeSession('--proj-a--', 'session-a')
const dirB = await makeSession('--proj-b--', 'session-b')

const header = (id, cwd) => ({ id, cwd, createdAt: 1, isSeeded: false })
const snapshots = [
  { header: header('session-a', '/proj/a'), sizeBytes: 111, formatStatus: 'current' },
  { header: header('session-b', '/proj/b'), sizeBytes: 222, formatStatus: 'current' }
]

const services = {
  sessionPersistence: { list: async () => snapshots },
  sessionProjectionCache: { cachedSnapshot: () => ({ values: { title: '标题', sessionStats: { turns: 1, steps: 2 }, sessionListMetadata: { blank: false, lastPromptAt: 5 } } }) },
  workspaceRegistry: {
    list: () => [{ id: 'w1', title: '项目 A', path: '/proj/a' }, { id: 'w2', title: '项目 B', path: '/proj/b' }],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    archiveSession: async () => {},
    unarchiveSession: async () => {}
  },
  sessions: { list: () => [] },
  sessionQuery: { readSession: async () => { throw new Error('not used') } }
}

const routes = []
const ctx = {
  get: (key) => services[key],
  effect: (fn) => fn(),
  webServer: { register: (route) => { routes.push(route); return () => {} } },
  connection: { requestRejection: () => undefined },
  ...services
}

apply(ctx, { root: dataDir, sessionsRoot })
const handler = routes[0].handler

const fakeRes = () => ({ statusCode: 0, chunks: [], setHeader() {}, end(c) { if (c) this.chunks.push(Buffer.from(c)) } })
const call = async (method, path, body) => {
  const req = new EventEmitter()
  req.method = method
  req.url = path
  setImmediate(() => {
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)))
    req.emit('end')
  })
  const res = fakeRes()
  await handler(req, res)
  return { status: res.statusCode, json: JSON.parse(Buffer.concat(res.chunks).toString('utf8')) }
}

const moved = await call('POST', '/api/qingchen-session-manager/trash', { ids: ['session-a'] })
assert.equal(moved.status, 200)
assert.equal(moved.json.moved.length, 1)
assert.equal(existsSync(dirA), false, '会话目录应已搬走')
assert.equal(existsSync(dirB), true)

const listed = await call('GET', '/api/qingchen-session-manager/trash')
assert.equal(listed.json.items.length, 1)
assert.equal(listed.json.items[0].id, 'session-a')

const overview = await call('GET', '/api/qingchen-session-manager/overview')
assert.equal(overview.status, 200)
assert.equal(overview.json.sessions.length, 2)

const restored = await call('POST', '/api/qingchen-session-manager/trash/restore', { ids: ['session-a'] })
assert.equal(restored.json.restored.length, 1)
assert.equal(existsSync(join(dirA, 'session.v4.jsonl.zstd')), true, '恢复后目录应回到原位')

const missing = await call('POST', '/api/qingchen-session-manager/trash', { ids: ['session-zzz'] })
assert.equal(missing.json.failed.length, 1)
assert.match(missing.json.failed[0].error, /找不到会话目录/)

const purged = await call('POST', '/api/qingchen-session-manager/trash', { ids: ['session-b'] })
assert.equal(purged.json.moved.length, 1)
const purge = await call('POST', '/api/qingchen-session-manager/trash/purge', { ids: ['session-b'] })
assert.equal(purge.json.purged.length, 1)
assert.equal((await call('GET', '/api/qingchen-session-manager/trash')).json.items.length, 0)

console.log(JSON.stringify({ moved: moved.json.moved.map((m) => m.id), restored: restored.json.restored, purged: purge.json.purged, failures: missing.json.failed }, null, 2))
console.log('trash route smoke ok')
