import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createMetaStore, normalizeTags, normalizeState } from '../dsh/store.js'
import { createTrash, locateSessionDirs } from '../dsh/trash.js'

const tempDir = (prefix) => mkdtemp(join(tmpdir(), prefix))

test('标签清洗：去空白、去重、限长', () => {
  assert.deepEqual(normalizeTags([' 数仓 ', '数仓', '', '数仓', '排查']), ['数仓', '排查'])
  assert.deepEqual(normalizeTags('nope'), [])
  assert.deepEqual(normalizeTags(Array.from({ length: 20 }, (_, i) => `t${i}`)).length, 12)
})

test('状态清洗：丢掉空条目与坏条目', () => {
  const state = normalizeState({
    entries: {
      a: { tags: ['x'], note: '' },
      b: { tags: [], note: '   ' },
      c: 'bad',
      d: { tags: ['y'], note: '结论' }
    }
  })
  assert.deepEqual(Object.keys(state.entries).sort(), ['a', 'd'])
})

test('元数据保存后立即落盘并可重新读回', async () => {
  const dir = await tempDir('dsh-sm-store-')
  const store = createMetaStore(dir)
  await store.update('s1', { tags: ['数仓', '数仓'], note: '结论' })
  const raw = JSON.parse(await readFile(join(dir, 'session-meta.json'), 'utf8'))
  assert.deepEqual(raw.entries.s1.tags, ['数仓'])
  assert.equal(raw.entries.s1.note, '结论')

  const reopened = createMetaStore(dir)
  const entries = await reopened.all()
  assert.deepEqual(entries.s1.tags, ['数仓'])

  await reopened.update('s1', { tags: [] , note: '' })
  assert.deepEqual(await reopened.all(), {})
})

test('回收站：移入、列表、恢复，原位置被占用时拒绝覆盖', async () => {
  const root = await tempDir('dsh-sm-trash-')
  const sessionDir = join(root, 'sessions', '--project--', 'session-1')
  await mkdir(sessionDir, { recursive: true })
  await writeFile(join(sessionDir, 'session.v4.jsonl.zstd'), 'x')

  const trashDir = join(root, 'data')
  const trash = createTrash(trashDir)
  const record = await trash.move({ id: 'session-1', title: '测试', sourceDir: sessionDir, bytes: 1 })
  assert.equal(existsSync(sessionDir), false)
  assert.equal(existsSync(record.trashedPath), true)
  assert.equal((await trash.list()).length, 1)

  await trash.restore('session-1')
  assert.equal(existsSync(join(sessionDir, 'session.v4.jsonl.zstd')), true)
  assert.equal((await trash.list()).length, 0)

  await trash.move({ id: 'session-1', title: '测试', sourceDir: sessionDir, bytes: 1 })
  await mkdir(sessionDir, { recursive: true })
  await assert.rejects(() => trash.restore('session-1'), /避免覆盖/)
})

test('定位会话目录：按候选根目录里的会话 id 找', async () => {
  const root = await tempDir('dsh-sm-locate-')
  await mkdir(join(root, '--a--', 'session-a'), { recursive: true })
  await mkdir(join(root, '--b--', 'session-b'), { recursive: true })
  const found = await locateSessionDirs([root], ['session-b', 'session-missing'])
  assert.equal(found.get('session-b'), join(root, '--b--', 'session-b'))
  assert.equal(found.has('session-missing'), false)
})
