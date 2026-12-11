/**
 * 会话管理面板 —— 浏览器侧。
 *
 * 一个整页面板 + 侧栏图标 + 会话行菜单项。数据全部来自本插件的 Host 路由；
 * 打开面板时只拼快照与投影缓存，不读会话日志。
 */

const MODULE_ID = '@qingchen/dsh-session-manager'
const PANEL_ID = 'qingchen-session-manager'
const STYLE_ID = `${PANEL_ID}-style`
const API = '/api/qingchen-session-manager'
const DAY = 24 * 60 * 60 * 1000

let React = null

/** 面板 CSS：跟随 DSH 主题 token，容器查询按面板自身宽度重排。 */
const CSS = `
.sm-root {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  gap: 12px;
  padding: calc(var(--dsh-frame-top-clearance, 0px) + 16px) 20px 16px;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary, inherit);
  background: var(--dsw-alias-bg-base, transparent);
  font-size: 13px;
}
.sm-header { display: flex; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.sm-title { font-size: 17px; font-weight: 600; margin: 0; line-height: 1.35; }
.sm-subtitle { margin: 2px 0 0; font-size: 12px; color: var(--dsw-alias-label-secondary, #888); }
.sm-headerActions { margin-left: auto; display: flex; gap: 8px; align-items: center; }
.sm-btn {
  font: inherit; font-size: 12px; line-height: 1; padding: 7px 11px; border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3));
  background: var(--dsw-alias-bg-layer-1, transparent);
  color: inherit; cursor: pointer; white-space: nowrap;
}
.sm-btn:hover { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.12)); }
.sm-btn:disabled { opacity: .5; cursor: default; }
.sm-btn.sm-primary {
  background: var(--dsw-alias-label-primary, #111);
  border-color: transparent;
  color: var(--dsw-alias-bg-base, #fff);
}
.sm-btn.sm-primary:disabled { opacity: .55; }
.sm-btn.sm-danger { color: var(--dsw-alias-state-error-primary, #d33); }
.sm-btn.sm-ghost { background: transparent; }
.sm-btn[data-on='true'] {
  background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.16));
  border-color: var(--dsw-alias-border-l2, rgba(127,127,127,.45));
}
.sm-stats { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; }
.sm-stat {
  border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.18));
  border-radius: 9px; padding: 8px 10px; background: var(--dsw-alias-bg-layer-1, transparent);
  min-width: 0;
}
.sm-statLabel { font-size: 11px; color: var(--dsw-alias-label-secondary, #888); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sm-statValue { font-size: 16px; font-weight: 600; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-toolbar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.sm-input, .sm-select, .sm-textarea {
  font: inherit; font-size: 12px; padding: 6px 9px; border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3));
  background: var(--dsw-alias-bg-layer-1, transparent); color: inherit; min-width: 0;
}
.sm-input { flex: 1 1 200px; }
.sm-textarea { width: 100%; min-height: 84px; resize: vertical; box-sizing: border-box; line-height: 1.5; }
.sm-chips { display: flex; gap: 6px; flex-wrap: wrap; }
.sm-exportFiltered { margin-left: auto; }
.sm-chip {
  font: inherit; font-size: 12px; padding: 5px 10px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.25));
  background: transparent; color: var(--dsw-alias-label-secondary, #888); white-space: nowrap;
}
.sm-chip[data-on='true'] {
  background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.16));
  color: var(--dsw-alias-label-primary, inherit);
  border-color: var(--dsw-alias-border-l2, rgba(127,127,127,.4));
}
.sm-body { display: flex; gap: 12px; flex: 1 1 auto; min-height: 0; }
.sm-listWrap {
  flex: 1 1 auto; min-width: 0; min-height: 0; display: flex; flex-direction: column;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.18)); border-radius: 10px;
  overflow: hidden; background: var(--dsw-alias-bg-layer-1, transparent);
}
.sm-rowHead, .sm-row {
  display: grid;
  grid-template-columns: 30px minmax(0, 1fr) 150px 56px 78px 104px 84px 76px 116px;
  gap: 8px; align-items: center; padding: 0 10px;
}
.sm-sort {
  display: inline-flex; align-items: center; gap: 3px; min-width: 0;
  font: inherit; font-size: 11px; color: inherit; background: transparent;
  border: none; padding: 0; cursor: pointer; text-align: left;
}
.sm-sort:hover .sm-sortLabel { color: var(--dsw-alias-label-primary, inherit); }
.sm-sortLabel { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-sortArrow { opacity: .35; font-size: 10px; line-height: 1; }
.sm-sortArrow[data-on='true'] { opacity: .95; }
.sm-rowHead {
  height: 32px; font-size: 11px; color: var(--dsw-alias-label-secondary, #888);
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.18));
  background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.06));
}
.sm-rows { overflow: auto; flex: 1 1 auto; min-height: 0; }
.sm-row { height: 40px; border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.1)); cursor: pointer; }
.sm-row:hover { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.1)); }
.sm-row[data-active='true'] { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.16)); }
.sm-row[data-archived='true'] .sm-rowTitle { color: var(--dsw-alias-label-secondary, #888); }
.sm-rowTitle { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-rowTitle .sm-tag {
  display: inline-block; font-size: 10px; padding: 1px 5px; margin-right: 4px; border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.2));
  color: var(--dsw-alias-label-secondary, #888); vertical-align: 1px;
}
.sm-badge {
  display: inline-block; font-size: 11px; line-height: 1.5; padding: 1px 6px; border-radius: 5px;
  border: 1px solid transparent; white-space: nowrap;
}
.sm-badge[data-tone='warn'] {
  color: var(--dsw-alias-state-warn-primary, #b26a00);
  background: rgba(178, 106, 0, .12);
  border-color: rgba(178, 106, 0, .3);
}
.sm-badge[data-tone='error'] {
  color: var(--dsw-alias-state-error-primary, #d33);
  background: rgba(211, 51, 51, .12);
  border-color: rgba(211, 51, 51, .3);
}
.sm-badge[data-tone='ok'] {
  color: var(--dsw-alias-state-success-primary, #22c55e);
  background: rgba(34, 197, 94, .12);
  border-color: rgba(34, 197, 94, .3);
}
.sm-badge[data-tone='idle'] {
  color: var(--dsw-alias-label-secondary, #888);
  background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.16));
  border-color: var(--dsw-alias-border-l1, rgba(127,127,127,.3));
}
.sm-dim { color: var(--dsw-alias-label-secondary, #888); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sm-num { font-variant-numeric: tabular-nums; }
.sm-actions { display: flex; gap: 4px; justify-content: flex-end; }
.sm-mini {
  font: inherit; font-size: 11px; padding: 4px 7px; border-radius: 6px; cursor: pointer;
  border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary, #888);
  white-space: nowrap;
}
.sm-mini:hover { color: var(--dsw-alias-label-primary, inherit); background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.16)); }
.sm-empty { padding: 40px 16px; text-align: center; color: var(--dsw-alias-label-secondary, #888); }
.sm-detail {
  flex: 0 0 320px; min-width: 0; overflow: auto;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.18)); border-radius: 10px;
  padding: 12px; background: var(--dsw-alias-bg-layer-1, transparent);
}
.sm-detailHead { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.sm-detailTitle { font-size: 14px; font-weight: 600; flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.sm-field { margin: 10px 0; }
.sm-fieldLabel { font-size: 11px; color: var(--dsw-alias-label-secondary, #888); margin-bottom: 4px; }
.sm-kv { display: grid; grid-template-columns: 76px minmax(0, 1fr); gap: 4px 8px; font-size: 12px; }
.sm-kv dt { color: var(--dsw-alias-label-secondary, #888); }
.sm-kv dd { margin: 0; overflow-wrap: anywhere; }
.sm-locate-flash {
  animation: sm-locate 1.4s ease-out;
  border-radius: 6px;
}
@keyframes sm-locate {
  0% { box-shadow: inset 0 0 0 2px var(--dsw-alias-brand-primary, #4d6bfe); background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.2)); }
  100% { box-shadow: inset 0 0 0 2px transparent; background: transparent; }
}
.sm-locate-miss { animation: sm-locate-miss .45s ease-in-out; }
@keyframes sm-locate-miss {
  0%, 100% { transform: translateX(0); }
  30% { transform: translateX(-2px); }
  70% { transform: translateX(2px); }
}
.sm-detailActions { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
.sm-actionGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.sm-actionGrid .sm-btn, .sm-btn.sm-wide { width: 100%; text-align: center; }
.sm-trashRow[data-on='true'] { background: var(--dsw-alias-bg-layer-2, rgba(127,127,127,.12)); }
.sm-bulk {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  border-top: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.18));
  padding-top: 10px;
}
.sm-bulkText { font-size: 12px; color: var(--dsw-alias-label-secondary, #888); margin-right: auto; }
.sm-toast {
  position: fixed; right: 20px; bottom: 20px; z-index: 40; max-width: 360px;
  padding: 9px 13px; border-radius: 9px; font-size: 12px; line-height: 1.5;
  background: var(--dsw-alias-bg-overlay, #222); color: var(--dsw-alias-label-primary, #fff);
  border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.3));
  box-shadow: 0 8px 24px rgba(0,0,0,.18);
}
.sm-banner {
  padding: 8px 10px; border-radius: 8px; font-size: 12px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.2));
  color: var(--dsw-alias-state-warn-primary, #b26a00);
  background: var(--dsw-alias-bg-layer-1, transparent);
}
.sm-loading { padding: 40px 16px; text-align: center; color: var(--dsw-alias-label-secondary, #888); }
.sm-trashRow {
  display: grid; grid-template-columns: minmax(0,1fr) 150px 96px 120px; gap: 8px; align-items: center;
  padding: 10px; border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.1));
}
@container (max-width: 980px) {
  .sm-rowHead, .sm-row { grid-template-columns: 30px minmax(0, 1fr) 78px 104px 84px 76px 116px; }
  .sm-row .sm-workspace, .sm-rowHead .sm-workspace,
  .sm-row .sm-turns, .sm-rowHead .sm-turns { display: none; }
  .sm-stats { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@container (max-width: 760px) {
  .sm-body { flex-direction: column; }
  .sm-detail { flex: 0 0 auto; max-height: 46%; }
  .sm-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .sm-rowHead, .sm-row { grid-template-columns: 28px minmax(0, 1fr) 92px 84px 108px; }
  .sm-row .sm-size, .sm-rowHead .sm-size,
  .sm-row .sm-schedule, .sm-rowHead .sm-schedule { display: none; }
}
`

const OUTCOME_LABELS = { completed: '完成', interrupted: '中断', aborted: '中止', error: '出错', other: '异常' }

/** 会话「上次结果」：只认最后一回合，不看历史累计。 */
export function lastEnding(entry) {
  const last = entry?.last
  if (!last || typeof last.kind !== 'string') return null
  return last
}

