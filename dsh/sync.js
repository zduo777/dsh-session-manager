/**
 * 会话同步：把 DSH 的会话日志增量推到 WebDAV 服务端，也能从远端拉回本地。
 *
 * 沿用在自建 WebDAV 上验证过的三条规则：
 *   1. 只做 PUT/MKCOL/HEAD/DELETE，不扫远端目录（webdavfs 深目录会卡死）；
 *   2. 本地 manifest 记 size+mtime，只传变更文件；
 *   3. 服务端偶尔对已完整上传的文件回 423 Locked，按远端大小一致就当成功。
 * 另外系统解析器会间歇性失败，所以自己按多个解析器取 IP，再用 --resolve 钉住。
 *
 * 跨平台：口令来源、DNS 解析、空设备、curl 位置都交给 platform.js。
 * macOS 用钥匙串 + dig，Windows 用 DPAPI 凭据文件 + Resolve-DnsName；
 * 口令只经 stdin 交给 curl，不写配置文件、不进命令行。
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile, readdir, unlink } from 'node:fs/promises'
import { dirname, join, posix, relative, sep } from 'node:path'

import {
  DEV_NULL,
  IS_MAC,
  IS_WIN,
  PLATFORM_LABEL,
  readDpapiSecret,
  readPlainSecret,
  resolveBinary,
  resolveHostIp,
  run,
  syncAvailability
} from './platform.js'

const DEFAULTS = {
  // 不预置主机：同步默认关闭，要用的人自己填 host / remoteBase / user。
  host: '',
  remoteBase: '/dsh',
  remoteDir: 'dsh',
  user: '',
  intervalMinutes: 30,
  concurrency: 2,
  timeoutSeconds: 300,
  maxRetries: 3,
  // 同一会话两端都改过时：local-wins（默认，照旧上传本机）或 skip（先不传，等人工处置）
  conflictPolicy: 'local-wins'
}

const UNCONFIGURED = '未配置同步主机或用户名（sync.host / sync.user）'

const SKIP_NAMES = new Set(['.DS_Store', 'session.lock'])
const SKIP_PREFIX = '._'

/** 把路径按 WebDAV 规则逐段编码。 */
export const encodePath = (path) =>
  path
    .split('/')
    .map((segment) => (segment ? encodeURIComponent(segment) : segment))
    .join('/')

/** 远端清单格式：2 起带 tombstones，才分得清「另一台删了」和「我这台还没见过」。 */
export const REMOTE_MANIFEST_VERSION = 2
/** 墓碑保留 90 天：够两台机器轮流同步几十轮，清单又不至于无限长。 */
export const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000

/** 文件条目：值必须是对象（size/mtime）。 */
const cleanFiles = (value) =>
  Object.fromEntries(
    Object.entries(value ?? {}).filter(
      ([rel, meta]) => typeof rel === 'string' && !rel.includes('..') && meta && typeof meta === 'object'
    )
  )

/** 墓碑条目：值是删除时间戳（数字），不能和文件条目共用过滤。 */
const cleanTombstones = (value) =>
  Object.fromEntries(
    Object.entries(value ?? {})
      .filter(([rel, deletedAt]) => typeof rel === 'string' && !rel.includes('..') && Number.isFinite(Number(deletedAt)))
      .map(([rel, deletedAt]) => [rel, Number(deletedAt)])
  )

/** 兼容 v1（一张扁平的文件表）与 v2（files + tombstones）。 */
export function normalizeRemoteManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { files: {}, tombstones: {} }
  const hasFiles = raw.files && typeof raw.files === 'object' && !Array.isArray(raw.files)
  return {
    files: cleanFiles(hasFiles ? raw.files : raw),
    tombstones: cleanTombstones(raw.tombstones)
  }
}

/**
 * 合并两端清单：同一文件取 mtime 较新的一份（并列取本机），墓碑取较晚的删除时间，
 * 删过之后又写过（mtime 更新）的会话保留。
 */
