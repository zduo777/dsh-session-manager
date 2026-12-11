/**
 * 把「会话快照 + 投影缓存 + 工作区 + 标签」折叠成本面板要用的总览数据。
 *
 * 全程不读会话日志：标题、轮次、最近提问来自持久投影缓存，体积来自持久化
 * 快照。这样打开面板是几十毫秒级，不会因为几百个会话卡住。
 */

const DAY = 24 * 60 * 60 * 1000

/** 最近活动时间：优先最近提问，其次创建时间。 */
export function activityOf(row) {
  return row.lastPromptAt ?? row.createdAt ?? 0
}

/** 空会话：投影明确标为空，或没有任何已结束轮次且没有提问时间。 */
export function isBlank(row) {
  if (row.blank === true) return true
  if (row.turns === undefined && row.lastPromptAt === null) return true
  return row.turns === 0
}

/** 体积档位：面板上用来提示「这个会话很大」。 */
export function sizeTier(bytes) {
  if (!Number.isFinite(bytes)) return 'unknown'
  if (bytes >= 20 * 1024 * 1024) return 'huge'
  if (bytes >= 5 * 1024 * 1024) return 'large'
  return 'normal'
}

/** 长期未用：90 天内没有活动。 */
export function isStale(row, now = Date.now()) {
  return now - activityOf(row) > 90 * DAY
}

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']

/** 把一条定时任务的规则说成人话，客户端不用懂 schedule 的字段。 */
export function describeSchedule(task) {
  if (!task || typeof task !== 'object') return ''
  const time = typeof task.time === 'string' ? task.time.slice(0, 5) : ''
  switch (task.kind) {
    case 'at':
      return '一次性'
    case 'after': {
      const seconds = Number(task.afterSeconds)
      if (!Number.isFinite(seconds) || seconds <= 0) return '一次性'
      if (seconds % 3600 === 0) return `一次性（${seconds / 3600} 小时后）`
      if (seconds % 60 === 0) return `一次性（${seconds / 60} 分钟后）`
      return `一次性（${seconds} 秒后）`
    }
    case 'every': {
      const seconds = Number(task.everySeconds)
      if (!Number.isFinite(seconds) || seconds <= 0) return '固定间隔'
      if (seconds % 3600 === 0) return `每 ${seconds / 3600} 小时`
      if (seconds % 60 === 0) return `每 ${seconds / 60} 分钟`
      return `每 ${seconds} 秒`
    }
    case 'daily':
      return `每天 ${time}`
    case 'weekly': {
      const days = Array.isArray(task.weekdays)
        ? task.weekdays.map((day) => WEEKDAY_LABELS[Number(day) - 1] ?? String(day)).join('、')
        : ''
      return days ? `每周${days} ${time}` : `每周 ${time}`
    }
    case 'cron':
      return `cron ${task.expression ?? ''}`.trim()
    default:
      return ''
  }
}

const toEpoch = (value) => {
  if (typeof value !== 'string') return NaN
  const epoch = Date.parse(value)
  return Number.isFinite(epoch) ? epoch : NaN
}

/**
 * 按会话聚合定时任务。
 * @param {Array} tasks schedule catalog 原始条目
 * @returns {Map<string, {count:number, active:number, nextAt:number|null, items:Array}>}
 */
export function summarizeSchedules(tasks) {
  const map = new Map()
  for (const task of Array.isArray(tasks) ? tasks : []) {
    const sessionId = task?.sessionId
    if (typeof sessionId !== 'string' || !sessionId) continue
    const entry = map.get(sessionId) ?? { count: 0, active: 0, nextAt: null, items: [] }
    entry.count += 1
    const active = task.status !== 'inactive'
    if (active) entry.active += 1
    const nextAt = toEpoch(task.scheduledAt)
    if (active && Number.isFinite(nextAt) && (entry.nextAt === null || nextAt < entry.nextAt)) entry.nextAt = nextAt
    entry.items.push({
      id: typeof task.id === 'string' ? task.id : '',
      title: typeof task.title === 'string' ? task.title : '',
      kind: typeof task.kind === 'string' ? task.kind : '',
      rule: describeSchedule(task),
      status: active ? 'active' : 'inactive',
      nextAt: Number.isFinite(nextAt) ? nextAt : null
    })
    map.set(sessionId, entry)
  }
  for (const entry of map.values()) {
    entry.items.sort((left, right) => {
      if (left.status !== right.status) return left.status === 'inactive' ? 1 : -1
      return (left.nextAt ?? Infinity) - (right.nextAt ?? Infinity)
    })
    entry.items = entry.items.slice(0, 8)
  }
  return map
}

/** 工作区按真实路径索引；会话 header.cwd 与工作区 path 同为规范化路径。 */
export function indexWorkspaces(workspaces) {
  const byPath = new Map()
  for (const workspace of workspaces) {
    if (typeof workspace?.path !== 'string') continue
    byPath.set(workspace.path, workspace)
  }
  return byPath
}

