/**
 * 定时任务路由冒烟：目录、按会话汇总、批量删除。
 *
 * 用假的 schedule 服务与假会话，验证 /schedules 与 /schedules/delete 的接线。
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply } from '../dsh/index.js'

const dataDir = await mkdtemp(join(tmpdir(), 'dsh-sm-sched-'))
const tasks = [
  { id: 't1', sessionId: 's1', title: '早间回顾', kind: 'daily', time: '09:30:00', status: 'active', scheduledAt: '2026-11-07T01:30:00.000Z' },
  { id: 't2', sessionId: 's2', title: '一次性核对', kind: 'at', status: 'inactive', scheduledAt: '2026-10-30T09:00:00.000Z' }
]

const services = {
  sessionPersistence: {
    list: async () => [
      { header: { id: 's1', cwd: '/w/a', createdAt: 1 }, sizeBytes: 10, formatStatus: 'current' },
      { header: { id: 's2', cwd: '/w/b', createdAt: 2 }, sizeBytes: 20, formatStatus: 'current' },
      { header: { id: 's3', cwd: '/w/c', createdAt: 3 }, sizeBytes: 30, formatStatus: 'current' }
    ]
  },
  sessionProjectionCache: {
    cachedSnapshot: (header) => ({
      values: {
        title: header.id === 's1' ? '会话一' : '会话二',
        sessionStats: { turns: 1, steps: 2 },
        sessionListMetadata: { blank: false, lastPromptAt: 5 }
      }
    })
  },
  workspaceRegistry: {
    list: () => [
      { id: 'w1', title: '项目 A', path: '/w/a' },
      { id: 'w2', title: '项目 B', path: '/w/b' }
    ],
    archivedSessionIds: [],
    pinnedSessionIds: [],
    archiveSession: async () => {},
    unarchiveSession: async () => {}
  },
  sessions: { list: () => [] },
  schedule: {
    catalog: async () => tasks.map((task) => ({ ...task })),
    delete: async (request) => {
      const task = tasks.find((item) => item.id === request.id)
      if (!task || task.sessionId !== request.sessionId) return { id: request.id, deleted: false, code: 'schedule_not_found' }
      tasks.splice(tasks.indexOf(task), 1)
      return { id: request.id, deleted: true }
    }
  }
}

const routes = []
const ctx = {
  get: (key) => services[key],
  effect: (fn) => fn(),
  webServer: { register: (route) => { routes.push(route); return () => {} } },
  connection: { requestRejection: () => undefined },
  ...services
}

apply(ctx, { root: dataDir })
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

const catalog = await call('GET', '/api/qingchen-session-manager/schedules')
assert.equal(catalog.status, 200)
assert.equal(catalog.json.available, true)
assert.equal(catalog.json.tasks.length, 2)
const first = catalog.json.tasks[0]
assert.equal(first.title, '早间回顾')
assert.equal(first.rule, '每天 09:30')
assert.equal(first.sessionTitle, '会话一')
assert.equal(first.workspaceTitle, '项目 A')
assert.equal(catalog.json.tasks[1].status, 'inactive')

const overview = await call('GET', '/api/qingchen-session-manager/overview')
const withTask = overview.json.sessions.find((row) => row.id === 's1')
const withoutTask = overview.json.sessions.find((row) => row.id === 's3')
assert.equal(withTask.schedules.count, 1)
assert.equal(withTask.schedules.items[0].rule, '每天 09:30')
assert.equal(withoutTask.schedules, null)
assert.equal(overview.json.totals.scheduled, 2)
assert.equal(overview.json.totals.scheduleTasks, 2)

const deleted = await call('POST', '/api/qingchen-session-manager/schedules/delete', { ids: ['t1'] })
assert.equal(deleted.status, 200)
assert.deepEqual(deleted.json.deleted, ['t1'])
assert.deepEqual(deleted.json.failed, [])

const afterDelete = await call('GET', '/api/qingchen-session-manager/schedules')
assert.equal(afterDelete.json.tasks.length, 1)

const missing = await call('POST', '/api/qingchen-session-manager/schedules/delete', { ids: ['t1'] })
assert.equal(missing.json.deleted.length, 0)
assert.equal(missing.json.failed.length, 1)
assert.match(missing.json.failed[0].error, /不存在/)

const empty = await call('POST', '/api/qingchen-session-manager/schedules/delete', { ids: [] })
assert.equal(empty.status, 400)

const sync = await call('GET', '/api/qingchen-session-manager/sync')
assert.equal(sync.status, 200)
assert.equal(typeof sync.json.remote, 'string')
assert.equal(sync.json.running, false)
assert.equal(sync.json.intervalMinutes, 30)

console.log(JSON.stringify({ catalog: catalog.json.tasks.map((task) => [task.title, task.rule, task.status]), totals: overview.json.totals, deleted: deleted.json.deleted, failures: missing.json.failed, sync: { remote: sync.json.remote, source: sync.json.source, interval: sync.json.intervalMinutes } }, null, 2))
console.log('schedule route smoke ok')
