import assert from 'node:assert/strict'
import test from 'node:test'

import { buildOverview, isBlank, isStale, sizeTier, activityOf } from '../dsh/overview.js'

const header = (id, overrides = {}) => ({
  id,
  createdAt: 1_000,
  cwd: '/work/a',
  isSeeded: false,
  ...overrides
})

const snapshot = (id, sizeBytes, overrides = {}) => ({
  header: header(id, overrides.header),
  sizeBytes,
  formatStatus: 'current'
})

test('空会话判定：投影为空、或没有轮次且没有提问时间', () => {
  assert.equal(isBlank({ blank: true }), true)
  assert.equal(isBlank({ blank: false, turns: 3 }), false)
  assert.equal(isBlank({ turns: 0 }), true)
  assert.equal(isBlank({ turns: undefined, lastPromptAt: null }), true)
  assert.equal(isBlank({ turns: undefined, lastPromptAt: 123 }), false)
})

test('体积档位', () => {
  assert.equal(sizeTier(1024), 'normal')
  assert.equal(sizeTier(6 * 1024 * 1024), 'large')
  assert.equal(sizeTier(30 * 1024 * 1024), 'huge')
})

test('长期未用按 90 天算', () => {
  const now = 100 * 24 * 60 * 60 * 1000
  assert.equal(isStale({ lastPromptAt: now - 91 * 24 * 60 * 60 * 1000 }, now), true)
  assert.equal(isStale({ lastPromptAt: now - 89 * 24 * 60 * 60 * 1000 }, now), false)
})

test('总览：标题来自投影缓存、体积来自快照、工作区按 cwd 匹配', () => {
  const overview = buildOverview({
    snapshots: [snapshot('s1', 2048), snapshot('s2', 4096, { header: { cwd: '/work/b' } })],
    liveIds: new Set(['s1']),
    archivedIds: new Set(['s2']),
    pinnedIds: new Set(),
    workspaces: [
      { id: 'w1', title: '项目 A', path: '/work/a' },
      { id: 'w2', title: '项目 B', path: '/work/b' }
    ],
    readCache: (h) => ({
      title: h.id === 's1' ? '第一条' : '',
      sessionStats: { turns: 4, steps: 20 },
      sessionListMetadata: { blank: false, lastPromptAt: 5_000 }
    }),
    meta: { s1: { tags: ['数仓'], note: '结论在这里' } }
  })

  assert.equal(overview.sessions.length, 2)
  const first = overview.sessions.find((row) => row.id === 's1')
  assert.equal(first.title, '第一条')
  assert.equal(first.workspaceId, 'w1')
  assert.equal(first.workspaceTitle, '项目 A')
  assert.equal(first.bytes, 2048)
  assert.equal(first.turns, 4)
  assert.equal(first.live, true)
  assert.equal(first.blank, false)
  assert.deepEqual(first.tags, ['数仓'])
  assert.equal(first.note, '结论在这里')

  const second = overview.sessions.find((row) => row.id === 's2')
  assert.equal(second.title, '')
  assert.equal(second.archived, true)
  assert.equal(second.workspaceId, 'w2')

  assert.deepEqual(overview.tags, ['数仓'])
  assert.equal(overview.totals.sessions, 2)
  assert.equal(overview.totals.bytes, 6144)
  assert.equal(overview.totals.archived, 1)
  assert.equal(overview.totals.workspaces, 2)
  assert.equal(overview.workspaces.length, 2)
})

test('总览：按最近活动倒序，未归属工作区单独成组', () => {
  const overview = buildOverview({
    snapshots: [
      snapshot('old', 10),
      snapshot('new', 10, { header: { cwd: '/work/elsewhere', createdAt: 9_000 } })
    ],
    liveIds: new Set(),
    archivedIds: new Set(),
    pinnedIds: new Set(),
    workspaces: [{ id: 'w1', title: '项目 A', path: '/work/a' }],
    readCache: () => undefined,
    meta: {}
  })
  assert.deepEqual(
    overview.sessions.map((row) => row.id),
    ['new', 'old']
  )
  const orphan = overview.workspaces.find((group) => group.id === null)
  assert.equal(orphan.title, '未归属工作区')
  assert.equal(orphan.sessions, 1)
})