/** 生成一行总览记录。 */
export function buildRow({ header, snapshot, live, archived, pinned, workspace, cacheHit, meta, schedules }) {
  const sessionStats = cacheHit?.sessionStats
  const listMeta = cacheHit?.sessionListMetadata
  const turns = typeof sessionStats?.turns === 'number' ? sessionStats.turns : undefined
  const steps = typeof sessionStats?.steps === 'number' ? sessionStats.steps : undefined
  const createdAt = typeof header?.createdAt === 'number' ? header.createdAt : undefined
  const lastPromptAt =
    typeof listMeta?.lastPromptAt === 'number'
      ? listMeta.lastPromptAt
      : listMeta?.lastPromptAt === null
        ? null
        : undefined
  const bytes = typeof snapshot?.sizeBytes === 'number' ? snapshot.sizeBytes : undefined
  const cwd = typeof header?.cwd === 'string' ? header.cwd : ''
  const title = typeof cacheHit?.title === 'string' && cacheHit.title.trim() ? cacheHit.title.trim() : ''

  return {
    id: header.id,
    title,
    cwd,
    createdAt,
    lastPromptAt: lastPromptAt ?? null,
    blank: isBlank({ blank: listMeta?.blank, turns, lastPromptAt }),
    turns: turns ?? null,
    steps: steps ?? null,
    bytes: bytes ?? null,
    live: live === true,
    archived: archived === true,
    pinned: pinned === true,
    workspaceId: workspace?.id ?? null,
    workspaceTitle: workspace?.title ?? '',
    isSeeded: header.isSeeded === true,
    parentSession: header.parentSession ?? null,
    formatStatus: snapshot?.formatStatus ?? null,
    tags: meta?.tags ?? [],
    note: meta?.note ?? '',
    schedules: schedules ?? null
  }
}

/**
 * 总览。
 * @param {object} input
 * @param {Array} input.snapshots 持久化快照，每项含 header / sizeBytes / formatStatus
 * @param {Set<string>} input.liveIds 当前活会话 id
 * @param {Set<string>} input.archivedIds 已归档 id
 * @param {Set<string>} input.pinnedIds 已置顶 id
 * @param {Array} input.workspaces 工作区记录
 * @param {(header: object) => object|undefined} input.readCache 读取投影缓存
 * @param {Record<string, {tags: string[], note: string}>} input.meta 标签备注
 */
export function buildOverview({ snapshots, liveIds, archivedIds, pinnedIds, workspaces, readCache, meta, schedules }) {
  const byPath = indexWorkspaces(workspaces)
  const rows = []
  for (const snapshot of snapshots) {
    const header = snapshot?.header
    if (!header || typeof header.id !== 'string') continue
    const workspace = byPath.get(header.cwd) ?? null
    const cacheHit = readCache?.(header)
    rows.push(
      buildRow({
        header,
        snapshot,
        live: liveIds.has(header.id),
        archived: archivedIds.has(header.id),
        pinned: pinnedIds.has(header.id),
        workspace,
        cacheHit,
        meta: meta[header.id],
        schedules: schedules?.get(header.id) ?? null
      })
    )
  }
  rows.sort((left, right) => activityOf(right) - activityOf(left))

  const countsByWorkspace = new Map()
  for (const row of rows) {
    const key = row.workspaceId ?? '__orphan__'
    const bucket = countsByWorkspace.get(key) ?? {
      id: row.workspaceId,
      title: row.workspaceTitle || '未归属工作区',
      sessions: 0,
      archived: 0,
      bytes: 0,
      lastPromptAt: null
    }
    bucket.sessions += 1
    if (row.archived) bucket.archived += 1
    bucket.bytes += row.bytes ?? 0
    const activity = activityOf(row)
    if (activity && (bucket.lastPromptAt === null || activity > bucket.lastPromptAt)) {
      bucket.lastPromptAt = activity
    }
    countsByWorkspace.set(key, bucket)
  }
  for (const workspace of workspaces) {
    if (!countsByWorkspace.has(workspace.id)) {
      countsByWorkspace.set(workspace.id, {
        id: workspace.id,
        title: workspace.title ?? '',
        sessions: 0,
        archived: 0,
        bytes: 0,
        lastPromptAt: null
      })
    }
  }

  const tags = new Set()
  for (const row of rows) for (const tag of row.tags) tags.add(tag)

  const totals = {
    sessions: rows.length,
    bytes: rows.reduce((sum, row) => sum + (row.bytes ?? 0), 0),
    blank: rows.filter((row) => row.blank).length,
    archived: rows.filter((row) => row.archived).length,
    pinned: rows.filter((row) => row.pinned).length,
    workspaces: workspaces.filter((workspace) => workspace && workspace.id).length,
    scheduled: rows.filter((row) => (row.schedules?.count ?? 0) > 0).length,
    scheduleTasks: rows.reduce((sum, row) => sum + (row.schedules?.count ?? 0), 0)
  }

  return {
    sessions: rows,
    workspaces: [...countsByWorkspace.values()].sort((left, right) => right.sessions - left.sessions),
    tags: [...tags].sort((left, right) => left.localeCompare(right, 'zh-Hans-CN')),
    totals
  }
}
