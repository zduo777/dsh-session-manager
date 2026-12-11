/**
 * 会话元数据存储：每个会话的标签与备注。
 *
 * 只保存本插件自己的附加信息，不碰会话日志；文件损坏时按空存储处理，
 * 用户数据仍以会话日志为准。
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const SCHEMA_VERSION = 1
const MAX_TAGS = 12
const MAX_TAG_LENGTH = 32
const MAX_NOTE_LENGTH = 2000

/** 清洗标签：去空白、去重、限长限量；非数组返回空。 */
export function normalizeTags(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const tags = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const tag = item.trim().slice(0, MAX_TAG_LENGTH)
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    tags.push(tag)
    if (tags.length >= MAX_TAGS) break
  }
  return tags
}

/** 清洗备注：限长，去掉首尾空白。 */
export function normalizeNote(value) {
  return typeof value === 'string' ? value.trim().slice(0, MAX_NOTE_LENGTH) : ''
}

/** 把一条记录的任意输入收敛成稳定形状。 */
export function normalizeEntry(raw, now = new Date()) {
  const source = raw && typeof raw === 'object' ? raw : {}
  return {
    tags: normalizeTags(source.tags),
    note: normalizeNote(source.note),
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : now.toISOString()
  }
}

const emptyState = () => ({ schemaVersion: SCHEMA_VERSION, entries: {} })

/** 丢弃无法识别的条目，避免一条坏数据拖垮整个面板。 */
export function normalizeState(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const entries = {}
  const rawEntries = source.entries && typeof source.entries === 'object' ? source.entries : {}
  for (const [id, value] of Object.entries(rawEntries)) {
    if (typeof id !== 'string' || !id) continue
    if (!value || typeof value !== 'object') continue
    const entry = normalizeEntry(value)
    if (entry.tags.length === 0 && entry.note === '') continue
    entries[id] = entry
  }
  return { schemaVersion: SCHEMA_VERSION, entries }
}

/**
 * 会话元数据存储。
 *
 * 写入串行化并原子替换：面板上的每次保存都立即落盘，重开不丢。
 */
export function createMetaStore(directory) {
  const file = join(directory, 'session-meta.json')
  let cached
  let chain = Promise.resolve()

  const read = async () => {
    if (cached !== undefined) return cached
    try {
      cached = normalizeState(JSON.parse(await readFile(file, 'utf8')))
    } catch (error) {
      if (error && error.code === 'ENOENT') cached = emptyState()
      else cached = emptyState()
    }
    return cached
  }

  const persist = (state) => {
    const run = async () => {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
      await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600
      })
      await rename(temporary, file)
    }
    const pending = chain.then(run, run)
    chain = pending.then(
      () => undefined,
      () => undefined
    )
    return pending
  }

  return {
    /** 全部条目（只读快照）。 */
    async all() {
      return { ...(await read()).entries }
    },
    /**
     * 合并一次修改并落盘。
     * @param id 会话 id
     * @param patch 只覆盖传入的字段
     */
    async update(id, patch) {
      const state = await read()
      const current = normalizeEntry(state.entries[id])
      const next = normalizeEntry(
        {
          tags: patch.tags === undefined ? current.tags : patch.tags,
          note: patch.note === undefined ? current.note : patch.note,
          updatedAt: new Date().toISOString()
        }
      )
      const entries = { ...state.entries }
      if (next.tags.length === 0 && next.note === '') delete entries[id]
      else entries[id] = next
      cached = { schemaVersion: SCHEMA_VERSION, entries }
      await persist(cached)
      return next
    }
  }
}
