/**
 * 会话结束状态：扫会话日志里最后一条 turn/end 的原因。
 *
 * DSH 会把被中断的回合补写成 `turn/end {reason:{kind:"interrupted"}}`，
 * 用户自己按停止是 `aborted`，模型或网络出错是 `error`。界面此前不展示，
 * 这里按会话汇总出来。
 *
 * 只做文本扫描（不 JSON.parse 整个日志），并流式解压，避免阻塞太久。
 */
import { spawn, spawnSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { readFile, rename, writeFile, mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { createZstdDecompress } from 'node:zlib'
import { StringDecoder } from 'node:string_decoder'

const TURN_END = /"type":"turn\/end","seq":\d+,"time":(\d+),"data":\{"turn":(\d+),"reason":\{"kind":"([a-z-]+)"(?:,"error":\{[^}]*"code":"([A-Z_]+)")?/g

const CACHE_VERSION = 2

/** 空统计。 */
export const emptyOutcome = () => ({
  completed: 0,
  aborted: 0,
  interrupted: 0,
  error: 0,
  other: 0,
  turns: 0,
  last: null,
  abnormal: null
})

/** 把一次扫描到的回合结束原因累加进统计。 */
export function applyEnding(outcome, { time, turn, kind, code }) {
  if (kind === 'completed') outcome.completed += 1
  else if (kind === 'aborted') outcome.aborted += 1
  else if (kind === 'interrupted') outcome.interrupted += 1
  else if (kind === 'error') outcome.error += 1
  else outcome.other += 1
  outcome.turns += 1
  const ending = { kind, at: Number(time), turn: Number(turn), ...(code ? { code } : {}) }
  outcome.last = ending
  if (kind !== 'completed') outcome.abnormal = ending
  return outcome
}

/** 一段日志文本里的全部 turn/end。 */
export function scanText(outcome, text) {
  TURN_END.lastIndex = 0
  let match
  while ((match = TURN_END.exec(text)) !== null) {
    applyEnding(outcome, { time: match[1], turn: match[2], kind: match[3], code: match[4] })
  }
  return outcome
}

/** 一个会话日志文件的结束状态（流式解压，块间让出事件循环）。 */
let zstdChecked = false
let zstdReady = false

/** 会话日志是「多帧拼接」的 zstd；Electron 的 Node 24 只用库只解第一帧，
 *  所以优先用 zstd CLI 解，解不出来再退回 Node 流。 */
export function hasZstdCli() {
  if (zstdChecked) return zstdReady
  zstdChecked = true
  const probe = spawnSync('zstd', ['--version'], { encoding: 'utf8' })
  zstdReady = probe.status === 0
  return zstdReady
}

const scanWithCli = (path) =>
  new Promise((resolve) => {
    const outcome = emptyOutcome()
    const child = spawn('zstd', ['-dc', path], { stdio: ['ignore', 'pipe', 'ignore'] })
    const decoder = new StringDecoder('utf8')
    let buffer = ''
    child.stdout.on('data', (chunk) => {
      buffer += decoder.write(chunk)
      const cut = buffer.lastIndexOf('\n')
      if (cut >= 0) {
        scanText(outcome, buffer.slice(0, cut + 1))
        buffer = buffer.slice(cut + 1)
      }
      if (buffer.length > 1_000_000) {
        scanText(outcome, buffer)
        buffer = ''
      }
    })
    child.on('error', () => resolve(outcome))
    child.on('close', () => {
      buffer += decoder.end()
      scanText(outcome, buffer)
      resolve(outcome)
    })
  })

export async function scanFile(path) {
  if (hasZstdCli()) return scanWithCli(path)
  const outcome = emptyOutcome()
  const stream = createReadStream(path)
  const decompressor = createZstdDecompress()
  const decoder = new StringDecoder('utf8')
  // 按行切：一行一条事件，避免块边界把同一条重复计一次。
  let buffer = ''
  stream.pipe(decompressor)
  for await (const chunk of decompressor) {
    buffer += decoder.write(chunk)
    const cut = buffer.lastIndexOf('\n')
    if (cut >= 0) {
      scanText(outcome, buffer.slice(0, cut + 1))
      buffer = buffer.slice(cut + 1)
    }
    if (buffer.length > 1_000_000) {
      scanText(outcome, buffer)
      buffer = ''
    }
  }
  buffer += decoder.end()
  scanText(outcome, buffer)
  stream.destroy()
  return outcome
}

/**
 * 带缓存的结束状态索引。
 * @param {object} options
 * @param {string} options.directory 存放 outcomes.json 的数据目录
 * @param {number} [options.concurrency] 同时扫描的文件数
 */
export function createOutcomeStore({ directory, concurrency = 4 }) {
  const file = join(directory, 'outcomes.json')
  let cache

  const read = async () => {
    if (cache !== undefined) return cache
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'))
      cache = parsed?.version === CACHE_VERSION && parsed.entries ? parsed.entries : {}
    } catch {
      cache = {}
    }
    return cache
  }

  const persist = async () => {
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
      await writeFile(temporary, `${JSON.stringify({ version: CACHE_VERSION, entries: cache }, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600
      })
      await rename(temporary, file)
    } catch {
      /* 缓存写不了不影响结果 */
    }
  }

  return {
    /**
     * 刷新并返回这些会话的结束状态。
     * @param {Map<string, string>} dirs 会话 id → 会话目录
     */
    async refresh(dirs) {
      const entries = await read()
      const next = { ...entries }
      const queue = []
      for (const [id, dir] of dirs) {
        const path = join(dir, 'session.v4.jsonl.zstd')
        queue.push({ id, path })
      }

      let cursor = 0
      const worker = async () => {
        while (cursor < queue.length) {
          const item = queue[cursor]
          cursor += 1
          let info
          try {
            info = await stat(item.path)
          } catch {
            continue
          }
          const signature = `${info.size}:${Math.round(info.mtimeMs)}`
          if (next[item.id]?.signature === signature) continue
          try {
            const outcome = await scanFile(item.path)
            next[item.id] = { signature, ...outcome }
          } catch {
            /* 读不了就跳过，下次再试 */
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(concurrency, queue.length || 1) }, worker))
      cache = next
      await persist()

      const result = {}
      for (const id of dirs.keys()) {
        const entry = next[id]
        if (entry) result[id] = entry
      }
      return result
    }
  }
}

/** 供面板使用的精简形态。 */
export function summarizeForRow(entry) {
  if (!entry) return null
  return {
    completed: entry.completed ?? 0,
    aborted: entry.aborted ?? 0,
    interrupted: entry.interrupted ?? 0,
    error: entry.error ?? 0,
    turns: entry.turns ?? 0,
    last: entry.last ?? null,
    abnormal: entry.abnormal ?? null
  }
}