/** 上次是否以异常收尾；完成或没有记录都算正常。 */
export function lastIsAbnormal(entry) {
  const last = lastEnding(entry)
  return Boolean(last && last.kind !== 'completed')
}

const lastAbnormalAt = (entry) => (lastIsAbnormal(entry) ? lastEnding(entry).at : null)

/** 表头排序：数字列缺失值排最后，文本列按中文排序。 */
export function compareRows(left, right, sort) {
  const dir = sort.dir === 'asc' ? 1 : -1
  const blankLast = (value) => (value === null || value === undefined)
  if (!sort.field) return 0
  let result
  switch (sort.field) {
    case 'title':
      result = String(left.title || '未命名会话').localeCompare(String(right.title || '未命名会话'), 'zh-Hans-CN')
      break
    case 'workspace':
      result = String(left.workspaceTitle || '未归属工作区').localeCompare(
        String(right.workspaceTitle || '未归属工作区'),
        'zh-Hans-CN'
      )
      break
    case 'turns':
      if (blankLast(left.turns) || blankLast(right.turns)) {
        result = blankLast(left.turns) === blankLast(right.turns) ? 0 : blankLast(left.turns) ? 1 : -1
      } else result = left.turns - right.turns
      break
    case 'outcome': {
      const leftAt = left.outcomeAbnormalAt ?? null
      const rightAt = right.outcomeAbnormalAt ?? null
      if (blankLast(leftAt) || blankLast(rightAt)) {
        return blankLast(leftAt) === blankLast(rightAt) ? 0 : blankLast(leftAt) ? 1 : -1
      }
      return leftAt - rightAt
    }
    case 'schedule': {
      const leftNext = left.schedules?.nextAt ?? null
      const rightNext = right.schedules?.nextAt ?? null
      if (blankLast(leftNext) || blankLast(rightNext)) {
        return blankLast(leftNext) === blankLast(rightNext) ? 0 : blankLast(leftNext) ? 1 : -1
      }
      return leftNext - rightNext
    }
    case 'bytes':
      if (blankLast(left.bytes) || blankLast(right.bytes)) {
        result = blankLast(left.bytes) === blankLast(right.bytes) ? 0 : blankLast(left.bytes) ? 1 : -1
      } else result = left.bytes - right.bytes
      break
    default:
      result = activity(left) - activity(right)
  }
  if (result === 0) result = activity(left) - activity(right)
  return result * dir
}

const UI_KEY = 'dsh-session-manager:ui'

