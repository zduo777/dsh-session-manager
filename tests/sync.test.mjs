import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { collectSessionFiles, createSyncer, encodePath } from '../dsh/sync.js'

test('未配置同步主机或用户名：报未配置，不发请求', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sm-sync-root-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sm-sync-data-'))
  const syncer = createSyncer({ root, dataDir, config: {} })

  const status = await syncer.status()
  assert.equal(status.configured, false)
  assert.equal(status.available, false)
  assert.equal(status.remote, '')
  assert.match(status.unavailableReason, /未配置同步主机/)

  assert.equal((await syncer.run()).started, false)
  assert.equal((await syncer.check()).ok, false)
  assert.match((await syncer.remoteSessions()).error, /未配置同步主机或用户名/)
  await assert.rejects(() => syncer.pull(['w/session-a/session.v4.jsonl.zstd']), /未配置同步主机或用户名/)
  assert.equal((await syncer.run()).started, false)

  // 只配了主机、没配用户名，同样算未配置，不去碰网络
  const partial = createSyncer({ root, dataDir, config: { host: 'dav.example.com' } })
  assert.equal((await partial.status()).configured, false)
})

test('编码：路径分段编码，斜杠保留', () => {
  assert.equal(encodePath('/a b/中文.file'), '/a%20b/%E4%B8%AD%E6%96%87.file')
  assert.equal(encodePath('/--proj--/session-a/session.v4.jsonl.zstd'), '/--proj--/session-a/session.v4.jsonl.zstd')
})

test('收集会话文件：只收日志，跳过锁与 macOS 元数据', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sm-sync-'))
  const dir = join(root, '--p--', 'session-a')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'session.v4.jsonl.zstd'), 'x')
  await writeFile(join(dir, 'session.lock'), '')
  await writeFile(join(dir, '.DS_Store'), 'junk')
  await writeFile(join(dir, '._session.v4.jsonl.zstd'), 'junk')
  await writeFile(join(dir, 'notes.txt'), 'not a log')

  const files = await collectSessionFiles(root)
  assert.deepEqual(files.map((file) => file.rel), ['--p--/session-a/session.v4.jsonl.zstd'])
  assert.equal(files[0].size, 1)
  assert.ok(files[0].mtime > 0)
})

// 0.5.3：远端清单升到 v2（files + tombstones），并按工作区分组恢复
import { mergeManifests, normalizeRemoteManifest, workspaceOf } from '../dsh/sync.js'

test('远端清单 v2：兼容 v1 扁平表，剔掉危险路径', () => {
  const legacy = normalizeRemoteManifest({
    '--p--/session-a/session.v4.jsonl.zstd': { size: 10, mtime: 100 },
    '../escape/x.zstd': { size: 1, mtime: 1 }
  })
  assert.deepEqual(Object.keys(legacy.files), ['--p--/session-a/session.v4.jsonl.zstd'])
  assert.deepEqual(legacy.tombstones, {})

  const v2 = normalizeRemoteManifest({
    version: 2,
    files: { 'a/s.x.zstd': { size: 1, mtime: 5 } },
    tombstones: { 'b/s.x.zstd': 10 }
  })
  assert.deepEqual(Object.keys(v2.files), ['a/s.x.zstd'])
  assert.equal(v2.tombstones['b/s.x.zstd'], 10)
  assert.deepEqual(normalizeRemoteManifest(null), { files: {}, tombstones: {} })
})

test('合并清单：同一文件取 mtime 较新的一份，并列取本机', () => {
  const merged = mergeManifests({
    local: { 'w/a.jsonl': { size: 20, mtime: 200 }, 'w/b.jsonl': { size: 2, mtime: 50 } },
    remote: { 'w/a.jsonl': { size: 10, mtime: 100 }, 'w/c.jsonl': { size: 3, mtime: 300 } },
    now: 1000
  })
  assert.deepEqual(merged.files['w/a.jsonl'], { size: 20, mtime: 200 })
  assert.deepEqual(merged.files['w/b.jsonl'], { size: 2, mtime: 50 })
  assert.deepEqual(merged.files['w/c.jsonl'], { size: 3, mtime: 300 })

  const tie = mergeManifests({
    local: { 'w/a.jsonl': { size: 20, mtime: 200 } },
    remote: { 'w/a.jsonl': { size: 10, mtime: 200 } },
    now: 1000
  })
  assert.equal(tie.files['w/a.jsonl'].size, 20)
})

test('墓碑：删掉的不被另一台带回来，删后又写过的保留，过期墓碑丢弃', () => {
  const day = 24 * 60 * 60 * 1000
  const now = 200 * day
  const merged = mergeManifests({
    local: {},
    remote: {
      'w/deleted.jsonl': { size: 1, mtime: now - 10 * day }, // 删之前写的
      'w/rewritten.jsonl': { size: 1, mtime: now - day }, // 删了之后又写过
      'w/stale.jsonl': { size: 1, mtime: now - 50 * day }
    },
    tombstones: {
      'w/deleted.jsonl': now - 5 * day, // 删除晚于最后写入 → 剔掉
      'w/rewritten.jsonl': now - 5 * day, // 写入晚于删除 → 保留
      'w/stale.jsonl': now - 100 * day // 超过 90 天保留期 → 墓碑丢弃
    },
    now
  })
  assert.equal(merged.files['w/deleted.jsonl'], undefined)
  assert.ok(merged.files['w/rewritten.jsonl'])
  assert.ok(merged.files['w/stale.jsonl'])
  assert.equal(merged.tombstones['w/stale.jsonl'], undefined)
  assert.equal(merged.tombstones['w/deleted.jsonl'], now - 5 * day)
})

test('工作区取相对路径第一段', () => {
  assert.equal(workspaceOf('--D-cache-proj--/session-a/session.v4.jsonl.zstd'), '--D-cache-proj--')
  assert.equal(workspaceOf(''), '')
})