export function mergeManifests({ local = {}, remote = {}, tombstones = {}, now = Date.now() } = {}) {
  const files = { ...cleanFiles(remote) }
  for (const [rel, meta] of Object.entries(cleanFiles(local))) {
    const existing = files[rel]
    if (!existing || (Number(meta?.mtime) || 0) >= (Number(existing?.mtime) || 0)) files[rel] = meta
  }
  const cutoff = now - TOMBSTONE_TTL_MS
  const merged = {}
  for (const [rel, deletedAt] of Object.entries(cleanTombstones(tombstones))) {
    if (deletedAt >= cutoff) merged[rel] = deletedAt
  }
  for (const [rel, meta] of Object.entries(files)) {
    const deletedAt = merged[rel]
    if (deletedAt !== undefined && deletedAt >= (Number(meta?.mtime) || 0)) delete files[rel]
  }
  return { files, tombstones: merged }
}

/** 远端相对路径的第一段就是工作区目录（`--D-cache-proj--`），面板按它分组。 */
export const workspaceOf = (rel) => (rel.split('/')[0] || '')

/** 递归收集要同步的会话文件。 */
export async function collectSessionFiles(root) {
  const files = []
  const walk = async (dir) => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
        continue
      }
      if (!entry.isFile()) continue
      if (SKIP_NAMES.has(entry.name) || entry.name.startsWith(SKIP_PREFIX)) continue
      if (!/\.(zstd|jsonl|jsonl\.zstd)$/.test(entry.name)) continue
      try {
        const info = await stat(full)
        files.push({
          path: full,
          rel: relative(root, full).split(sep).join('/'),
          size: info.size,
          mtime: Math.round(info.mtimeMs)
        })
      } catch {
        /* 读不到就跳过 */
      }
    }
  }
  await walk(root)
  return files
}

const readJson = async (path, fallback) => {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return fallback
  }
}

const writeJson = async (path, value) => {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await rename(temporary, path)
}

/** curl 配置文件里的值：反斜杠与双引号要转义。 */
const configValue = (value) => String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')

/**
 * 同步器。
 * @param {object} options root=本地会话目录，dataDir=插件数据目录
 */