/** 记住面板的页签与筛选：跳去会话再回来时恢复原样。 */
const loadUiState = () => {
  try {
    const raw = window.sessionStorage.getItem(UI_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

const SCROLL_KEY = 'dsh-session-manager:scroll'

const loadScroll = () => {
  try {
    const value = Number(window.sessionStorage.getItem(SCROLL_KEY))
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

let scrollTimer = null
const saveScroll = (top) => {
  clearTimeout(scrollTimer)
  scrollTimer = setTimeout(() => {
    try {
      window.sessionStorage.setItem(SCROLL_KEY, String(Math.round(top)))
    } catch {
      /* 记不住就算了 */
    }
  }, 200)
}

const saveUiState = (value) => {
  try {
    window.sessionStorage.setItem(UI_KEY, JSON.stringify(value))
  } catch {
    /* 记不住就算了 */
  }
}

const LOCATE_ID = 'qingchen-locate-session'
const LOCATE_FLASH = 'sm-locate-flash'
const LOCATE_MISS = 'sm-locate-miss'
const ROW_KEY_ATTR = 'data-row-key'

/** 侧栏「工作区」标题行里的定位按钮：图标与样式沿用该行现有按钮。 */
const LOCATE_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="2.6"/><path d="M8 1.6v2.2M8 12.2v2.2M1.6 8h2.2M12.2 8h2.2"/></svg>'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** apply() 注入的 ctx：定位逻辑要问 uiWorkspace 当前主视图是哪条会话。 */
let pluginCtx = null

/** DSH 的 uiWorkspace 服务；服务还没就绪或已卸载时返回 null。 */
function workspaceService() {
  try {
    return pluginCtx?.get?.('uiWorkspace') ?? null
  } catch {
    return null
  }
}

/**
 * DSH 侧栏自己的「未读」状态：手动标记与「后台跑完」都记在 workspace view 里。
 * 面板只读这份数据，不改它，避免和侧栏各记一套。
 */
const WORKSPACE_VIEW_KEY = 'dsh.workspace.view.v5'

function readUnreadSessionIds() {
  if (typeof window === 'undefined' || !window.localStorage) return []
  const keys = [WORKSPACE_VIEW_KEY]
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index)
      if (key && key.startsWith('dsh.workspace.view.') && !keys.includes(key)) keys.push(key)
    }
  } catch {
    /* 读不到就只试默认键 */
  }
  for (const key of keys) {
    try {
      const raw = window.localStorage.getItem(key)
      if (!raw) continue
      const value = JSON.parse(raw)
      if (Array.isArray(value?.unreadSessionIds)) {
        return value.unreadSessionIds.filter((id) => typeof id === 'string' && id)
      }
    } catch {
      /* 坏数据跳过 */
    }
  }
  return []
}

/**
 * 面板的两个实时筛选：
 *   进行中 —— 会话此刻有回合在跑（sessions 列表的 running）；
 *   未读   —— 侧栏标了未读，或后台刚跑完还没打开（uiSession 的 completionUnread）。
 * 服务拿不到时返回空集合，交给筛选自然显示 0 条，不影响其他功能。
 */
function liveStatusOf(ctx) {
  const running = new Set()
  const unread = new Set(readUnreadSessionIds())
  try {
    const list = ctx?.get?.('sessions')?.list?.getSnapshot?.()
    const ids = Array.isArray(list?.ids) ? list.ids : Object.keys(list?.byId ?? {})
    for (const id of ids) {
      if (list?.byId?.[id]?.running === true) running.add(id)
    }
  } catch {
    /* 服务不在就只留未读 */
  }
  try {
    const statuses = ctx?.get?.('uiSession')?.sessionStatus?.getSnapshot?.()
    if (statuses && typeof statuses.forEach === 'function') {
      statuses.forEach((status, id) => {
        if (status?.running === true) running.add(id)
        if (status?.completionUnread === true) unread.add(id)
      })
    }
  } catch {
    /* 同上 */
  }
  return { running, unread }
}

const sameIdSet = (left, right) => left.size === right.size && [...left].every((id) => right.has(id))

const sameLiveStatus = (left, right) => sameIdSet(left.running, right.running) && sameIdSet(left.unread, right.unread)

/** 侧栏行上的 data-row-key：会话是 `session:<id>`，工作区是 `workspace:<id>`。 */
const rowKeyOf = (node) => node?.getAttribute?.(ROW_KEY_ATTR) ?? ''

/** 当前会话行（选中态）：DSH 打开面板时不会给任何行标 aria-selected。 */
function selectedSessionRow() {
  return document.querySelector('[role="treeitem"][aria-selected="true"]')
}

/** 当前是否有主面板（含本插件的「会话管理」）占着主视图。 */
function activePanelId() {
  let layout
  try {
    layout = pluginCtx?.get?.('layout')
  } catch {
    layout = undefined
  }
  if (layout === undefined || layout === null) {
    try {
      layout = pluginCtx?.layout
    } catch {
      layout = undefined
    }
  }
  try {
    return layout?.panelInfo?.getSnapshot?.().activePanelId ?? null
  } catch {
    return null
  }
}

/**
 * 当前会话 id：优先问 uiWorkspace（面板打开时 DOM 里没有 aria-selected，
 * 但服务里的 mainReference 仍指向主视图那条会话），再退回侧栏选中行。
 */
function currentSessionId() {
  const fromService = workspaceService()?.mainReference?.sessionId
  if (typeof fromService === 'string' && fromService.length > 0) return fromService
  const key = rowKeyOf(selectedSessionRow())
  return key.startsWith('session:') ? key.slice('session:'.length) : ''
}

/**
 * 按 id 找会话行。data-row-key 与选中态无关、每行都有，比 aria-selected 可靠：
 * 面板打开时行还在列表里，只是没有选中标记。
 */
function sessionRowOf(sessionId) {
  if (sessionId) {
    const rows = document.querySelectorAll(`[role="treeitem"][${ROW_KEY_ATTR}]`)
    for (const node of rows) {
      const key = rowKeyOf(node)
      if (key === `session:${sessionId}`) return node
    }
  }
  return selectedSessionRow()
}

/** 当前会话所在的工作区分组（用于优先展开它，而不是随手展开别人的分组）。 */
function owningWorkspaceId(sessionId) {
  if (!sessionId) return ''
  const items = workspaceService()?.workspaces?.list?.getSnapshot?.()?.items
  if (!Array.isArray(items)) return ''
  const owner = items.find((item) => Array.isArray(item?.sessionIds) && item.sessionIds.includes(sessionId))
  return owner?.workspaceId ?? ''
}

/** 展开一个折叠的工作区分组：先试当前会话所在分组，再逐个试（工作区嵌套时父级要先展开）。 */
function expandCollapsedGroup(sessionId) {
  const collapsed = [...document.querySelectorAll('[role="treeitem"][aria-expanded="false"]')]
  if (collapsed.length === 0) return false
  const owner = owningWorkspaceId(sessionId)
  const preferred = owner
    ? collapsed.find((node) => rowKeyOf(node) === `workspace:${owner}`)
    : undefined
  const target = preferred ?? collapsed[0]
  target.click()
  return true
}

/** 展开「其余 N 个会话」：分组内行数被水位限制时的展开按钮。 */
function clickOverflow() {
  const overflow = [...document.querySelectorAll('button')].find((node) =>
    (node.textContent ?? '').trim().startsWith('展开其余')
  )
  if (!overflow) return false
  overflow.click()
  return true
}

/** 找到当前会话行：必要时展开折叠分组与「其余 N 个会话」。 */
async function revealCurrentSession() {
  const sessionId = currentSessionId()
  let row = sessionRowOf(sessionId)
  let rounds = 0
  while (!row && rounds < 8) {
    if (!expandCollapsedGroup(sessionId) && !clickOverflow()) break
    rounds += 1
    await sleep(120)
    row = sessionRowOf(sessionId)
  }
  return { row: row ?? null, sessionId }
}

/** 没定位到时让按钮抖一下并把原因写在 title 上，避免点了完全没反应。 */
function missFeedback(button) {
  if (!button?.isConnected) return
  button.classList.remove(LOCATE_MISS)
  void button.offsetWidth
  button.classList.add(LOCATE_MISS)
  button.title = '没找到当前会话：侧栏可能被筛选、收起或该会话不在列表里'
  setTimeout(() => button.classList.remove(LOCATE_MISS), 600)
  setTimeout(() => {
    if (button.isConnected) button.title = '定位到当前会话'
  }, 2600)
}

async function locateCurrentSession(button) {
  const sessionId = currentSessionId()
  // 面板（含「会话管理」）占着主视图时，DSH 不会给任何会话行标选中态；
  // 先把主视图切回这条会话，再滚行高亮——否则人还停在面板上，看着就像没跳。
  if (sessionId && activePanelId() !== null) {
    try {
      workspaceService()?.openSession?.(sessionId)
    } catch {
      /* 打不开就退化成只滚列表 */
    }
    await sleep(180)
  }
  const { row } = await revealCurrentSession()
  if (!row) {
    missFeedback(button)
    return false
  }
  try {
    row.scrollIntoView({ block: 'center', behavior: 'smooth' })
  } catch {
    try {
      row.scrollIntoView()
    } catch {
      /* 没有滚动能力就只高亮 */
    }
  }
  row.classList.remove(LOCATE_FLASH)
  void row.offsetWidth
  row.classList.add(LOCATE_FLASH)
  setTimeout(() => row.classList.remove(LOCATE_FLASH), 1500)
  return true
}

/**
 * 「工作区」标题行的落点：优先 DSH 自己的操作区（headerActions），
 * 类名或结构变了就退回「行内最后一个按钮的同级容器」，最后按标题文字兜底。
 * 三步都不依赖单一类名，DSH 改版时最多退一格，不至于整个按钮消失。
 */
function locateHeaderSlot() {
  const labelOf = (node) => node.getAttribute('aria-label') ?? node.getAttribute('title') ?? ''
  const buttons = [...document.querySelectorAll('button')].filter((node) => node.id !== LOCATE_ID)
  const labeled = buttons.filter((node) => labelOf(node))
  const search =
    labeled.find((node) => labelOf(node) === '搜索会话') ??
    labeled.find((node) => labelOf(node).includes('搜索会话')) ??
    labeled.find((node) => /搜索|search/i.test(labelOf(node)))
  // 跟「添加/新建工作区」共用父容器是最稳的落点：它一定和搜索按钮在同一行，
  // 且那一层就是图标按钮的容器，不会落进搜索输入框的包装层里被裁掉。
  const addButton =
    buttons.find((node) => /(添加|新建)工作区/.test(labelOf(node))) ??
    buttons.find((node) => /工作区|workspace/i.test(node.textContent ?? ''))
  const usableParent = (node) => (node?.parentElement && node.parentElement !== document.body ? node.parentElement : null)
  const direct = usableParent(addButton) ?? usableParent(search)
  if (direct) {
    const reference = direct.contains(addButton ?? search) ? (addButton ?? search ?? null) : null
    return { header: direct, anchor: direct, reference }
  }
  const header = headerRowOf(search) ?? workspaceTitleRow()
  if (!header) return null
  const rowButtons = [...header.querySelectorAll('button')].filter((node) => node.id !== LOCATE_ID)
  const last = rowButtons[rowButtons.length - 1] ?? null
  const anchor = header.querySelector('[class*="headerActions"]') ?? last?.parentElement ?? search?.parentElement ?? header
  const reference = addButton ?? search ?? last ?? null
  return { header, anchor, reference }
}

/** 搜索按钮所在的标题行：往上找第一个至少还有另一个按钮的祖先，避免抓到整个侧栏。 */
function headerRowOf(search) {
  if (!search) return null
  const section = search.closest('[class*="sectionHeader"]')
  if (section) return section
  let node = search.parentElement
  for (let depth = 0; node && depth < 4; depth += 1) {
    if (node.querySelectorAll('button').length >= 2) return node
    node = node.parentElement
  }
  return search.parentElement?.parentElement ?? null
}

/** 兜底：按标题文字找到「工作区」那一行。 */
function workspaceTitleRow() {
  if (typeof document.querySelectorAll !== 'function') return null
  const title = [...document.querySelectorAll('div, span, h1, h2, h3, p')].find(
    (node) => node.children.length === 0 && /^(工作区|workspaces?)$/i.test((node.textContent ?? '').trim())
  )
  return title?.parentElement ?? null
}

/** 把按钮放进「工作区」标题行；标题行重渲染后自动补回，掉到别处也会搬回来。 */
function ensureLocateButton() {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return false
  if (!document.body) return false
  const slot = locateHeaderSlot()
  if (!slot) return false
  const { anchor, reference } = slot
  // DSH 的 headerActions 是定宽（约 60px，正好两个图标）+ overflow:hidden。
  // 追加到队尾必然被裁，所以：撑开容器 + 插到首位，保证按钮落在可见位置。
  widenActionBar(anchor)
  const existing = document.getElementById(LOCATE_ID)
  if (existing) {
    if (existing.parentElement !== anchor) anchor.insertBefore(existing, anchor.firstChild)
    else if (anchor.firstElementChild !== existing) anchor.insertBefore(existing, anchor.firstChild)
    return true
  }
  const button = document.createElement('button')
  button.id = LOCATE_ID
  button.type = 'button'
  button.className = reference?.className ?? ''
  button.setAttribute('aria-label', '定位到当前会话')
  button.title = '定位到当前会话'
  button.innerHTML = LOCATE_ICON
  button.addEventListener('click', () => {
    void locateCurrentSession(button)
  })
  anchor.insertBefore(button, anchor.firstChild)
  return true
}

const widenActionBar = (node) => {
  try {
    const style = getComputedStyle(node)
    if (style.overflow === 'hidden' || style.overflowX === 'hidden') node.style.overflow = 'visible'
    const width = node.getBoundingClientRect().width
    if (width > 0 && width < 120) {
      node.style.width = 'auto'
      node.style.minWidth = 'fit-content'
      node.style.flexShrink = '0'
    }
  } catch {
    /* 撑不开就保持原样，至少首位仍然可见 */
  }
}


const fmtBytes = (value) => {
  if (!Number.isFinite(value)) return '—'
  if (value < 1024) return `${value} B`
  const units = ['KB', 'MB', 'GB']
  let size = value / 1024
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit += 1
  }
  return `${size >= 10 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`
}

const fmtDate = (value) => {
  if (!Number.isFinite(value)) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const fmtDayTime = (value) => {
  if (!Number.isFinite(value)) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const relTime = (value, now) => {
  if (!Number.isFinite(value)) return '—'
  const diff = now - value
  if (diff < 60 * 1000) return '刚刚'
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`
  if (diff < DAY) return `${Math.floor(diff / 3600000)} 小时前`
  if (diff < 30 * DAY) return `${Math.floor(diff / DAY)} 天前`
  return fmtDate(value)
}

const activity = (row) => row.lastPromptAt ?? row.createdAt ?? 0

async function request(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    ...options
  })
  const payload = await response.json().catch(() => null)
  if (!response.ok) throw new Error(payload?.error || `请求失败（${response.status}）`)
  return payload
}

function downloadText(fileName, text) {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

/** 归档 / 导出 / 回收站这类破坏性动作的确认。 */
function confirmAction(message) {
  return typeof window.confirm === 'function' ? window.confirm(message) : true
}

export function apply(ctx) {
  pluginCtx = ctx
  const closeMenu = () => {
    setTimeout(() => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    }, 0)
  }

  const exportSessions = async (ids, toast) => {
    if (!ids.length) return
    try {
      toast('正在导出 Markdown…')
      const result = await request('/export', { method: 'POST', body: JSON.stringify({ ids }) })
      for (const document_ of result.documents ?? []) downloadText(document_.fileName, document_.markdown)
      const failed = result.failed ?? []
      toast(
        failed.length
          ? `导出 ${result.documents.length} 条，${failed.length} 条失败：${failed[0].error}`
          : `已导出 ${result.documents.length} 条会话`
      )
    } catch (error) {
      toast(`导出失败：${error.message}`)
    }
  }

  /** 一次导出很多条：按 25 条一批请求，避免单次响应过大。 */
  const exportMany = async (rowsToExport, toast, confirmAction) => {
    const ids = rowsToExport.map((row) => row.id)
    if (ids.length === 0) return
    if (ids.length > 20 && !confirmAction(`将导出 ${ids.length} 份 Markdown，浏览器可能会询问是否允许多个下载。继续？`)) return
    const batchSize = 25
    let exported = 0
    let failed = 0
    for (let index = 0; index < ids.length; index += batchSize) {
      const slice = ids.slice(index, index + batchSize)
      toast(`正在导出 ${index + 1}–${Math.min(index + batchSize, ids.length)} / ${ids.length}…`)
      try {
        const result = await request('/export', { method: 'POST', body: JSON.stringify({ ids: slice }) })
        for (const document_ of result.documents ?? []) downloadText(document_.fileName, document_.markdown)
        exported += (result.documents ?? []).length
        failed += (result.failed ?? []).length
      } catch {
        failed += slice.length
      }
      await sleep(120)
    }
    toast(`导出完成：${exported} 条${failed ? `，${failed} 条失败` : ''}`)
  }

  function Panel() {
    const [overview, setOverview] = React.useState(null)
    const [loading, setLoading] = React.useState(true)
    const [error, setError] = React.useState('')
    const uiState = React.useMemo(() => loadUiState(), [])
    const [query, setQuery] = React.useState(uiState.query ?? '')
    const [contentIds, setContentIds] = React.useState(null)
    const [workspace, setWorkspace] = React.useState(uiState.workspace ?? 'all')
    const [status, setStatus] = React.useState(uiState.status ?? 'all')
    const [tag, setTag] = React.useState(uiState.tag ?? 'all')
    const [selection, setSelection] = React.useState(() => new Set(uiState.selectionIds ?? []))
    const [detailId, setDetailId] = React.useState(null)
    const [sort, setSort] = React.useState(() => {
      try {
        const stored = JSON.parse(window.localStorage.getItem('sm-sort') ?? 'null')
        const fieldOk = stored && (stored.field === null || typeof stored.field === 'string')
        if (fieldOk && (stored.dir === 'asc' || stored.dir === 'desc')) return stored
      } catch {
        /* 用默认排序 */
      }
      return { field: 'activity', dir: 'desc' }
    })

    React.useEffect(() => {
      try {
        window.localStorage.setItem('sm-sort', JSON.stringify(sort))
      } catch {
        /* 记不住就算了 */
      }
    }, [sort])
    const [tab, setTab] = React.useState(uiState.tab ?? 'sessions')
    const [trashItems, setTrashItems] = React.useState([])
    const [scheduleTasks, setScheduleTasks] = React.useState([])
    const [scheduleLoading, setScheduleLoading] = React.useState(false)
    const [trashSelection, setTrashSelection] = React.useState(() => new Set())
    const [scheduleSelection, setScheduleSelection] = React.useState(() => new Set())
    const [scheduleStatus, setScheduleStatus] = React.useState(uiState.scheduleStatus ?? 'active')
    const [outcomes, setOutcomes] = React.useState({})
    const [outcomesLoading, setOutcomesLoading] = React.useState(true)
    const [sync, setSync] = React.useState(null)
    const [syncBusy, setSyncBusy] = React.useState(false)
    const [remote, setRemote] = React.useState(null)
    const [remoteLoading, setRemoteLoading] = React.useState(false)
    const [remoteSelection, setRemoteSelection] = React.useState(() => new Set())
    const [toast, setToast] = React.useState('')
    const [busy, setBusy] = React.useState(false)
    const [draftTags, setDraftTags] = React.useState('')
    const [draftNote, setDraftNote] = React.useState('')
    const toastTimer = React.useRef(null)
    const now = Date.now()
    const [live, setLive] = React.useState(() => liveStatusOf(pluginCtx))

    const showToast = React.useCallback((message) => {
      setToast(message)
      if (toastTimer.current) clearTimeout(toastTimer.current)
      toastTimer.current = setTimeout(() => setToast(''), 4200)
    }, [])

    const load = React.useCallback(
      async (quiet) => {
        if (!quiet) setLoading(true)
        try {
          const data = await request('/overview')
          setOverview(data)
          if (Array.isArray(data.sessions)) {
            const alive = new Set(data.sessions.map((row) => row.id))
            setSelection((previous) => {
              const next = new Set([...previous].filter((id) => alive.has(id)))
              return next.size === previous.size ? previous : next
            })
          }
          setError('')
        } catch (loadError) {
          setError(loadError.message)
        } finally {
          setLoading(false)
        }
      },
      []
    )

    React.useEffect(() => {
      saveUiState({ tab, status, workspace, tag, query, scheduleStatus, selectionIds: [...selection] })
    }, [tab, status, workspace, tag, query, scheduleStatus, selection])


    React.useEffect(() => {
      void load(false)
    }, [load])

    /** 跟着侧栏的会话状态走：running 与未读一有变化就重算，不额外轮询。 */
    React.useEffect(() => {
      const update = () => {
        setLive((previous) => {
          const next = liveStatusOf(pluginCtx)
          return sameLiveStatus(previous, next) ? previous : next
        })
      }
      const disposers = []
      try {
        const list = pluginCtx?.get?.('sessions')?.list
        if (typeof list?.subscribe === 'function') disposers.push(list.subscribe(update))
      } catch {
        /* 订阅不到就靠下面的事件兜底 */
      }
      try {
        const statuses = pluginCtx?.get?.('uiSession')?.sessionStatus
        if (typeof statuses?.subscribe === 'function') disposers.push(statuses.subscribe(update))
      } catch {
        /* 同上 */
      }
      update()
      const onFocus = () => update()
      const onStorage = (event) => {
        if (!event.key || event.key.startsWith('dsh.workspace.view.')) update()
      }
      window.addEventListener('focus', onFocus)
      window.addEventListener('storage', onStorage)
      document.addEventListener('visibilitychange', onFocus)
      return () => {
        window.removeEventListener('focus', onFocus)
        window.removeEventListener('storage', onStorage)
        document.removeEventListener('visibilitychange', onFocus)
        for (const dispose of disposers) {
          try {
            dispose()
          } catch {
            /* 卸载失败不影响面板 */
          }
        }
      }
    }, [])

    React.useEffect(() => {
      let cancelled = false
      request('/outcomes')
        .then((result) => {
          if (!cancelled) setOutcomes(result.items ?? {})
        })
        .catch(() => {
          if (!cancelled) setOutcomes({})
        })
        .finally(() => {
          if (!cancelled) setOutcomesLoading(false)
        })
      return () => {
        cancelled = true
      }
    }, [])

    React.useEffect(() => {
      const timer = setTimeout(() => {
        const term = query.trim()
        if (term.length < 2) {
          setContentIds(null)
          return
        }
        request('/search', { method: 'POST', body: JSON.stringify({ query: term }) })
          .then((result) => setContentIds(result.contentSearch ? result.ids ?? [] : null))
          .catch(() => setContentIds(null))
      }, 320)
      return () => clearTimeout(timer)
    }, [query])

    const deleteSchedules = async (ids) => {
      if (!ids.length) return
      const active = scheduleTasks.filter((task) => ids.includes(task.id) && task.status === 'active').length
      const warning = active > 0 ? `\n其中 ${active} 条正在进行中，删除后不会再触发。` : ''
      if (!confirmAction(`删除 ${ids.length} 条定时任务？${warning}\n任务记录会被删除，会话本身不受影响。`)) return
      setBusy(true)
      try {
        const result = await request('/schedules/delete', { method: 'POST', body: JSON.stringify({ ids }) })
        const failed = result.failed ?? []
        showToast(
          failed.length
            ? `已删除 ${result.deleted.length} 条，${failed.length} 条失败：${failed[0].error}`
            : `已删除 ${result.deleted.length} 条定时任务`
        )
        setScheduleSelection(new Set())
        await Promise.all([loadSchedules(), load(true)])
      } catch (deleteError) {
        showToast(`删除失败：${deleteError.message}`)
      } finally {
        setBusy(false)
      }
    }

    const loadTrash = React.useCallback(async () => {
      try {
        const result = await request('/trash')
        setTrashItems(result.items ?? [])
        setTrashSelection(new Set())
      } catch (trashError) {
        showToast(`读取回收站失败：${trashError.message}`)
      }
    }, [showToast])

    React.useEffect(() => {
      if (tab === 'trash') void loadTrash()
    }, [tab, loadTrash])

    const loadSchedules = React.useCallback(async () => {
      setScheduleLoading(true)
      try {
        const result = await request('/schedules')
        setScheduleTasks(result.tasks ?? [])
        setScheduleSelection(new Set())
      } catch (scheduleError) {
        showToast(`读取定时任务失败：${scheduleError.message}`)
      } finally {
        setScheduleLoading(false)
      }
    }, [showToast])

    React.useEffect(() => {
      if (tab === 'schedules') void loadSchedules()
    }, [tab, loadSchedules])

    const lastSyncOk = React.useRef(null)

    const loadSync = React.useCallback(async () => {
      try {
        const next = await request('/sync')
        setSync(next)
        if (next && lastSyncOk.current === true && next.ok === false) {
          const reason = next.errors?.[0] ?? `${next.failed ?? 0} 个文件失败`
          showToast(`会话同步失败：${reason}`)
        }
        if (next) lastSyncOk.current = next.ok === true
      } catch (syncError) {
        showToast(`读取同步状态失败：${syncError.message}`)
      }
    }, [showToast])

    React.useEffect(() => {
      // 打开面板时先看一次上次同步结果，失败就直接提示，不用等用户切到同步页签
      request('/sync')
        .then((value) => {
          lastSyncOk.current = value?.ok === true
          if (value && value.ok === false) {
            const reason = value.errors?.[0] ?? `${value.failed ?? 0} 个文件失败`
            showToast(`上次会话同步失败：${reason}`)
          }
        })
        .catch(() => undefined)
    }, [showToast])

    const loadRemote = React.useCallback(async () => {
      setRemoteLoading(true)
      try {
        const value = await request('/sync/remote')
        setRemote(value)
        setRemoteSelection(new Set())
      } catch (remoteError) {
        showToast(`读取远端清单失败：${remoteError.message}`)
      } finally {
        setRemoteLoading(false)
      }
    }, [showToast])

    const restoreRemote = async (rels, options = {}) => {
      if (!rels.length) return
      setBusy(true)
      try {
        const result = await request('/sync/pull', { method: 'POST', body: JSON.stringify({ ...options, rels }) })
        const backup = result.backedUp ? `，本机副本备份 ${result.backedUp} 份（插件数据目录 conflicts/）` : ''
        showToast(
          result.failed
            ? `恢复 ${result.pulled} 条，${result.failed} 条失败：${result.errors?.[0] ?? ''}`
            : `已从远端恢复 ${result.pulled} 条会话${backup}`
        )
        await loadRemote()
        await load(true)
      } catch (restoreError) {
        showToast(`恢复失败：${restoreError.message}`)
      } finally {
        setBusy(false)
      }
    }

    /** 整组拉回：远端相对路径第一段就是工作区目录，面板每个工作区给一个按钮。 */
    const restoreWorkspace = async (workspace) => {
      setBusy(true)
      try {
        const result = await request('/sync/pull', { method: 'POST', body: JSON.stringify({ workspace }) })
        showToast(
          result.failed
            ? `工作区恢复 ${result.pulled} 条，${result.failed} 条失败：${result.errors?.[0] ?? ''}`
            : `工作区「${workspace}」已恢复 ${result.pulled} 条会话`
        )
        await loadRemote()
        await load(true)
      } catch (workspaceError) {
        showToast(`恢复失败：${workspaceError.message}`)
      } finally {
        setBusy(false)
      }
    }

    const renderRemoteRow = (item) =>
      React.createElement(
        'div',
        { key: item.rel, className: 'sm-trashRow', style: { gridTemplateColumns: '30px minmax(0,1fr) 96px' } },
        React.createElement('input', {
          type: 'checkbox',
          checked: remoteSelection.has(item.rel),
          onChange: () =>
            setRemoteSelection((previous) => {
              const next = new Set(previous)
              if (next.has(item.rel)) next.delete(item.rel)
              else next.add(item.rel)
              return next
            }),
          'aria-label': `选择 ${item.rel}`
        }),
        React.createElement(
          'div',
          { className: 'sm-rowTitle', title: item.rel },
          item.rel.split('/').slice(1).join('/') || item.rel
        ),
        React.createElement('div', { className: 'sm-dim sm-num' }, fmtBytes(item.size))
      )

    /** 远端会话：按工作区分组列本机缺的；两端都改过的单独提示，不让它静默覆盖。 */
    const renderRemoteBody = () => {
      if (remote?.ok === false) {
        return React.createElement('div', { className: 'sm-banner' }, remote.error ?? '远端还没有可用清单')
      }
      const items = remote?.items ?? []
      const missing = items.filter((item) => item.local === 'missing')
      const conflicts = items.filter((item) => item.local === 'differs')
      if (missing.length === 0 && conflicts.length === 0) {
        return React.createElement('div', { className: 'sm-dim' }, '远端没有本机缺失的会话。')
      }
      const groups = new Map()
      for (const item of missing) {
        const list = groups.get(item.workspace) ?? []
        list.push(item)
        groups.set(item.workspace, list)
      }
      const rowsStyle = {
        maxHeight: '180px',
        border: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.18))',
        borderRadius: '10px',
        marginTop: '6px'
      }
      return React.createElement(
        'div',
        { style: { display: 'grid', gap: '10px', marginTop: '8px' } },
        conflicts.length > 0
          ? React.createElement(
              'div',
              { className: 'sm-banner', style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
              React.createElement(
                'span',
                { style: { flex: '1 1 260px' } },
                `${conflicts.length} 个会话两端都改过：拉回以远端为准，本机那份先备份到插件数据目录 conflicts/。`
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  className: 'sm-btn',
                  disabled: busy,
                  onClick: () => void restoreRemote(conflicts.map((item) => item.rel), { overwrite: true })
                },
                `拉回并备份本机（${conflicts.length}）`
              )
            )
          : null,
        ...[...groups.entries()].map(([name, list]) =>
          React.createElement(
            'div',
            { key: name },
            React.createElement(
              'div',
              { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
              React.createElement('div', { className: 'sm-rowTitle', title: name, style: { flex: '1 1 200px' } }, name),
              React.createElement('div', { className: 'sm-dim' }, `缺 ${list.length} 条`),
              React.createElement(
                'button',
                { type: 'button', className: 'sm-btn', disabled: busy, onClick: () => void restoreWorkspace(name) },
                '拉取该工作区'
              )
            ),
            React.createElement('div', { className: 'sm-rows', style: rowsStyle }, list.map(renderRemoteRow))
          )
        )
      )
    }

    React.useEffect(() => {
      if (tab !== 'sync') return undefined
      void loadSync()
      void loadRemote()
      const timer = setInterval(() => {
        void loadSync()
      }, 3000)
      return () => clearInterval(timer)
    }, [tab, loadSync])

    const runSync = async () => {
      setSyncBusy(true)
      try {
        await request('/sync/run', { method: 'POST', body: '{}' })
        showToast('已开始同步')
        await loadSync()
      } catch (syncError) {
        showToast(`同步失败：${syncError.message}`)
      } finally {
        setSyncBusy(false)
      }
    }

    const sessions = overview?.sessions ?? []
    const workspaces = overview?.workspaces ?? []
    const tags = overview?.tags ?? []
    const scheduleRows = scheduleTasks.filter((task) => scheduleStatus === 'all' || task.status === scheduleStatus)
    const outcomeOf = (row) => outcomes[row.id] ?? null
    const detail = sessions.find((row) => row.id === detailId) ?? null

    React.useEffect(() => {
      if (!detail) return
      setDraftTags((detail.tags ?? []).join(', '))
      setDraftNote(detail.note ?? '')
    }, [detail?.id, detail?.tags?.join(','), detail?.note])

    const term = query.trim().toLowerCase()
    const rows = React.useMemo(() => {
      const content = contentIds ? new Set(contentIds) : null
      // 未读以 localStorage 为准现读一次：侧栏在面板旁边手动标未读时不会走本面板的订阅。
      const unreadIds = new Set([...live.unread, ...readUnreadSessionIds()])
      const filtered = sessions.filter((row) => {
        if (workspace !== 'all' && (row.workspaceId ?? 'none') !== workspace) return false
        if (tag !== 'all' && !(row.tags ?? []).includes(tag)) return false
        if (status === 'archived' && !row.archived) return false
        if (status !== 'archived' && row.archived) return false
        if (status === 'blank' && !row.blank) return false
        if (status === 'large' && !(row.bytes >= 5 * 1024 * 1024)) return false
        if (status === 'stale' && !(now - activity(row) > 90 * DAY)) return false
        if (status === 'pinned' && !row.pinned) return false
        if (status === 'scheduled' && !(row.schedules?.count > 0)) return false
        if (status === 'unread' && !unreadIds.has(row.id)) return false
        if (status === 'running' && !live.running.has(row.id)) return false
        if (status === 'abnormal' && (row.live || !lastIsAbnormal(outcomes[row.id]))) return false
        if (!term) return true
        const haystack = `${row.title} ${row.cwd} ${row.note} ${(row.tags ?? []).join(' ')}`.toLowerCase()
        if (haystack.includes(term)) return true
        return content ? content.has(row.id) : false
      })
      return filtered
        .map((row) => ({ ...row, outcomeAbnormalAt: lastAbnormalAt(outcomes[row.id]) }))
        .toSorted((left, right) => compareRows(left, right, sort))
    }, [sessions, workspace, tag, status, term, contentIds, now, sort, outcomes, live])

    const rowsRef = React.useRef(null)
    const scrollRestored = React.useRef(false)
    React.useEffect(() => {
      if (scrollRestored.current) return
      const element = rowsRef.current
      if (!element || rows.length === 0) return
      const saved = loadScroll()
      if (saved > 0) element.scrollTop = saved
      scrollRestored.current = true
    }, [rows.length])

    /** 表头点击三档循环：倒序 → 正序 → 还原（回到默认顺序）。 */
    const toggleSort = (field) => {
      setSort((previous) => {
        if (previous.field !== field) return { field, dir: 'desc' }
        if (previous.dir === 'desc') return { field, dir: 'asc' }
        return { field: null, dir: 'desc' }
      })
    }

    const selectedRows = rows.filter((row) => selection.has(row.id))
    const selectedIds = selectedRows.map((row) => row.id)
    const allSelected = rows.length > 0 && selectedIds.length === rows.length

    const toggleSelect = (id) => {
      setSelection((previous) => {
        const next = new Set(previous)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
    }

    const toggleAll = () => {
      setSelection((previous) => {
        if (selectedIds.length === rows.length) {
          const next = new Set(previous)
          for (const row of rows) next.delete(row.id)
          return next
        }
        const next = new Set(previous)
        for (const row of rows) next.add(row.id)
        return next
      })
    }

    const archive = async (ids, archived) => {
      if (!ids.length) return
      setBusy(true)
      try {
        const result = await request('/archive', {
          method: 'POST',
          body: JSON.stringify({ ids, archived })
        })
        const failed = result.failed ?? []
        showToast(
          failed.length
            ? `${archived ? '归档' : '取消归档'} ${result.changed.length} 条，${failed.length} 条失败：${failed[0].error}`
            : `${archived ? '已归档' : '已取消归档'} ${result.changed.length} 条会话`
        )
        setSelection(new Set())
        await load(true)
      } catch (archiveError) {
        showToast(`操作失败：${archiveError.message}`)
      } finally {
        setBusy(false)
      }
    }

    const saveMeta = async () => {
      if (!detail) return
      setBusy(true)
      try {
        const tags = draftTags
          .split(/[,，]/)
          .map((item) => item.trim())
          .filter(Boolean)
        await request('/meta', {
          method: 'POST',
          body: JSON.stringify({ id: detail.id, tags, note: draftNote })
        })
        showToast('已保存标签与备注')
        await load(true)
      } catch (metaError) {
        showToast(`保存失败：${metaError.message}`)
      } finally {
        setBusy(false)
      }
    }

    const moveToTrash = async (ids) => {
      if (!ids.length) return
      if (!confirmAction(`把 ${ids.length} 条会话移入回收站？\n会话目录会整体搬到插件数据目录，可随时恢复。`)) return
      setBusy(true)
      try {
        const result = await request('/trash', { method: 'POST', body: JSON.stringify({ ids }) })
        const failed = result.failed ?? []
        showToast(
          failed.length
            ? `移入回收站 ${result.moved.length} 条，${failed.length} 条失败：${failed[0].error}`
            : `已把 ${result.moved.length} 条会话移入回收站`
        )
        setSelection(new Set())
        setDetailId(null)
        await load(true)
        if (tab === 'trash') await loadTrash()
      } catch (trashError) {
        showToast(`操作失败：${trashError.message}`)
      } finally {
        setBusy(false)
      }
    }

    const restoreFromTrash = async (ids) => {
      setBusy(true)
      try {
        const result = await request('/trash/restore', { method: 'POST', body: JSON.stringify({ ids }) })
        const failed = result.failed ?? []
        showToast(
          failed.length
            ? `恢复 ${result.restored.length} 条，${failed.length} 条失败：${failed[0].error}`
            : `已恢复 ${result.restored.length} 条会话`
        )
        await loadTrash()
        await load(true)
      } catch (restoreError) {
        showToast(`恢复失败：${restoreError.message}`)
      } finally {
        setBusy(false)
      }
    }

    const restoreMany = async (ids) => {
      if (!ids.length) return
      setBusy(true)
      try {
        const result = await request('/trash/restore', { method: 'POST', body: JSON.stringify({ ids }) })
        const failed = result.failed ?? []
        showToast(
          failed.length
            ? `恢复 ${result.restored.length} 条，${failed.length} 条失败：${failed[0].error}`
            : `已恢复 ${result.restored.length} 条会话`
        )
        await loadTrash()
        await load(true)
      } catch (restoreError) {
        showToast(`恢复失败：${restoreError.message}`)
      } finally {
        setBusy(false)
      }
    }

    const purgeMany = async (ids) => {
      if (!ids.length) return
      if (!confirmAction(`彻底删除 ${ids.length} 条会话？\n会话目录会被删除，无法恢复。`)) return
      setBusy(true)
      try {
        const result = await request('/trash/purge', { method: 'POST', body: JSON.stringify({ ids }) })
        const failed = result.failed ?? []
        showToast(
          failed.length
            ? `彻底删除 ${result.purged.length} 条，${failed.length} 条失败：${failed[0].error}`
            : `已彻底删除 ${result.purged.length} 条会话`
        )
        setTrashSelection(new Set())
        await loadTrash()
      } catch (purgeError) {
        showToast(`删除失败：${purgeError.message}`)
      } finally {
        setBusy(false)
      }
    }

    const purgeFromTrash = async (id) => {
      if (!confirmAction('彻底删除这一条？目录会被删除，无法恢复。')) return
      setBusy(true)
      try {
        await request('/trash/purge', { method: 'POST', body: JSON.stringify({ ids: [id] }) })
        showToast('已彻底删除')
        await loadTrash()
      } catch (purgeError) {
        showToast(`删除失败：${purgeError.message}`)
      } finally {
        setBusy(false)
      }
    }

    const openSession = (id) => {
      let workspaceService
      try {
        workspaceService = ctx.get?.('uiWorkspace')
      } catch {
        workspaceService = undefined
      }
      if (workspaceService && typeof workspaceService.openSession === 'function') workspaceService.openSession(id)
      else showToast('当前环境无法直接打开会话。')
    }

    const sortArrow = (field) => (sort.field !== field ? '↕' : sort.dir === 'asc' ? '↑' : '↓')
    const headCell = (field, label, className) =>
      React.createElement(
        'button',
        {
          type: 'button',
          className: `sm-sort ${className ?? ''}`.trim(),
          onClick: () => toggleSort(field),
          'aria-sort': sort.field === field ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none',
          title: `按${label}排序：倒序 / 正序 / 还原`
        },
        React.createElement('span', { className: 'sm-sortLabel' }, label),
        React.createElement('span', { className: 'sm-sortArrow', 'data-on': String(sort.field === field) }, sortArrow(field))
      )

    const stats = [
      { label: '会话', value: overview?.totals?.sessions ?? '—' },
      { label: '占用空间', value: overview ? fmtBytes(overview.totals?.bytes) : '—' },
      { label: '空会话', value: overview?.totals?.blank ?? '—' },
      { label: '已归档', value: overview?.totals?.archived ?? '—' },
      { label: '工作区', value: overview?.totals?.workspaces ?? '—' }
    ]

    return React.createElement(
      'div',
      { className: 'sm-root' },
      React.createElement(
        'header',
        { className: 'sm-header' },
        React.createElement(
          'div',
          null,
          React.createElement('h1', { className: 'sm-title' }, '会话管理'),
          React.createElement(
            'p',
            { className: 'sm-subtitle' },
            `跨 ${overview?.totals?.workspaces ?? 0} 个工作区的历史会话：检索、标签、批量归档与导出。`
          )
        ),
        React.createElement(
          'div',
          { className: 'sm-headerActions' },
          React.createElement(
            'button',
            {
              className: 'sm-btn',
              type: 'button',
              disabled: loading || busy,
              onClick: () => void load(false)
            },
            loading ? '加载中…' : '刷新'
          ),
          [
            ['sessions', '会话'],
            ['schedules', `定时任务${overview?.totals?.scheduleTasks ? `（${overview.totals.scheduleTasks}）` : ''}`],
            ['trash', `回收站${trashItems.length ? `（${trashItems.length}）` : ''}`],
            ['sync', '同步']
          ].map(([key, label]) =>
            React.createElement(
              'button',
              {
                key,
                type: 'button',
                className: 'sm-btn',
                'data-on': String(tab === key),
                onClick: () => setTab(key)
              },
              label
            )
          )
        )
      ),
      error
        ? React.createElement('div', { className: 'sm-banner' }, `读取失败：${error}`)
        : null,
      overview && overview.availability?.contentSearch === false
        ? React.createElement(
            'div',
            { className: 'sm-banner' },
            '当前 Harness 没有挂载全文搜索后端，内容检索只能按标题、路径、标签和备注匹配。'
          )
        : null,
      React.createElement(
        'section',
        { className: 'sm-stats' },
        stats.map((item) =>
          React.createElement(
            'div',
            { className: 'sm-stat', key: item.label },
            React.createElement('div', { className: 'sm-statLabel' }, item.label),
            React.createElement('div', { className: 'sm-statValue' }, item.value)
          )
        )
      ),
      tab === 'sessions'
        ? React.createElement(
            React.Fragment,
            null,
            React.createElement(
              'div',
              { className: 'sm-toolbar' },
              React.createElement('input', {
                className: 'sm-input',
                type: 'search',
                placeholder: '搜索标题、路径、标签、备注，或会话内容',
                value: query,
                onChange: (event) => setQuery(event.target.value)
              }),
              React.createElement(
                'select',
                {
                  className: 'sm-select',
                  value: workspace,
                  onChange: (event) => setWorkspace(event.target.value)
                },
                React.createElement('option', { value: 'all' }, '全部工作区'),
                workspaces.map((item) =>
                  React.createElement('option', { key: item.id ?? 'none', value: item.id ?? 'none' }, item.title || '未归属工作区')
                )
              ),
              React.createElement(
                'select',
                {
                  className: 'sm-select',
                  value: tag,
                  disabled: tags.length === 0,
                  title:
                    tags.length === 0
                      ? '还没有标签。在会话详情里给会话打标签后，这里会出现可筛选的标签。'
                      : '按标签筛选',
                  onChange: (event) => setTag(event.target.value)
                },
                React.createElement('option', { value: 'all' }, tags.length === 0 ? '暂无标签' : '全部标签'),
                tags.map((item) => React.createElement('option', { key: item, value: item }, item))
              )
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                className: 'sm-btn sm-ghost sm-exportFiltered',
                disabled: busy || rows.length === 0,
                title: '把当前筛选结果全部导出为 Markdown（按 25 条一批）',
                onClick: () => void exportMany(rows, showToast, confirmAction)
              },
              `导出筛选结果（${rows.length}）`
            ),
            React.createElement(
              'div',
              { className: 'sm-chips' },
              [
                ['all', '全部'],
                ['unread', '未读'],
                ['running', '进行中'],
                ['blank', '空会话'],
                ['large', '大会话'],
                ['stale', '90 天未用'],
                ['pinned', '已置顶'],
                ['scheduled', '有定时任务'],
                ['abnormal', '上次异常'],
                ['archived', '已归档']
              ].map(([key, label]) =>
                React.createElement(
                  'button',
                  {
                    key,
                    type: 'button',
                    className: 'sm-chip',
                    'data-on': String(status === key),
                    onClick: () => {
                      setStatus(key)
                      // 未读可能刚在侧栏改过：点一下重新读一份，已经选中同一条时也能刷新列表。
                      if (key === 'unread' || key === 'running') setLive(liveStatusOf(pluginCtx))
                    }
                  },
                  label
                )
              )
            )
          )
        : null,
      tab === 'sessions'
        ? React.createElement(
            'div',
            { className: 'sm-body' },
            React.createElement(
              'div',
              { className: 'sm-listWrap' },
              React.createElement(
                'div',
                { className: 'sm-rowHead' },
                React.createElement('input', {
                  type: 'checkbox',
                  checked: allSelected,
                  onChange: toggleAll,
                  'aria-label': '全选当前筛选结果'
                }),
                headCell('title', `标题（${rows.length}）`),
                headCell('workspace', '工作区', 'sm-workspace'),
                headCell('turns', '轮次', 'sm-turns'),
                headCell('bytes', '大小', 'sm-size'),
                headCell('activity', '最近活动'),
                headCell('outcome', '上次结果', 'sm-outcome'),
                headCell('schedule', '定时任务', 'sm-schedule'),
                React.createElement('div', { className: 'sm-actions' }, '操作')
              ),
              loading && !overview
                ? React.createElement('div', { className: 'sm-loading' }, '正在读取会话索引…')
                : React.createElement(
                    'div',
                    {
                      className: 'sm-rows',
                      ref: rowsRef,
                      onScroll: (event) => saveScroll(event.currentTarget.scrollTop)
                    },
                    rows.length === 0
                      ? React.createElement('div', { className: 'sm-empty' }, '没有匹配的会话')
                      : rows.map((row) =>
                          React.createElement(
                            'div',
                            {
                              key: row.id,
                              className: 'sm-row',
                              'data-active': String(row.id === detailId),
                              'data-archived': String(row.archived),
                              onClick: () => setDetailId(row.id)
                            },
                            React.createElement('input', {
                              type: 'checkbox',
                              checked: selection.has(row.id),
                              onClick: (event) => event.stopPropagation(),
                              onChange: () => toggleSelect(row.id),
                              'aria-label': `选择 ${row.title || row.id}`
                            }),
                            React.createElement(
                              'div',
                              { className: 'sm-rowTitle', title: row.title || row.id },
                              (row.tags ?? []).map((item) =>
                                React.createElement('span', { className: 'sm-tag', key: item }, item)
                              ),
                              row.title || '未命名会话'
                            ),
                            React.createElement('div', { className: 'sm-dim sm-workspace' }, row.workspaceTitle || '未归属'),
                            React.createElement(
                              'div',
                              { className: 'sm-dim sm-num sm-turns' },
                              row.turns === null ? '—' : String(row.turns)
                            ),
                            React.createElement('div', { className: 'sm-dim sm-num sm-size' }, fmtBytes(row.bytes)),
                            React.createElement('div', { className: 'sm-dim' }, relTime(activity(row), now)),
                            React.createElement(
                              'div',
                              {
                                className: 'sm-dim sm-outcome',
                                title: (() => {
                                  const ending = lastEnding(outcomeOf(row))
                                  if (!ending) return '没有回合记录'
                                  return `上次结束：${OUTCOME_LABELS[ending.kind] ?? '异常'} · ${fmtDayTime(ending.at)}（第 ${ending.turn} 轮）`
                                })()
                              },
                              (() => {
                                if (outcomesLoading && !outcomeOf(row)) return React.createElement('span', { className: 'sm-dim' }, '…')
                                if (row.live) return React.createElement('span', { className: 'sm-dim' }, '进行中')
                                const ending = lastEnding(outcomeOf(row))
                                if (!ending || ending.kind === 'completed') return '—'
                                return React.createElement(
                                  'span',
                                  {
                                    className: 'sm-badge',
                                    'data-tone':
                                      ending.kind === 'error' ? 'error' : ending.kind === 'interrupted' ? 'warn' : 'idle'
                                  },
                                  OUTCOME_LABELS[ending.kind] ?? '异常'
                                )
                              })()
                            ),
                            React.createElement(
                              'div',
                              {
                                className: 'sm-dim sm-num sm-schedule',
                                title: (row.schedules?.items ?? [])
                                  .map((task) => `${task.title}（${task.rule}）`)
                                  .join('\n')
                              },
                              row.schedules?.count ? `${row.schedules.count}` : '—'
                            ),
                            React.createElement(
                              'div',
                              { className: 'sm-actions' },
                              React.createElement(
                                'button',
                                {
                                  type: 'button',
                                  className: 'sm-mini',
                                  onClick: (event) => {
                                    event.stopPropagation()
                                    openSession(row.id)
                                  }
                                },
                                '打开'
                              ),
                              React.createElement(
                                'button',
                                {
                                  type: 'button',
                                  className: 'sm-mini',
                                  disabled: busy,
                                  onClick: (event) => {
                                    event.stopPropagation()
                                    void exportSessions([row.id], showToast)
                                  }
                                },
                                '导出'
                              ),
                              React.createElement(
                                'button',
                                {
                                  type: 'button',
                                  className: 'sm-mini',
                                  disabled: busy,
                                  onClick: (event) => {
                                    event.stopPropagation()
                                    void archive([row.id], !row.archived)
                                  }
                                },
                                row.archived ? '取消归档' : '归档'
                              )
                            )
                          )
                        )
                  )
            ),
            detail
              ? React.createElement(
                  'aside',
                  { className: 'sm-detail' },
                  React.createElement(
                    'div',
                    { className: 'sm-detailHead' },
                    React.createElement('div', { className: 'sm-detailTitle' }, detail.title || '未命名会话'),
                    React.createElement(
                      'button',
                      { type: 'button', className: 'sm-mini', onClick: () => setDetailId(null), 'aria-label': '关闭详情' },
                      '✕'
                    )
                  ),
                  React.createElement(
                    'dl',
                    { className: 'sm-kv' },
                    React.createElement('dt', null, '工作区'),
                    React.createElement('dd', null, detail.workspaceTitle || '未归属'),
                    React.createElement('dt', null, '目录'),
                    React.createElement('dd', null, detail.cwd || '—'),
                    React.createElement('dt', null, '创建'),
                    React.createElement('dd', null, fmtDayTime(detail.createdAt)),
                    React.createElement('dt', null, '最近提问'),
                    React.createElement('dd', null, detail.lastPromptAt ? fmtDayTime(detail.lastPromptAt) : '—'),
                    React.createElement('dt', null, '轮次 / 步'),
                    React.createElement(
                      'dd',
                      null,
                      `${detail.turns ?? '—'} / ${detail.steps ?? '—'}`
                    ),
                    React.createElement('dt', null, '大小'),
                    React.createElement('dd', null, fmtBytes(detail.bytes)),
                    React.createElement('dt', null, '会话 ID'),
                    React.createElement('dd', null, detail.id),
                    detail.parentSession ? React.createElement('dt', null, '分叉自') : null,
                    detail.parentSession ? React.createElement('dd', null, detail.parentSession) : null
                  ),
                  lastEnding(outcomeOf(detail))
                    ? React.createElement(
                        'div',
                        { className: 'sm-field' },
                        React.createElement('div', { className: 'sm-fieldLabel' }, '上次结束'),
                        React.createElement(
                          'div',
                          { className: 'sm-dim' },
                          `${OUTCOME_LABELS[lastEnding(outcomeOf(detail)).kind] ?? '异常'} · ${fmtDayTime(lastEnding(outcomeOf(detail)).at)} · 第 ${lastEnding(outcomeOf(detail)).turn} 轮`
                        ),
                        (() => {
                          const entry = outcomeOf(detail)
                          const parts = [
                            ['出错', entry.error],
                            ['中断', entry.interrupted],
                            ['中止', entry.aborted]
                          ]
                            .filter(([, count]) => count > 0)
                            .map(([label, count]) => `${label} ${count} 次`)
                          return parts.length
                            ? React.createElement('div', { className: 'sm-dim' }, `历史异常：${parts.join(' · ')}`)
                            : null
                        })()
                      )
                    : null,
                  detail.schedules?.items?.length
                    ? React.createElement(
                        'div',
                        { className: 'sm-field' },
                        React.createElement('div', { className: 'sm-fieldLabel' }, `定时任务（${detail.schedules.count}）`),
                        detail.schedules.items.map((task) =>
                          React.createElement(
                            'div',
                            { key: task.id, className: 'sm-dim', title: task.title },
                            `${task.title} · ${task.rule}${task.nextAt ? ` · ${fmtDayTime(task.nextAt)}` : ''}`
                          )
                        )
                      )
                    : null,
                  React.createElement(
                    'div',
                    { className: 'sm-field' },
                    React.createElement('div', { className: 'sm-fieldLabel' }, '标签（逗号分隔）'),
                    React.createElement('input', {
                      className: 'sm-input',
                      value: draftTags,
                      onChange: (event) => setDraftTags(event.target.value),
                      placeholder: '例如：数仓, 待跟进'
                    })
                  ),
                  React.createElement(
                    'div',
                    { className: 'sm-field' },
                    React.createElement('div', { className: 'sm-fieldLabel' }, '备注'),
                    React.createElement('textarea', {
                      className: 'sm-textarea',
                      value: draftNote,
                      onChange: (event) => setDraftNote(event.target.value),
                      placeholder: '这条会话解决了什么、结论是什么，方便以后检索'
                    })
                  ),
                  React.createElement(
                    'div',
                    { className: 'sm-detailActions' },
                    React.createElement(
                      'button',
                      { type: 'button', className: 'sm-btn sm-primary sm-wide', disabled: busy, onClick: () => void saveMeta() },
                      '保存标签与备注'
                    ),
                    React.createElement(
                      'div',
                      { className: 'sm-actionGrid' },
                      React.createElement(
                      'button',
                      { type: 'button', className: 'sm-btn', onClick: () => openSession(detail.id) },
                      '打开会话'
                    ),
                    React.createElement(
                      'button',
                      {
                        type: 'button',
                        className: 'sm-btn',
                        disabled: busy,
                        onClick: () => void exportSessions([detail.id], showToast)
                      },
                      '导出 Markdown'
                    ),
                    React.createElement(
                      'button',
                      {
                        type: 'button',
                        className: 'sm-btn',
                        disabled: busy,
                        onClick: () => void archive([detail.id], !detail.archived)
                      },
                      detail.archived ? '取消归档' : '归档'
                    ),
                    React.createElement(
                      'button',
                      {
                        type: 'button',
                        className: 'sm-btn sm-danger',
                        disabled: busy,
                        onClick: () => void moveToTrash([detail.id])
                      },
                      '移入回收站'
                    )
                    )
                  )
                )
              : null
          )
        : tab === 'sync'
        ? React.createElement(
            'div',
            { className: 'sm-listWrap', style: { overflow: 'auto', padding: '14px 16px' } },
            React.createElement(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
              React.createElement(
                'div',
                { className: 'sm-detailTitle', style: { flex: '1 1 auto' } },
                '会话同步'
              ),
              React.createElement(
                'span',
                {
                  className: 'sm-badge',
                  'data-tone': sync?.running ? 'idle' : sync?.ok === false ? 'error' : sync?.ok ? 'ok' : 'idle'
                },
                sync?.running ? '同步中…' : sync?.ok === false ? '上次失败' : sync?.ok ? '正常' : '还没同步过'
              ),
              React.createElement(
                'button',
                { type: 'button', className: 'sm-btn sm-primary', disabled: syncBusy || sync?.running || sync?.available === false, onClick: () => void runSync() },
                sync?.running ? '同步中…' : '立即同步'
              )
            ),
            React.createElement(
              'dl',
              { className: 'sm-kv', style: { marginTop: '12px', gridTemplateColumns: '84px minmax(0,1fr)' } },
              React.createElement('dt', null, '本地源'),
              React.createElement('dd', null, sync?.source || '—'),
              React.createElement('dt', null, '远端'),
              React.createElement('dd', null, sync?.remote || '—'),
              React.createElement('dt', null, '平台'),
              React.createElement(
                'dd',
                null,
                sync?.platform
                  ? `${sync.platform}${sync.scheduled ? ' · 定时同步已开' : ' · 定时同步未开'}`
                  : '—'
              ),
              React.createElement('dt', null, '口令来源'),
              React.createElement('dd', null, sync?.credential || '—'),
              React.createElement('dt', null, '间隔'),
              React.createElement('dd', null, `${sync?.intervalMinutes ?? '—'} 分钟`),
              React.createElement('dt', null, '最近成功'),
              React.createElement('dd', null, sync?.finishedAt && sync?.ok ? fmtDayTime(sync.finishedAt) : '—'),
              React.createElement('dt', null, '上次结果'),
              React.createElement(
                'dd',
                null,
                sync?.finishedAt
                  ? `上传 ${sync.uploaded ?? 0} / 跳过 ${sync.skipped ?? 0} / 删除 ${sync.deleted ?? 0} / 失败 ${sync.failed ?? 0}，耗时 ${Math.round((sync.durationMs ?? 0) / 1000)} 秒`
                  : '—'
              )
            ),
            sync?.errors?.length
              ? React.createElement(
                  'div',
                  { className: 'sm-field' },
                  React.createElement('div', { className: 'sm-fieldLabel' }, '最近错误'),
                  sync.errors.map((message, index) =>
                    React.createElement('div', { key: index, className: 'sm-dim', style: { color: 'var(--dsw-alias-state-error-primary, #d33)' } }, message)
                  )
                )
              : null,
            React.createElement(
              'div',
              { className: 'sm-field', style: { marginTop: '16px' } },
              React.createElement(
                'div',
                { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                React.createElement(
                  'div',
                  { className: 'sm-fieldLabel', style: { flex: '1 1 auto' } },
                  remote === null
                    ? '远端会话'
                    : `远端会话：${remote.total ?? 0} 个文件，本机缺 ${remote.missing ?? 0} 个${
                        remote.differs ? `，两端都改过 ${remote.differs} 个` : ''
                      }`
                ),
                React.createElement(
                  'button',
                  { type: 'button', className: 'sm-btn', disabled: remoteLoading, onClick: () => void loadRemote() },
                  remoteLoading ? '读取中…' : '刷新远端'
                ),
                React.createElement(
                  'button',
                  {
                    type: 'button',
                    className: 'sm-btn sm-primary',
                    disabled: busy || remoteSelection.size === 0,
                    onClick: () => void restoreRemote([...remoteSelection])
                  },
                  `恢复所选（${remoteSelection.size}）`
                )
              ),
              renderRemoteBody()
            ),
            React.createElement(
              'div',
              { className: 'sm-dim', style: { marginTop: '10px' } },
              '只同步会话日志（session.v4.jsonl.zstd）。附件、配置、凭据都不上传。口令只经 stdin 交给 curl：macOS 钥匙串，Windows DPAPI 凭据文件（scripts/set-dav-password.ps1）。',
              sync?.available === false
                ? React.createElement('div', { style: { marginTop: '6px' } }, `本机不可用：${sync?.unavailableReason || '未知原因'}`)
                : null
            )
          )
        : tab === 'trash'
        ? React.createElement(
            'div',
            { className: 'sm-listWrap' },
            React.createElement(
              'div',
              { className: 'sm-rowHead', style: { gridTemplateColumns: '30px minmax(0,1fr) 150px 96px 120px' } },
              React.createElement('input', {
                type: 'checkbox',
                checked: trashItems.length > 0 && trashSelection.size === trashItems.length,
                onChange: () =>
                  setTrashSelection(
                    trashSelection.size === trashItems.length
                      ? new Set()
                      : new Set(trashItems.map((item) => item.id))
                  ),
                'aria-label': '全选回收站'
              }),
              React.createElement('div', null, '回收站内的会话'),
              React.createElement('div', null, '移入时间'),
              React.createElement('div', null, '大小'),
              React.createElement('div', { className: 'sm-actions' }, '操作')
            ),
            React.createElement(
              'div',
              { className: 'sm-rows' },
              trashItems.length === 0
                ? React.createElement('div', { className: 'sm-empty' }, '回收站是空的')
                : trashItems.map((item) =>
                    React.createElement(
                      'div',
                      { className: 'sm-trashRow', key: item.id, 'data-on': String(trashSelection.has(item.id)), style: { gridTemplateColumns: '30px minmax(0,1fr) 150px 96px 120px' } },
                      React.createElement('input', {
                        type: 'checkbox',
                        checked: trashSelection.has(item.id),
                        onChange: () =>
                          setTrashSelection((previous) => {
                            const next = new Set(previous)
                            if (next.has(item.id)) next.delete(item.id)
                            else next.add(item.id)
                            return next
                          }),
                        'aria-label': `选择 ${item.title || item.id}`
                      }),
                      React.createElement('div', { className: 'sm-rowTitle' }, item.title || item.id),
                      React.createElement('div', { className: 'sm-dim' }, fmtDayTime(Date.parse(item.trashedAt))),
                      React.createElement('div', { className: 'sm-dim sm-num' }, fmtBytes(item.bytes)),
                      React.createElement(
                        'div',
                        { className: 'sm-actions' },
                        React.createElement(
                          'button',
                          {
                            type: 'button',
                            className: 'sm-mini',
                            disabled: busy,
                            onClick: () => void restoreFromTrash([item.id])
                          },
                          '恢复'
                        ),
                        React.createElement(
                          'button',
                          {
                            type: 'button',
                            className: 'sm-mini sm-danger',
                            disabled: busy,
                            onClick: () => void purgeFromTrash(item.id)
                          },
                          '彻底删除'
                        )
                      )
                    )
                  )
            ),
            React.createElement(
              'footer',
              { className: 'sm-bulk', style: { padding: '8px 10px', borderTop: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.18))' } },
              React.createElement('div', { className: 'sm-bulkText' }, `已选 ${trashSelection.size} 条`),
              React.createElement(
                'button',
                {
                  type: 'button',
                  className: 'sm-btn',
                  disabled: trashItems.length === 0,
                  onClick: () => setTrashSelection(new Set(trashItems.map((item) => item.id)))
                },
                '全选'
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  className: 'sm-btn',
                  disabled: trashItems.length === 0,
                  onClick: () =>
                    setTrashSelection(
                      new Set(trashItems.filter((item) => !trashSelection.has(item.id)).map((item) => item.id))
                    )
                },
                '反选'
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  className: 'sm-btn',
                  disabled: busy || trashSelection.size === 0,
                  onClick: () => void restoreMany([...trashSelection])
                },
                '恢复所选'
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  className: 'sm-btn sm-danger',
                  disabled: busy || trashSelection.size === 0,
                  onClick: () => void purgeMany([...trashSelection])
                },
                '彻底删除所选'
              )
            )
          )
        : React.createElement(
            'div',
            { className: 'sm-listWrap' },
            React.createElement(
              'div',
              { className: 'sm-toolbar', style: { padding: '8px 10px 0' } },
              React.createElement(
                'div',
                { className: 'sm-chips' },
                [
                  ['all', `全部（${scheduleTasks.length}）`],
                  ['active', `进行中（${scheduleTasks.filter((task) => task.status === 'active').length}）`],
                  ['inactive', `已结束（${scheduleTasks.filter((task) => task.status === 'inactive').length}）`]
                ].map(([key, label]) =>
                  React.createElement(
                    'button',
                    {
                      key,
                      type: 'button',
                      className: 'sm-chip',
                      'data-on': String(scheduleStatus === key),
                      onClick: () => {
                        setScheduleStatus(key)
                        setScheduleSelection(new Set())
                      }
                    },
                    label
                  )
                )
              )
            ),
            React.createElement(
              'div',
              { className: 'sm-rowHead', style: { gridTemplateColumns: '30px minmax(0,1fr) 210px 130px 120px 88px 104px' } },
              React.createElement('input', {
                type: 'checkbox',
                checked: scheduleRows.length > 0 && scheduleSelection.size === scheduleRows.length,
                onChange: () =>
                  setScheduleSelection(
                    scheduleSelection.size === scheduleRows.length
                      ? new Set()
                      : new Set(scheduleRows.map((task) => task.id))
                  ),
                'aria-label': '全选定时任务'
              }),
              React.createElement('div', null, `定时任务（${scheduleRows.length}）`),
              React.createElement('div', null, '绑定会话'),
              React.createElement('div', null, '规则'),
              React.createElement('div', null, '下次触发'),
              React.createElement('div', null, '状态'),
              React.createElement('div', { className: 'sm-actions' }, '操作')
            ),
            scheduleLoading
              ? React.createElement('div', { className: 'sm-loading' }, '正在读取定时任务…')
              : React.createElement(
                  'div',
                  { className: 'sm-rows' },
                  scheduleTasks.length === 0
                    ? React.createElement(
                        'div',
                        { className: 'sm-empty' },
                        '还没有定时任务。可以在对话里让助手「每天早上 9 点提醒我…」来创建。'
                      )
                    : scheduleRows.length === 0
                      ? React.createElement('div', { className: 'sm-empty' }, '这个筛选下没有任务')
                      : scheduleRows.map((task) =>
                        React.createElement(
                          'div',
                          { className: 'sm-trashRow', key: task.id, 'data-on': String(scheduleSelection.has(task.id)), style: { gridTemplateColumns: '30px minmax(0,1fr) 210px 130px 120px 88px 104px' } },
                          React.createElement('input', {
                            type: 'checkbox',
                            checked: scheduleSelection.has(task.id),
                            onChange: () =>
                              setScheduleSelection((previous) => {
                                const next = new Set(previous)
                                if (next.has(task.id)) next.delete(task.id)
                                else next.add(task.id)
                                return next
                              }),
                            'aria-label': `选择任务 ${task.title || task.id}`
                          }),
                          React.createElement('div', { className: 'sm-rowTitle', title: task.title }, task.title || '(未命名任务)'),
                          React.createElement(
                            'div',
                            { className: 'sm-dim', title: task.sessionTitle },
                            `${task.sessionTitle}${task.workspaceTitle ? ` · ${task.workspaceTitle}` : ''}`
                          ),
                          React.createElement('div', { className: 'sm-dim' }, task.rule || '—'),
                          React.createElement('div', { className: 'sm-dim' }, task.nextAt ? fmtDayTime(task.nextAt) : '—'),
                          React.createElement(
                            'div',
                            { className: 'sm-dim' },
                            task.status === 'active' ? '进行中' : '已结束'
                          ),
                          React.createElement(
                            'div',
                            { className: 'sm-actions' },
                            React.createElement(
                              'button',
                              {
                                type: 'button',
                                className: 'sm-mini',
                                onClick: () => openSession(task.sessionId)
                              },
                              '打开会话'
                            )
                          )
                        )
                      )
                ),
            React.createElement(
              'footer',
              { className: 'sm-bulk', style: { padding: '8px 10px', borderTop: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.18))' } },
              React.createElement('div', { className: 'sm-bulkText' }, `已选 ${scheduleSelection.size} 条`),
              React.createElement(
                'button',
                { type: 'button', className: 'sm-btn', disabled: scheduleRows.length === 0, onClick: () => setScheduleSelection(new Set(scheduleRows.map((task) => task.id))) },
                '全选'
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  className: 'sm-btn',
                  disabled: scheduleRows.length === 0,
                  onClick: () => setScheduleSelection(new Set(scheduleRows.filter((task) => !scheduleSelection.has(task.id)).map((task) => task.id)))
                },
                '反选'
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  className: 'sm-btn sm-danger',
                  disabled: busy || scheduleSelection.size === 0,
                  onClick: () => void deleteSchedules([...scheduleSelection])
                },
                '删除所选'
              )
            )
          ),
      selectedIds.length > 0
        ? React.createElement(
            'footer',
            { className: 'sm-bulk' },
            React.createElement('div', { className: 'sm-bulkText' }, `已选 ${selectedIds.length} 条`),
            React.createElement(
              'button',
              { type: 'button', className: 'sm-btn', disabled: busy, onClick: () => void archive(selectedIds, true) },
              '归档'
            ),
            React.createElement(
              'button',
              { type: 'button', className: 'sm-btn', disabled: busy, onClick: () => void archive(selectedIds, false) },
              '取消归档'
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                className: 'sm-btn',
                disabled: busy,
                onClick: () => void exportSessions(selectedIds, showToast)
              },
              '导出 Markdown'
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                className: 'sm-btn sm-danger',
                disabled: busy,
                onClick: () => void moveToTrash(selectedIds)
              },
              '移入回收站'
            ),
            React.createElement(
              'button',
              { type: 'button', className: 'sm-btn sm-ghost', onClick: () => setSelection(new Set()) },
              '清除选择'
            )
          )
        : null,
      toast ? React.createElement('div', { className: 'sm-toast', role: 'status' }, toast) : null
    )
  }

  /** 侧栏图标：三行列表 + 放大镜。 */
  function PanelIcon(props) {
    const size = props?.size ?? 16
    return React.createElement(
      'svg',
      {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.3,
        strokeLinecap: 'round',
        'aria-hidden': 'true'
      },
      React.createElement('path', { d: 'M2.2 3.4h6.2M2.2 8h6.2M2.2 12.6h3.6' }),
      React.createElement('circle', { cx: 10.6, cy: 9.6, r: 2.6 }),
      React.createElement('path', { d: 'M12.6 11.6 14.4 13.4' })
    )
  }

  /** 会话行菜单项：导出这一条会话的 Markdown。 */
  function ExportMenuItem(props) {
    const sessionId = props?.sessionId
    if (!sessionId) return null
    return React.createElement(
      'button',
      {
        type: 'button',
        role: 'menuitem',
        style: {
          display: 'block',
          width: '100%',
          textAlign: 'left',
          font: 'inherit',
          fontSize: '12px',
          padding: '7px 10px',
          border: 'none',
          background: 'transparent',
          color: 'inherit',
          cursor: 'pointer'
        },
        onClick: () => {
          closeMenu()
          void exportSessions([sessionId], () => undefined)
        }
      },
      '导出 Markdown'
    )
  }

  ctx.effect(() => {
    if (typeof document === 'undefined' || !document.head) return () => {}
    const existing = document.getElementById(STYLE_ID)
    if (existing) return () => {}
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.textContent = CSS
    document.head.appendChild(style)
    return () => document.getElementById(STYLE_ID)?.remove()
  }, 'qingchen-session-manager: styles')

  ctx.effect(() => {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function' || !document.body) {
      return () => {}
    }
    let timer
    const schedule = () => {
      clearTimeout(timer)
      timer = setTimeout(() => ensureLocateButton(), 250)
    }
    ensureLocateButton()
    const observer =
      typeof MutationObserver === 'function'
        ? new MutationObserver(schedule)
        : null
    observer?.observe(document.body, { childList: true, subtree: true })
    return () => {
      clearTimeout(timer)
      observer?.disconnect()
      document.getElementById(LOCATE_ID)?.remove()
    }
  }, 'qingchen-session-manager: locate button')

  // 与官方插件一致：把注册交给 slots.inject，槽位就绪时挂载、插件卸载时自动回收。
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, Panel))
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 20, label: () => '会话管理' }, PanelIcon)
  )
  ctx.slots.inject('sidebar.workspaces.session.menu.item', () =>
    ctx.slots.register(
      {
        name: 'sidebar.workspaces.session.menu.item',
        id: 'qingchen-session-manager-export',
        order: 90,
        label: () => '导出 Markdown'
      },
      ExportMenuItem
    )
  )
}

/** 由构建产物在使用时注入 React 运行时。 */
export function useReact(runtime) {
  React = runtime
}

export const inject = ['slots']
