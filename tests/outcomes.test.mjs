import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'

import { applyEnding, emptyOutcome, scanFile, scanText, summarizeForRow } from '../dsh/outcomes.js'

const ending = (turn, kind, time = 1762000000000, code) =>
  `{"type":"turn/end","seq":${turn * 10},"time":${time},"data":{"turn":${turn},"reason":{"kind":"${kind}"${
    code ? `,"error":{"message":"boom","code":"${code}"}` : ''
  }}}}\n`

test('结束原因累加：完成、中止、中断、出错', () => {
  const outcome = emptyOutcome()
  scanText(outcome, ending(1, 'completed') + ending(2, 'interrupted') + ending(3, 'error', 1762000000500, 'TRANSPORT'))
  assert.equal(outcome.completed, 1)
  assert.equal(outcome.interrupted, 1)
  assert.equal(outcome.error, 1)
  assert.equal(outcome.turns, 3)
  assert.deepEqual(outcome.last, { kind: 'error', at: 1762000000500, turn: 3, code: 'TRANSPORT' })
  assert.equal(outcome.abnormal.kind, 'error')
})

test('最近一次异常：成功收尾后仍保留上一次异常', () => {
  const outcome = emptyOutcome()
  scanText(outcome, ending(1, 'interrupted', 1000) + ending(2, 'completed', 2000))
  assert.equal(outcome.abnormal.kind, 'interrupted')
  assert.equal(outcome.abnormal.at, 1000)
  assert.equal(outcome.last.kind, 'completed')
})

test('只有完成时没有异常', () => {
  const outcome = emptyOutcome()
  scanText(outcome, ending(1, 'completed'))
  assert.equal(outcome.abnormal, null)
  assert.equal(summarizeForRow(outcome).abnormal, null)
})

test('applyEnding 直接调用也一致', () => {
  const outcome = emptyOutcome()
  applyEnding(outcome, { turn: '5', time: '1762000009999', kind: 'aborted' })
  assert.equal(outcome.aborted, 1)
  assert.deepEqual(outcome.last, { kind: 'aborted', at: 1762000009999, turn: 5 })
})

test('scanFile 能读压缩日志（分块扫描）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-sm-outcome-'))
  const path = join(dir, 'session.v4.jsonl.zstd')
  const body = Array.from({ length: 40 }, (_, index) =>
    index === 39 ? ending(index + 1, 'interrupted', 1762000900000) : ending(index + 1, 'completed', 1762000800000 + index)
  ).join('')
  await writeFile(path, zstdCompressSync(Buffer.from(body, 'utf8')))
  const outcome = await scanFile(path)
  assert.equal(outcome.turns, 40)
  assert.equal(outcome.completed, 39)
  assert.equal(outcome.interrupted, 1)
  assert.equal(outcome.abnormal.kind, 'interrupted')
})

test('多帧拼接的日志也能完整扫描（Electron Node 24 只会解第一帧）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-sm-multiframe-'))
  const path = join(dir, 'session.v4.jsonl.zstd')
  const first = ending(1, 'completed', 1000)
  const second = ending(2, 'interrupted', 2000)
  // 每段单独压缩再拼接，模拟真实会话日志的追加写
  const body = Buffer.concat([zstdCompressSync(Buffer.from(first)), zstdCompressSync(Buffer.from(second))])
  await writeFile(path, body)
  const outcome = await scanFile(path)
  assert.equal(outcome.turns, 2)
  assert.equal(outcome.abnormal.kind, 'interrupted')
})