export function createSyncer({ root, dataDir, config = {} }) {
  const settings = { ...DEFAULTS, ...config }
  const manifestPath = join(dataDir, 'sync-manifest.json')
  const statusPath = join(dataDir, 'sync-status.json')
  const dpapiPath = settings.passwordFile ?? join(dataDir, 'dav-password.dpapi')
  const legacyCurlConfig = join(dataDir, '.dav-curl.conf')
  const tombstonesPath = join(dataDir, 'sync-tombstones.json')
  const conflictsDir = join(dataDir, 'conflicts')

  let ip = null
  let ipAt = 0
  let running = null
  let timer = null
  let secret = null
  const knownDirs = new Set([''])

  const configured = Boolean(settings.host.trim() && settings.user.trim())
  const davBase = configured ? `https://${settings.host}${settings.remoteBase}` : ''

  /** 口令会从哪儿来：只描述来源，不读值。 */
  const credentialPlan = () => {
    if (typeof settings.passwordCommand === 'string' && settings.passwordCommand.trim()) return '自定义命令'
    if (process.env.DSH_DAV_PASSWORD) return '环境变量 DSH_DAV_PASSWORD'
    if (typeof settings.passwordFile === 'string' && settings.passwordFile.trim()) return `文件 ${settings.passwordFile}`
    if (IS_MAC) return 'macOS 钥匙串'
    if (IS_WIN) return existsSync(dpapiPath) ? 'Windows DPAPI 凭据文件' : '未配置（跑一次 scripts/set-dav-password.ps1）'
    return '未配置'
  }

  /** 逐个来源试口令，命中即返回；值只留在内存里。 */
  const readSecret = async () => {
    if (typeof settings.passwordCommand === 'string' && settings.passwordCommand.trim()) {
      const result = await run(settings.passwordCommand, [], { timeout: 15_000 })
      const value = result.stdout.replace(/\r?\n$/, '')
      if (result.code === 0 && value) return { value, source: '自定义命令' }
    }
    if (process.env.DSH_DAV_PASSWORD) {
      return { value: process.env.DSH_DAV_PASSWORD, source: '环境变量 DSH_DAV_PASSWORD' }
    }
    if (typeof settings.passwordFile === 'string' && settings.passwordFile.trim()) {
      const value = IS_WIN ? await readDpapiSecret(settings.passwordFile) : await readPlainSecret(settings.passwordFile)
      if (value) return { value, source: `文件 ${settings.passwordFile}` }
    }
    if (IS_MAC) {
      for (const extra of [['-a', settings.user], []]) {
        const result = await run(resolveBinary('security'), ['find-internet-password', '-s', settings.host, '-w', ...extra], {
          timeout: 10_000
        })
        const value = result.stdout.trim()
        if (result.code === 0 && value) return { value, source: 'macOS 钥匙串' }
      }
    }
    if (IS_WIN) {
      const value = await readDpapiSecret(dpapiPath)
      if (value) return { value, source: 'Windows DPAPI 凭据文件' }
    }
    return null
  }

  const credential = async (force = false) => {
    if (secret && !force) return secret
    secret = await readSecret()
    return secret
  }

  /** 没有口令就直接抛：别等第一个 PUT 才失败。 */
  const requireCredential = async () => {
    const auth = await credential()
    if (auth) return auth
    throw new Error(
      `无法读取 WebDAV 口令（来源：${credentialPlan()}）${
        IS_WIN ? '；先跑一次 scripts/set-dav-password.ps1 写入口令' : '；先跑一次 scripts/set-dav-password.sh 写入钥匙串'
      }`
    )
  }

  const forgetSecret = () => {
    secret = null
  }

  /** 老版本把口令明文写在 .dav-curl.conf，升级时顺手清掉。 */
  const dropLegacyCurlConfig = async () => {
    try {
      await unlink(legacyCurlConfig)
    } catch {
      /* 没有就算了 */
    }
  }

  /** 多来源取 IP：系统解析器会间歇性失败，所以自己问；拿不到就让 curl 走系统解析。 */
  const resolveIp = async (force = false) => {
    if (ip && !force && Date.now() - ipAt < 10 * 60 * 1000) return ip
    ip = await resolveHostIp(settings.host)
    ipAt = Date.now()
    return ip
  }

  /** 调一次 curl；口令走 --config - 从 stdin 进，不落盘也不进命令行。 */
  const curl = async ({ path, method = 'GET', upload, head = false, depth, output }) => {
    const auth = await requireCredential()
    const target = `${davBase}${encodePath(path)}`
    const args = ['--config', '-', '--connect-timeout', '15', '--max-time', String(settings.timeoutSeconds)]
    if (head) args.push('-sSI')
    else args.push('-o', output ?? DEV_NULL, '-w', '%{http_code}')
    const address = await resolveIp()
    if (address) args.push('--resolve', `${settings.host}:443:${address}`)
    if (method !== 'GET') args.push('-X', method)
    if (depth) args.push('-H', `Depth: ${depth}`)
    if (upload) args.push('-T', upload)
    args.push(target)
    const configText = `user = "${configValue(settings.user)}:${configValue(auth.value)}"\nsilent\nshow-error\n`
    const result = await run(resolveBinary('curl'), args, {
      timeout: (settings.timeoutSeconds + 30) * 1000,
      input: configText
    })
    return { code: result.code, http: result.stdout.trim(), stderr: result.stderr.trim() }
  }

  const remoteSize = async (path) => {
    const result = await curl({ path, head: true })
    const match = (result.stderr || '').match(/content-length:\s*(\d+)/i) ?? null
    const also = (result.http || '').match(/content-length:\s*(\d+)/i)
    const line = match ?? also
    return line ? Number(line[1]) : null
  }

  /** 目录是否真的存在：MKCOL 对已存在目录会回 405/409，服务端偶发 401/503，用 PROPFIND 复核。 */
  const dirExists = async (path) => {
    const result = await curl({ path, method: 'PROPFIND', depth: '0' })
    return result.http === '207'
  }

  const makeDir = async (path) => {
    let lastHttp = ''
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const result = await curl({ path, method: 'MKCOL' })
      lastHttp = result.http || String(result.code)
      if (result.code === 0 && ['201', '200', '301', '405', '409'].includes(result.http)) return { ok: true }
      if (await dirExists(path)) return { ok: true }
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 400))
    }
    return { ok: false, http: lastHttp }
  }

  const ensureDir = async (dirPath) => {
    if (knownDirs.has(dirPath)) return { ok: true }
    const segments = dirPath.split('/').filter(Boolean)
    let current = ''
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment
      if (knownDirs.has(current)) continue
      const made = await makeDir(`/${settings.remoteDir}/${current}`)
      if (!made.ok) return made
      knownDirs.add(current)
    }
    return { ok: true }
  }

  const dirFailure = (made) =>
    made.http === '401' ? '认证失败（HTTP 401），检查 WebDAV 口令' : `MKCOL 失败（${made.http || '无响应'}）`

  const putFile = async (file) => {
    const dir = posix.dirname(file.rel) === '.' ? '' : posix.dirname(file.rel)
    if (dir) {
      const ensured = await ensureDir(dir)
      if (!ensured.ok) return { ok: false, error: dirFailure(ensured) }
    }
    const remotePath = `/${settings.remoteDir}/${file.rel}`
    let lastHttp = ''
    for (let attempt = 1; attempt <= settings.maxRetries; attempt += 1) {
      const result = await curl({ path: remotePath, method: 'PUT', upload: file.path })
      lastHttp = result.http || String(result.code)
      if (result.code === 0 && ['201', '204', '200'].includes(result.http)) return { ok: true }
      if (result.http === '401') {
        // 并发下服务端偶尔回 401：丢掉缓存的口令再试一次
        forgetSecret()
      }
      if (result.http === '423') {
        const size = await remoteSize(remotePath)
        if (size === file.size) return { ok: true, note: '423 但远端大小一致' }
        await curl({ path: remotePath, method: 'DELETE' })
        const retry = await curl({ path: remotePath, method: 'PUT', upload: file.path })
        if (retry.code === 0 && ['201', '204', '200'].includes(retry.http)) return { ok: true }
      }
      if (result.code === 6) await resolveIp(true)
      const transient = result.code !== 0 || Number(result.http) >= 500 || result.http === '401' || result.http === '423'
      if (!transient) return { ok: false, error: `HTTP ${result.http || result.code} ${result.stderr.slice(0, 160)}` }
      await new Promise((resolve) => setTimeout(resolve, attempt * 3000))
    }
    return { ok: false, error: lastHttp === '401' ? '认证失败（HTTP 401），检查 WebDAV 口令' : '重试后仍失败' }
  }

  const deleteRemote = async (rel) => {
    const result = await curl({ path: `/${settings.remoteDir}/${rel}`, method: 'DELETE' })
    return result.code === 0 && ['204', '404', '200'].includes(result.http)
  }

  const remoteManifestPath = `/${settings.remoteDir}/manifest.json`

  /**
   * 推清单到远端：并集 + 墓碑。
   *
   * 0.5.1 及以前是本地清单整份 PUT，谁最后同步谁覆盖谁；0.5.2 改成并集，但删掉的
   * 会话还会被另一台的清单带回来。0.5.3 起清单升到 v2，带 tombstones：本机删掉的
   * 会话记一条删除时间，另一台合并时看到墓碑比文件 mtime 新就不再保留这条。
   */
  const uploadManifest = async (removed = new Set()) => {
    let remote = { files: {}, tombstones: {} }
    try {
      remote = (await readRemoteManifest()) ?? remote
    } catch {
      remote = { files: {}, tombstones: {} }
    }
    const local = await readJson(manifestPath, {})
    const localTombstones = await readJson(tombstonesPath, {})
    const now = Date.now()
    for (const rel of removed) localTombstones[rel] = now
    const merged = mergeManifests({
      local,
      remote: remote.files,
      tombstones: { ...remote.tombstones, ...localTombstones },
      now
    })
    await writeJson(tombstonesPath, merged.tombstones)
    const temporary = join(dataDir, '.merged-manifest.json')
    try {
      await writeJson(temporary, {
        version: REMOTE_MANIFEST_VERSION,
        uploadedAt: new Date(now).toISOString(),
        files: merged.files,
        tombstones: merged.tombstones
      })
      const result = await curl({ path: remoteManifestPath, method: 'PUT', upload: temporary })
      return result.code === 0 && ['201', '204', '200'].includes(result.http)
    } finally {
      await rm(temporary, { force: true })
    }
  }

  /** 读远端清单（兼容 v1 扁平表）；没有就返回 null。 */
  const readRemoteManifest = async () => {
    await requireCredential()
    const temporary = join(dataDir, '.remote-manifest.json')
    const result = await curl({ path: remoteManifestPath, output: temporary })
    if (result.code !== 0 || result.http !== '200') return null
    const parsed = await readJson(temporary, null)
    await rm(temporary, { force: true })
    return parsed && typeof parsed === 'object' ? normalizeRemoteManifest(parsed) : null
  }

  const runOnce = async () => {
    const startedAt = Date.now()
    const status = {
      running: true,
      startedAt,
      source: root,
      remote: configured ? `${davBase}/${settings.remoteDir}` : '',
      intervalMinutes: settings.intervalMinutes,
      uploaded: 0,
      skipped: 0,
      failed: 0,
      deleted: 0,
      errors: []
    }
    try {
      if (!root) throw new Error('找不到会话目录')
      await requireCredential()
      await dropLegacyCurlConfig()
      const [files, manifest, remoteSnapshot] = await Promise.all([
        collectSessionFiles(root),
        readJson(manifestPath, {}),
        readRemoteManifest().catch(() => null)
      ])
      const remoteFiles = remoteSnapshot?.files ?? {}
      const nextManifest = { ...manifest }
      const pending = []
      const conflicts = []
      for (const file of files) {
        const previous = manifest[file.rel]
        if (previous && previous.size === file.size && previous.mtime === file.mtime) {
          status.skipped += 1
          continue
        }
        // 同一会话两端都改过，且另一端更晚：默认仍以本机为准（照旧上传），
        // 但记进 conflicts 让人看得见；conflictPolicy=skip 时先不动，等人工处置。
        const remoteMeta = remoteFiles[file.rel]
        if (remoteMeta && (Number(remoteMeta.mtime) || 0) > file.mtime) {
          conflicts.push(file.rel)
          if (settings.conflictPolicy === 'skip') {
            status.skipped += 1
            continue
          }
        }
        pending.push(file)
      }

      let cursor = 0
      const worker = async () => {
        while (cursor < pending.length) {
          const file = pending[cursor]
          cursor += 1
          const result = await putFile(file)
          if (result.ok) {
            status.uploaded += 1
            nextManifest[file.rel] = { size: file.size, mtime: file.mtime }
          } else {
            status.failed += 1
            if (status.errors.length < 8) status.errors.push(`${file.rel}: ${result.error}`)
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(settings.concurrency, pending.length || 1) }, worker))

      // 本地已删的会话：远端也删掉（只删 manifest 里记过的，不扫远端）
      const present = new Set(files.map((file) => file.rel))
      for (const rel of Object.keys(manifest)) {
        if (present.has(rel)) continue
        if (await deleteRemote(rel)) {
          delete nextManifest[rel]
          status.deleted += 1
        }
      }

      // 本机删掉的条目：合并清单时要把它们从远端那份里剔掉，别被带回来
      const removed = new Set(Object.keys(manifest).filter((rel) => !(rel in nextManifest)))
      status.conflictCount = conflicts.length
      if (conflicts.length > 0) status.conflicts = conflicts.slice(0, 8)
      await writeJson(manifestPath, nextManifest)
      if (status.failed === 0) status.manifestPushed = await uploadManifest(removed)
      status.ok = status.failed === 0
      status.finishedAt = Date.now()
      status.durationMs = status.finishedAt - startedAt
    } catch (error) {
      status.ok = false
      status.finishedAt = Date.now()
      status.durationMs = status.finishedAt - startedAt
      status.errors.push(error?.message ?? String(error))
    } finally {
      status.running = false
    }
    await writeJson(statusPath, status)
    return status
  }

  const api = {
    /** 触发一次同步；已在跑时直接返回当前状态。 */
    async run() {
      if (!configured) return { started: false, status: await api.status() }
      if (running) return { started: false, status: await api.status() }
      running = runOnce().finally(() => {
        running = null
      })
      const status = await running
      return { started: true, status }
    },
    async status() {
      const stored = await readJson(statusPath, null)
      const availability = syncAvailability()
      const available = availability.available && configured
      return {
        ...(stored ?? { ok: null, uploaded: 0, skipped: 0, failed: 0, deleted: 0, errors: [] }),
        running: Boolean(running),
        source: root,
        remote: configured ? `${davBase}/${settings.remoteDir}` : '',
        intervalMinutes: settings.intervalMinutes,
        host: settings.host,
        configured,
        platform: PLATFORM_LABEL,
        credential: configured ? credentialPlan() : '未配置同步主机',
        available,
        unavailableReason: available ? '' : configured ? availability.reason : UNCONFIGURED,
        scheduled: Boolean(timer)
      }
    },
    /** 口令是否就绪（面板按需问，读一次就缓存）。 */
    async check() {
      if (!configured) return { ok: false, source: UNCONFIGURED }
      const auth = await credential(true)
      return { ok: Boolean(auth), source: auth?.source ?? credentialPlan() }
    },
    /** 远端清单里的会话，按本地状态分类；同时按工作区聚合，面板可以直接整组恢复。 */
    async remoteSessions() {
      if (!configured) return { ok: false, error: UNCONFIGURED, items: [] }
      let remote
      try {
        remote = await readRemoteManifest()
      } catch (error) {
        return { ok: false, error: error?.message ?? String(error), items: [] }
      }
      if (remote === null) {
        return { ok: false, error: '远端还没有清单（先成功同步一次）', remote: `${davBase}/${settings.remoteDir}`, items: [] }
      }
      const items = []
      for (const [rel, meta] of Object.entries(remote.files)) {
        if (typeof rel !== 'string' || rel.includes('..')) continue
        let localSize = null
        let localMtime = null
        try {
          const info = await stat(join(root, rel))
          localSize = info.size
          localMtime = Math.round(info.mtimeMs)
        } catch {
          localSize = null
        }
        const size = typeof meta?.size === 'number' ? meta.size : null
        const remoteMtime = typeof meta?.mtime === 'number' ? meta.mtime : null
        const local = localSize === null ? 'missing' : size === null || localSize === size ? 'same' : 'differs'
        items.push({
          rel,
          workspace: workspaceOf(rel),
          size,
          mtime: remoteMtime,
          localSize,
          localMtime,
          local,
          // 两端都改过时谁更晚：决定「拉回」会不会盖掉本机更新
          remoteNewer:
            local === 'differs' && remoteMtime !== null && localMtime !== null ? remoteMtime > localMtime : false
        })
      }
      items.sort((left, right) => (left.rel < right.rel ? -1 : 1))
      const grouped = new Map()
      for (const item of items) {
        const entry = grouped.get(item.workspace) ?? { name: item.workspace, total: 0, missing: 0, differs: 0 }
        entry.total += 1
        if (item.local === 'missing') entry.missing += 1
        if (item.local === 'differs') entry.differs += 1
        grouped.set(item.workspace, entry)
      }
      return {
        ok: true,
        remote: `${davBase}/${settings.remoteDir}`,
        total: items.length,
        missing: items.filter((item) => item.local === 'missing').length,
        differs: items.filter((item) => item.local === 'differs').length,
        tombstoned: Object.keys(remote.tombstones).length,
        workspaces: [...grouped.values()].sort((left, right) => (left.name < right.name ? -1 : 1)),
        items
      }
    },
    /**
     * 从远端把会话文件拉回本地。默认不覆盖已存在的文件；overwrite 时先把本机那份
     * 挪进 `conflicts/<时间戳>/<rel>`，不删不合并，需要时能手工取回。
     */
    async pull(rels, options = {}) {
      const result = { pulled: 0, skipped: 0, failed: 0, backedUp: 0, errors: [] }
      if (!root) throw new Error('找不到会话目录')
      if (!configured) throw new Error(UNCONFIGURED)
      const list = Array.isArray(rels) ? rels.filter((rel) => typeof rel === 'string' && !rel.includes('..')) : []
      if (list.length === 0) return result
      await requireCredential()
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      for (const rel of list) {
        const target = join(root, rel)
        let exists = false
        try {
          await stat(target)
          exists = true
        } catch {
          exists = false
        }
        if (exists && options.overwrite !== true) {
          result.skipped += 1
          continue
        }
        if (exists) {
          const backup = join(conflictsDir, stamp, rel)
          try {
            await mkdir(dirname(backup), { recursive: true, mode: 0o700 })
            await rename(target, backup)
            result.backedUp += 1
          } catch {
            result.failed += 1
            if (result.errors.length < 8) result.errors.push(`${rel}: 本机副本备份失败，未覆盖`)
            continue
          }
        }
        await mkdir(dirname(target), { recursive: true, mode: 0o700 })
        const temporary = `${target}.pulling`
        const response = await curl({ path: `/${settings.remoteDir}/${rel}`, output: temporary })
        if (response.code === 0 && response.http === '200') {
          await rename(temporary, target)
          result.pulled += 1
        } else {
          result.failed += 1
          if (result.errors.length < 8) result.errors.push(`${rel}: HTTP ${response.http || response.code}`)
          await rm(temporary, { force: true })
        }
      }
      return result
    },
    /** 按工作区把本机缺失的会话一次拉回；overwrite 时连两边都改过的也拉（先备份本机）。 */
    async pullWorkspace(workspace, options = {}) {
      const listing = await api.remoteSessions()
      if (listing.ok !== true) {
        return { pulled: 0, skipped: 0, failed: 0, backedUp: 0, rels: [], errors: [listing.error ?? '远端清单不可用'] }
      }
      const rels = listing.items
        .filter((item) => item.workspace === workspace)
        .filter((item) => item.local === 'missing' || (options.overwrite === true && item.local === 'differs'))
        .map((item) => item.rel)
      const result = await api.pull(rels, options)
      return { ...result, rels }
    },
    start() {
      if (timer) return
      const intervalMs = Math.max(5, Number(settings.intervalMinutes) || 30) * 60 * 1000
      void api.status().then((current) => {
        if (current.ok === null) void api.run().catch(() => undefined)
      })
      timer = setInterval(() => {
        void api.run().catch(() => undefined)
      }, intervalMs)
      if (typeof timer.unref === 'function') timer.unref()
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
    }
  }
  return api
}