test('activityOf 优先最近提问，其次创建时间', () => {
  assert.equal(activityOf({ lastPromptAt: 5, createdAt: 1 }), 5)
  assert.equal(activityOf({ lastPromptAt: null, createdAt: 1 }), 1)
})

test('定时任务规则说人话', async () => {
  const { describeSchedule } = await import('../dsh/overview.js')
  assert.equal(describeSchedule({ kind: 'at' }), '一次性')
  assert.equal(describeSchedule({ kind: 'after', afterSeconds: 600 }), '一次性（10 分钟后）')
  assert.equal(describeSchedule({ kind: 'every', everySeconds: 3600 }), '每 1 小时')
  assert.equal(describeSchedule({ kind: 'every', everySeconds: 600 }), '每 10 分钟')
  assert.equal(describeSchedule({ kind: 'daily', time: '09:30:00' }), '每天 09:30')
  assert.equal(
    describeSchedule({ kind: 'weekly', time: '09:00:00', weekdays: [1, 3] }),
    '每周一、三 09:00'
  )
  assert.equal(describeSchedule({ kind: 'cron', expression: '*/15 9-17 * * 1-5' }), 'cron */15 9-17 * * 1-5')
})

test('定时任务按会话聚合：数量、最近一次触发、条目排序', async () => {
  const { summarizeSchedules } = await import('../dsh/overview.js')
  const map = summarizeSchedules([
    { id: 't1', sessionId: 's1', title: '早间回顾', kind: 'daily', time: '09:30:00', status: 'active', scheduledAt: '2026-11-07T01:30:00.000Z' },
    { id: 't2', sessionId: 's1', title: '周报', kind: 'weekly', time: '09:00:00', weekdays: [5], status: 'active', scheduledAt: '2026-11-06T01:00:00.000Z' },
    { id: 't3', sessionId: 's1', title: '旧任务', kind: 'at', status: 'inactive', scheduledAt: '2026-10-01T01:00:00.000Z' },
    { id: 't4', sessionId: 's2', title: '别的会话', kind: 'every', everySeconds: 600, status: 'active', scheduledAt: '2026-11-06T10:00:00.000Z' },
    { id: 't5', title: '没有绑定会话', kind: 'at' }
  ])
  const first = map.get('s1')
  assert.equal(first.count, 3)
  assert.equal(first.active, 2)
  assert.equal(first.nextAt, Date.parse('2026-11-06T01:00:00.000Z'))
  assert.deepEqual(first.items.map((item) => item.id), ['t2', 't1', 't3'])
  assert.equal(first.items[0].rule, '每周五 09:00')
  assert.equal(map.get('s2').count, 1)
  assert.equal(map.size, 2)
})

test('总览带出定时任务列与统计', async () => {
  const { buildOverview, summarizeSchedules } = await import('../dsh/overview.js')
  const overview = buildOverview({
    snapshots: [snapshot('a', 10), snapshot('b', 20)],
    liveIds: new Set(),
    archivedIds: new Set(),
    pinnedIds: new Set(),
    workspaces: [{ id: 'w1', title: '项目 A', path: '/work/a' }],
    readCache: () => undefined,
    meta: {},
    schedules: summarizeSchedules([
      { id: 't1', sessionId: 'a', title: '早间回顾', kind: 'daily', time: '09:30:00', status: 'active', scheduledAt: '2026-11-07T01:30:00.000Z' }
    ])
  })
  const row = overview.sessions.find((item) => item.id === 'a')
  assert.equal(row.schedules.count, 1)
  assert.equal(overview.totals.scheduled, 1)
  assert.equal(overview.totals.scheduleTasks, 1)
  assert.equal(overview.sessions.find((item) => item.id === 'b').schedules, null)
})
