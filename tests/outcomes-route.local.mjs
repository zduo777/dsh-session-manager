/**
 * 结束状态路由冒烟：临时会话根目录 + 真实压缩日志，走 /outcomes。
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'

import { apply } from '../dsh/index.js'

const base = await mkdtemp(join(tmpdir(), 'dsh-sm-outcome-route-'))
const sessionsRoot = join(base, 'sessions')
const dataDir = join(base, 'data')

const line = (turn, kind, time = 1762000000000) =>
  `{"type":"turn/end","seq":${turn * 10},"time":${time},"data":{"turn":${turn},"reason":{"kind":"${kind}"}}}\n`

const writeSession = async (project, id, body) => {
  const dir = join(sessionsRoot, project, id)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(body, 'utf8')))
}

await writeSession('--proj-a--', 'session-a', line(1, 'completed') + line(2, 'interrupted', 1762000500000))
await writeSession('--proj-b--', 'session-b', line(1, 'completed'))

const services = {
  sessionPersistence: {
    list: async () => [
      { header: { id: 'session-a', cwd: '/w/a', createdAt: 1 }, sizeBytes: 10, formatStatus: 'current' },
      { header: { id: 'session-b', cwd: '/w/b', createdAt: 2 }, sizeBytes: 20, formatStatus: 'current' }
    ]
  },
  sessionProjectionCache: {
    cachedSnapshot: (header) => ({
      values: { title: header.id === 'session-a' ? '会话一' : '会话二', sessionStats: { turns: 1 }, sessionListMetadata: { blank: false, lastPromptAt: 5 } }
    })
  },
  workspaceRegistry: {
    list: () => [{ id: 'w1', title: '项目 A', path: '/w/a' }],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    archiveSession: async () => {},
    unarchiveSession: async () => {}
  },
  sessions: { list: () => [] }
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

const first = await call('GET', '/api/qingchen-session-manager/outcomes')
assert.equal(first.status, 200)
assert.equal(first.json.total, 2)
assert.equal(first.json.covered, 2)
const a = first.json.items['session-a']
assert.equal(a.completed, 1)
assert.equal(a.interrupted, 1)
assert.equal(a.abnormal.kind, 'interrupted')
assert.equal(a.abnormal.at, 1762000500000)
assert.equal(first.json.items['session-b'].abnormal, null)

const second = await call('GET', '/api/qingchen-session-manager/outcomes')
assert.equal(second.json.items['session-a'].interrupted, 1)

console.log(JSON.stringify({ covered: first.json.covered, a, b: first.json.items['session-b'] }, null, 2))
console.log('outcomes route smoke ok')
