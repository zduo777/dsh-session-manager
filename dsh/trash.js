/**
 * 回收站：把会话目录整体移到本插件的数据目录下，可原样搬回。
 *
 * 只做目录重命名，不删任何文件；会话日志、附件都在原目录里，恢复即还原。
 */
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const MANIFEST = 'trash.json'

/** 会话日志根目录的候选位置；配置里给了就只用配置的。 */
export function sessionRootCandidates({ configured, home = process.env.HOME ?? '', harnessHome }) {
  if (typeof configured === 'string' && configured.trim()) return [configured.trim()]
  if (typeof harnessHome === 'string' && harnessHome.trim()) return [join(harnessHome.trim(), 'sessions')]
  const candidates = [
    join(home, 'Library', 'Application Support', 'dsh-desktop', 'harness', 'sessions'),
    join(home, '.dsh', 'sessions')
  ]
  return candidates
}

const safeReadDir = async (path) => {
  try {
    return await readdir(path, { withFileTypes: true })
  } catch {
    return []
  }
}

/**
 * 在候选根目录里找出这些会话对应的实际目录。
 * @param {string[]} roots 候选会话根目录
 * @param {Iterable<string>} ids 需要的会话 id
 * @returns {Promise<Map<string, string>>} id → 会话目录绝对路径
 */
export async function locateSessionDirs(roots, ids) {
  const wanted = new Set(ids)
  const found = new Map()
  if (wanted.size === 0) return found
  for (const root of roots) {
    const projects = await safeReadDir(root)
    for (const project of projects) {
      if (!project.isDirectory()) continue
      if (found.size === wanted.size) return found
      const projectDir = join(root, project.name)
      const sessions = await safeReadDir(projectDir)
      for (const session of sessions) {
        if (!session.isDirectory()) continue
        if (!wanted.has(session.name)) continue
        if (!found.has(session.name)) found.set(session.name, join(projectDir, session.name))
      }
    }
  }
  return found
}

const readManifest = async (directory) => {
  try {
    const parsed = JSON.parse(await readFile(join(directory, MANIFEST), 'utf8'))
    return Array.isArray(parsed?.items) ? parsed.items : []
  } catch {
    return []
  }
}

const writeManifest = async (directory, items) => {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const file = join(directory, MANIFEST)
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temporary, `${JSON.stringify({ items }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await rename(temporary, file)
}

/**
 * 回收站。
 * @param {string} directory 本插件数据目录（回收站放在其下）
 */
export function createTrash(directory) {
  const filesDir = join(directory, 'trash', 'files')

  return {
    /** 回收站条目，最新的在前。 */
    async list() {
      const items = await readManifest(directory)
      return items.slice().sort((left, right) => String(right.trashedAt).localeCompare(String(left.trashedAt)))
    },
    /**
     * 把会话目录搬进回收站。
     * @param {{id: string, title?: string, sourceDir: string, bytes?: number}} entry
     */
    async move(entry) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const target = join(filesDir, `${stamp}__${entry.id}`)
      await mkdir(filesDir, { recursive: true, mode: 0o700 })
      await rename(entry.sourceDir, target)
      const items = await readManifest(directory)
      const record = {
        id: entry.id,
        title: entry.title ?? '',
        originalPath: entry.sourceDir,
        trashedPath: target,
        trashedAt: new Date().toISOString(),
        bytes: Number.isFinite(entry.bytes) ? entry.bytes : null
      }
      await writeManifest(directory, [...items.filter((item) => item.id !== entry.id), record])
      return record
    },
    /**
     * 从回收站恢复一条：原目录已存在时拒绝，避免覆盖。
     * @param {string} id 会话 id
     */
    async restore(id) {
      const items = await readManifest(directory)
      const record = items.find((item) => item.id === id)
      if (!record) throw new Error('回收站里没有这个会话。')
      try {
        await stat(record.originalPath)
        throw new Error('原位置已有同名目录，未恢复，避免覆盖。')
      } catch (error) {
        if (error && error.code !== 'ENOENT') throw error
      }
      await rename(record.trashedPath, record.originalPath)
      await writeManifest(directory, items.filter((item) => item.id !== id))
      return record
    },
    /** 彻底删除回收站条目（只在本插件目录内动手）。 */
    async purge(id) {
      const items = await readManifest(directory)
      const record = items.find((item) => item.id === id)
      if (!record) return false
      await rm(record.trashedPath, { recursive: true, force: true })
      await writeManifest(directory, items.filter((item) => item.id !== id))
      return true
    }
  }
}
