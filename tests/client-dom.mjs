/**
 * 客户端 DOM 冒烟：用 jsdom 真挂载面板，跑一遍「加载 → 列表 → 打开详情」。
 *
 * 服务端渲染测不到 useEffect 与请求流程，这个测试补上。
 */
import { build } from 'esbuild'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFile, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const entry = join(root, 'tests', '.client-dom-entry.mjs')

const overview = {
  generatedAt: 1,
  sessions: [
    {
      id: 's1', title: '导出验证', cwd: '/w/a', createdAt: 1762000000000, lastPromptAt: 1762100000000,
      blank: false, turns: 3, steps: 12, bytes: 2048, live: false, archived: false, pinned: false,
      workspaceId: 'w1', workspaceTitle: '项目 A', tags: ['数仓'], note: '结论',
      schedules: { count: 1, active: 1, nextAt: 1793952600000, items: [{ id: 't1', title: '早间回顾', kind: 'daily', rule: '每天 09:30', status: 'active', nextAt: 1793952600000 }] }
    },
    {
      id: 's2', title: '', cwd: '/w/b', createdAt: 1762000000000, lastPromptAt: null, blank: true,
      turns: 0, steps: 0, bytes: 12, live: false, archived: false, pinned: false,
      workspaceId: null, workspaceTitle: '', tags: [], note: ''
    },
    {
      id: 's3', title: '旧归档会话', cwd: '/w/a', createdAt: 1761000000000, lastPromptAt: 1761000000000,
      blank: false, turns: 2, steps: 5, bytes: 900, live: false, archived: true, pinned: false,
      workspaceId: 'w1', workspaceTitle: '项目 A', tags: [], note: ''
    }
  ],
  workspaces: [{ id: 'w1', title: '项目 A', sessions: 1, archived: 0, bytes: 2048, lastPromptAt: 1762100000000 }],
  tags: ['数仓'],
  totals: { sessions: 3, bytes: 2960, blank: 1, archived: 1, pinned: 0, workspaces: 1 },
  availability: { projectionCache: true, contentSearch: true }
}

await writeFile(
  entry,
  `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { apply, useReact } from '../src/client.jsx'

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://127.0.0.1:43129/' })
globalThis.window = dom.window
globalThis.document = dom.window.document
try { Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true }) } catch {}
globalThis.PointerEvent = dom.window.PointerEvent
globalThis.MutationObserver = dom.window.MutationObserver
globalThis.Blob = dom.window.Blob
globalThis.URL = dom.window.URL
globalThis.fetch = async (url) => ({
  ok: true,
  status: 200,
  json: async () =>
    String(url).includes('/overview')
      ? ${JSON.stringify(overview)}
      : String(url).includes('/schedules')
        ? { tasks: [
            { id: 't1', title: '早间回顾', sessionId: 's1', sessionTitle: '导出验证', workspaceTitle: '项目 A', rule: '每天 09:30', status: 'active', nextAt: 1793952600000 },
            { id: 't2', title: '一次性核对', sessionId: 's1', sessionTitle: '导出验证', workspaceTitle: '项目 A', rule: '一次性', status: 'inactive', nextAt: 1793000000000 }
          ], available: true }
        : String(url).includes('/outcomes')
          ? { items: { s1: { completed: 3, aborted: 0, interrupted: 1, error: 0, turns: 4, last: { kind: 'interrupted', at: 1793900000000, turn: 2 }, abnormal: { kind: 'interrupted', at: 1793900000000, turn: 2 } } }, scannedAt: 1, covered: 1, total: 2 }
          : String(url).includes('/sync/remote')
            ? { ok: true, total: 3, missing: 1, items: [{ rel: 'proj/session-a/session.v4.jsonl.zstd', size: 1024, local: 'missing' }, { rel: 'proj/session-b/session.v4.jsonl.zstd', size: 2048, local: 'same' }] }
            : String(url).includes('/sync')
              ? { ok: true, running: false, source: '/src', remote: '/remote', intervalMinutes: 30, uploaded: 1, skipped: 2, failed: 0 }
              : String(url).includes('/trash')
          ? { items: [{ id: 'x1', title: '旧会话甲', trashedAt: '2026-11-06T08:00:00.000Z', bytes: 340 }, { id: 'x2', title: '旧会话乙', trashedAt: '2026-11-06T07:00:00.000Z', bytes: 350 }] }
          : { items: [] }
})
globalThis.styles = { insert: () => () => {} }

// 侧栏自己的未读状态（手动标记）与后台跑完的完成提醒（uiSession）。
window.localStorage.setItem('dsh.workspace.view.v5', JSON.stringify({ unreadSessionIds: ['s2'] }))

const registered = []
const ctx = {
  effect: (fn) => { const d = fn(); return () => (typeof d === 'function' ? d() : undefined) },
  slots: {
    register: (spec, Component) => { registered.push({ spec, Component }); return () => {} },
    inject: (slot, factory) => factory()
  },
  get: (name) =>
    name === 'sessions'
      ? {
          list: {
            getSnapshot: () => ({
              ids: ['s1', 's2', 's3'],
              byId: { s1: { running: true }, s2: { running: false }, s3: { running: false } }
            }),
            subscribe: () => () => {}
          }
        }
      : name === 'uiSession'
        ? {
            sessionStatus: {
              getSnapshot: () => new Map([['s1', { running: true, completionUnread: true }]]),
              subscribe: () => () => {}
            }
          }
        : undefined
}
useReact(React)
apply(ctx)

const Panel = registered.find((r) => r.spec.name === 'main').Component
const root = createRoot(document.getElementById('root'))
root.render(React.createElement(Panel))
await new Promise((r) => setTimeout(r, 120))

const rowsOf = () => [...document.querySelectorAll('.sm-row')]
const text = (selector) => document.querySelector(selector)?.textContent ?? ''
const initial = {
  rows: rowsOf().length,
  scheduleCells: [...document.querySelectorAll('.sm-row .sm-schedule')].map((n) => n.textContent),
  outcomeCells: [...document.querySelectorAll('.sm-row .sm-outcome')].map((n) => n.textContent),
  exportFiltered: document.querySelector('.sm-exportFiltered')?.textContent ?? '',
  stats: [...document.querySelectorAll('.sm-statValue')].map((n) => n.textContent),
  hasArchivedRow: document.querySelector('.sm-row[data-archived="true"]') !== null,
  tagRendered: text('.sm-tag')
}

// 点第一行 → 打开详情
rowsOf()[0].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 60))
const detail = {
  open: document.querySelector('.sm-detail') !== null,
  hasScheduleSection: [...document.querySelectorAll('.sm-detail .sm-fieldLabel')].some((n) => n.textContent.includes('定时任务')),
  hasOutcomeSection: [...document.querySelectorAll('.sm-detail .sm-fieldLabel')].some((n) => n.textContent.includes('上次结束')),
  outcomeDetail: [...document.querySelectorAll('.sm-detail .sm-dim')].map((n) => n.textContent).filter((t) => t.includes('历史异常') || t.includes('第')),
  title: text('.sm-detailTitle'),
  hasTagInput: document.querySelector('.sm-detail input.sm-input') !== null,
  hasNote: document.querySelector('.sm-detail textarea') !== null,
  actionGridButtons: [...document.querySelectorAll('.sm-detail .sm-actionGrid button')].map((n) => n.textContent),
  saveLabel: document.querySelector('.sm-detailActions .sm-primary')?.textContent ?? ''
}

// 切到「空会话」筛选
const blankChip = [...document.querySelectorAll('.sm-chip')].find((n) => n.textContent === '空会话')
blankChip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 60))
const filtered = {
  rows: rowsOf().length,
  titles: rowsOf().map((n) => n.textContent)
}

// 未读（侧栏手动标记 + 后台跑完）与进行中
const clickChip = (label) => {
  const chip = [...document.querySelectorAll('.sm-chip')].find((n) => n.textContent === label)
  chip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
}
clickChip('未读')
await new Promise((r) => setTimeout(r, 80))
const unreadFilter = { rows: rowsOf().length, titles: rowsOf().map((n) => n.textContent) }
clickChip('进行中')
await new Promise((r) => setTimeout(r, 80))
const runningFilter = { rows: rowsOf().length, titles: rowsOf().map((n) => n.textContent) }
clickChip('全部')
await new Promise((r) => setTimeout(r, 80))

// 排序：点「大小」表头，默认降序；再点一次转升序
const allChip = [...document.querySelectorAll('.sm-chip')].find((n) => n.textContent === '全部')
allChip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 120))
const sizeHead = () => [...document.querySelectorAll('.sm-sort')].find((n) => n.textContent.includes('大小'))
const firstTitle = () => document.querySelector('.sm-rowTitle')?.textContent ?? ''
sizeHead().dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 120))
const sizeDesc = { first: firstTitle(), aria: sizeHead().getAttribute('aria-sort') }
sizeHead().dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 120))
const sizeAsc = { first: firstTitle(), aria: sizeHead().getAttribute('aria-sort') }
sizeHead().dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 120))
const sizeReset = { first: firstTitle(), aria: sizeHead().getAttribute('aria-sort') }

const abnormalChip = [...document.querySelectorAll('.sm-chip')].find((n) => n.textContent === '上次异常')
abnormalChip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 150))
const abnormalFilter = { rows: rowsOf().length, first: firstTitle() }
const allChip2 = [...document.querySelectorAll('.sm-chip')].find((n) => n.textContent === '全部')
allChip2.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 120))

const archivedChip = [...document.querySelectorAll('.sm-chip')].find((n) => n.textContent === '已归档')
archivedChip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 150))
const archivedView = { rows: rowsOf().length, hasArchivedRow: document.querySelector('.sm-row[data-archived="true"]') !== null }
const allChip3 = [...document.querySelectorAll('.sm-chip')].find((n) => n.textContent === '全部')
allChip3.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 120))

// 同步页签：远端恢复区
const syncTab = [...document.querySelectorAll('.sm-headerActions button')].find((n) => n.textContent.startsWith('同步'))
syncTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 500))
const syncPanel = {
  hasRemoteSection: [...document.querySelectorAll('.sm-fieldLabel')].some((n) => n.textContent.includes('远端会话')),
  remoteLabel: [...document.querySelectorAll('.sm-fieldLabel')].map((n) => n.textContent).find((t) => t.includes('远端会话')) ?? '',
  remoteRows: document.querySelectorAll('.sm-rows .sm-trashRow').length,
  restoreDisabled: [...document.querySelectorAll('button')].find((n) => n.textContent.startsWith('恢复所选'))?.disabled
}
const remoteBox = document.querySelector('.sm-rows .sm-trashRow input[type=checkbox]')
remoteBox?.click()
await new Promise((r) => setTimeout(r, 200))
syncPanel.restoreEnabled = ![...document.querySelectorAll('button')].find((n) => n.textContent.startsWith('恢复所选'))?.disabled
syncPanel.restoreLabel = [...document.querySelectorAll('button')].find((n) => n.textContent.startsWith('恢复所选'))?.textContent ?? ''
const backTab = [...document.querySelectorAll('.sm-headerActions button')].find((n) => n.textContent === '会话')
backTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 300))

// 定时任务页签
const scheduleTab = [...document.querySelectorAll('.sm-headerActions button')].find((n) => n.textContent.startsWith('定时任务'))
scheduleTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 200))
const schedulesTab = {
  open: [...document.querySelectorAll('.sm-rowHead div')].some((n) => n.textContent.startsWith('定时任务（')),
  rows: [...document.querySelectorAll('.sm-trashRow')].map((n) => n.textContent),
  checkboxes: document.querySelectorAll('.sm-trashRow input[type=checkbox]').length,
  chips: [...document.querySelectorAll('.sm-chips .sm-chip')].map((n) => n.textContent),
  empty: document.querySelector('.sm-empty')?.textContent ?? ''
}
schedulesTab.defaultRows = schedulesTab.rows.length
const allSchedChip = [...document.querySelectorAll('.sm-chips .sm-chip')].find((n) => n.textContent.startsWith('全部'))
allSchedChip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 250))
schedulesTab.rowsAll = document.querySelectorAll('.sm-trashRow').length
schedulesTab.checkboxes = document.querySelectorAll('.sm-trashRow input[type=checkbox]').length

const schedBulk = () => document.querySelector('.sm-listWrap .sm-bulk .sm-bulkText')?.textContent ?? ''
const schedBulkButton = (label) => [...document.querySelectorAll('.sm-listWrap .sm-bulk button')].find((n) => n.textContent === label)
schedBulkButton('全选').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 150))
schedulesTab.afterAll = schedBulk()
schedBulkButton('反选').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 150))
schedulesTab.afterInvert = schedBulk()
const activeChip = [...document.querySelectorAll('.sm-chips .sm-chip')].find((n) => n.textContent.startsWith('进行中'))
activeChip.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 200))
schedulesTab.activeOnly = [...document.querySelectorAll('.sm-trashRow')].length

// 回收站：勾选、全选、反选
const trashTab = [...document.querySelectorAll('.sm-headerActions button')].find((n) => n.textContent.startsWith('回收站'))
trashTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 300))
const trashRows = () => [...document.querySelectorAll('.sm-trashRow')]
const trashBulk = () => document.querySelector('.sm-listWrap .sm-bulk .sm-bulkText')?.textContent ?? ''
const trash = { rows: trashRows().length, checkboxes: document.querySelectorAll('.sm-trashRow input[type=checkbox]').length, selected: trashBulk() }
const allButton = [...document.querySelectorAll('.sm-listWrap .sm-bulk button')].find((n) => n.textContent === '全选')
allButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 150))
trash.afterAll = trashBulk()
const invertButton = [...document.querySelectorAll('.sm-listWrap .sm-bulk button')].find((n) => n.textContent === '反选')
invertButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 150))
trash.afterInvert = trashBulk()
trash.bulkButtons = [...document.querySelectorAll('.sm-listWrap .sm-bulk button')].map((n) => n.textContent)
trashRows()[0].querySelector('input[type=checkbox]').click()
await new Promise((r) => setTimeout(r, 150))
trash.afterOne = trashBulk()

// 跳走再回来：筛选应恢复
const sessionsTabAgain = [...document.querySelectorAll('.sm-headerActions button')].find((n) => n.textContent === '会话')
sessionsTabAgain.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 200))
const blankChipAgain = [...document.querySelectorAll('.sm-chip')].find((n) => n.textContent === '空会话')
blankChipAgain.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
await new Promise((r) => setTimeout(r, 200))
// 选中一行 + 造一个滚动位置
document.querySelector('.sm-row input[type=checkbox]').click()
await new Promise((r) => setTimeout(r, 150))
const rowsBox = document.querySelector('.sm-rows')
rowsBox.scrollTop = 180
rowsBox.dispatchEvent(new dom.window.Event('scroll', { bubbles: true }))
await new Promise((r) => setTimeout(r, 400))
const beforeUnmount = { selected: document.querySelector('.sm-bulkText')?.textContent ?? '', scrollTop: rowsBox.scrollTop }
root.unmount()
await new Promise((r) => setTimeout(r, 50))
const root2 = createRoot(document.getElementById('root'))
root2.render(React.createElement(Panel))
await new Promise((r) => setTimeout(r, 250))
const restore = {
  activeChip: [...document.querySelectorAll('.sm-chip')].find((n) => n.getAttribute('data-on') === 'true')?.textContent ?? '',
  rows: [...document.querySelectorAll('.sm-row')].length,
  selected: document.querySelector('.sm-bulkText')?.textContent ?? '',
  scrollTop: document.querySelector('.sm-rows')?.scrollTop ?? 0
}

process.stdout.write(JSON.stringify({ initial, detail, filtered, unreadFilter, runningFilter, sizeDesc, sizeAsc, sizeReset, abnormalFilter, archivedView, syncPanel, schedulesTab, trash, beforeUnmount, restore }))
`
)

const out = join(root, 'tests', '.client-dom-entry.built.mjs')
await build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: out,
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  loader: { '.jsx': 'jsx' },
  logLevel: 'error',
  external: ['react', 'react-dom', 'react-dom/client', 'jsdom']
})

const result = JSON.parse(execFileSync(process.execPath, [out], { encoding: 'utf8', cwd: root }))
console.log(JSON.stringify(result, null, 2))

if (result.initial.rows !== 2) throw new Error(`默认视图应排除已归档（2 行），实际 ${result.initial.rows} 行`)
if (result.initial.hasArchivedRow) throw new Error('默认视图不应包含已归档行')
if (result.initial.tagRendered !== '数仓') throw new Error('标签没有渲染')
if (result.initial.stats[0] !== '3') throw new Error(`统计错误：${result.initial.stats[0]}`)
if (!result.detail.open || result.detail.title !== '导出验证') throw new Error('详情没有打开')
if (!result.detail.hasTagInput || !result.detail.hasNote) throw new Error('详情缺少标签/备注输入')
if (result.initial.scheduleCells[0] !== '1') throw new Error(`定时任务列应显示 1，实际 ${result.initial.scheduleCells[0]}`)
if (result.initial.scheduleCells[1] !== '—') throw new Error(`无任务应显示 —，实际 ${result.initial.scheduleCells[1]}`)
if (!result.detail.hasScheduleSection) throw new Error('详情缺少定时任务区')
if (!result.initial.exportFiltered.includes('导出筛选结果（2）')) throw new Error(`导出筛选结果按钮异常：${result.initial.exportFiltered}`)
if (!result.initial.outcomeCells[0]?.includes('中断')) throw new Error(`结束列应显示中断，实际 ${result.initial.outcomeCells[0]}`)
if (result.initial.outcomeCells[1] !== '—') throw new Error(`无异常应显示 —，实际 ${result.initial.outcomeCells[1]}`)
if (!result.detail.hasOutcomeSection) throw new Error('详情缺少最近异常区')
if (result.abnormalFilter.rows !== 1) throw new Error(`上次异常应 1 行，实际 ${result.abnormalFilter.rows}`)
if (!result.detail.outcomeDetail.some((t) => t.includes('历史异常'))) throw new Error('详情缺少历史异常统计')
if (result.archivedView.rows !== 1 || !result.archivedView.hasArchivedRow) throw new Error(`「已归档」筛选应只有 1 行，实际 ${result.archivedView.rows}`)
if (!result.syncPanel.hasRemoteSection) throw new Error('同步页签缺少远端会话区')
if (!result.syncPanel.remoteLabel.includes('缺 1 个')) throw new Error(`远端统计不对：${result.syncPanel.remoteLabel}`)
if (result.syncPanel.remoteRows !== 1) throw new Error(`远端缺失列表应 1 行，实际 ${result.syncPanel.remoteRows}`)
if (result.syncPanel.restoreDisabled !== true) throw new Error('未选中时恢复按钮应禁用')
if (result.syncPanel.restoreEnabled !== true) throw new Error('选中后恢复按钮应可用')
if (!result.schedulesTab.rows.some((text) => text.includes('早间回顾'))) throw new Error('定时任务页签没有列出任务')
if (result.schedulesTab.defaultRows !== 1) throw new Error(`定时任务默认应只看进行中（1 条），实际 ${result.schedulesTab.defaultRows}`)
if (result.schedulesTab.rowsAll !== 2 || result.schedulesTab.checkboxes !== 2) throw new Error('定时任务缺少勾选框')
if (result.schedulesTab.afterAll !== '已选 2 条') throw new Error(`定时任务全选失败：${result.schedulesTab.afterAll}`)
if (result.schedulesTab.afterInvert !== '已选 0 条') throw new Error(`定时任务反选失败：${result.schedulesTab.afterInvert}`)
if (result.schedulesTab.activeOnly !== 1) throw new Error(`进行中筛选应 1 条，实际 ${result.schedulesTab.activeOnly}`)
if (result.detail.actionGridButtons.length !== 4) throw new Error(`详情动作应为 4 个，实际 ${result.detail.actionGridButtons.length}`)
if (result.trash.rows !== 2 || result.trash.checkboxes !== 2) throw new Error('回收站缺少勾选框')
if (result.trash.afterAll !== '已选 2 条') throw new Error(`全选后应为 2 条，实际 ${result.trash.afterAll}`)
if (result.trash.afterInvert !== '已选 0 条') throw new Error(`反选后应为 0 条，实际 ${result.trash.afterInvert}`)
if (result.trash.afterOne !== '已选 1 条') throw new Error(`勾选一条后应为 1 条，实际 ${result.trash.afterOne}`)
if (!result.trash.bulkButtons.includes('彻底删除所选')) throw new Error('缺少彻底删除所选按钮')
if (result.restore.activeChip !== '空会话') throw new Error(`重挂载后筛选丢了：${result.restore.activeChip}`)
if (result.restore.rows !== 1) throw new Error(`重挂载后应仍是 1 行，实际 ${result.restore.rows}`)
if (result.beforeUnmount.selected !== '已选 1 条') throw new Error(`卸载前应已选中 1 条，实际 ${result.beforeUnmount.selected}`)
if (result.restore.selected !== '已选 1 条') throw new Error(`重挂载后选中丢失，实际 ${result.restore.selected}`)
if (result.restore.scrollTop !== 180) throw new Error(`重挂载后滚动位置未恢复，实际 ${result.restore.scrollTop}`)
if (result.filtered.rows !== 1) throw new Error(`空会话筛选应为 1 行，实际 ${result.filtered.rows}`)
if (result.unreadFilter.rows !== 2) throw new Error(`未读筛选应为 2 行（手动 1 + 跑完 1），实际 ${result.unreadFilter.rows}`)
if (!result.unreadFilter.titles.some((t) => t.includes('导出验证')) || !result.unreadFilter.titles.some((t) => t.includes('未命名会话'))) {
  throw new Error(`未读筛选结果不对：${JSON.stringify(result.unreadFilter.titles)}`)
}
if (result.runningFilter.rows !== 1) throw new Error(`进行中筛选应为 1 行，实际 ${result.runningFilter.rows}`)
if (!result.runningFilter.titles[0]?.includes('导出验证')) throw new Error(`进行中筛选结果不对：${result.runningFilter.titles[0]}`)
if (result.sizeDesc.aria !== 'descending') throw new Error(`大小列默认应为降序，实际 ${result.sizeDesc.aria}`)
if (!result.sizeDesc.first.includes('导出验证')) throw new Error(`降序首行应为最大会话，实际 ${result.sizeDesc.first}`)
if (result.sizeAsc.aria !== 'ascending') throw new Error(`再次点击应转升序，实际 ${result.sizeAsc.aria}`)
if (!result.sizeAsc.first.includes('未命名会话')) throw new Error(`升序首行应为最小会话，实际 ${result.sizeAsc.first}`)
if (result.sizeReset.aria !== 'none') throw new Error(`第三次点击应取消排序，实际 ${result.sizeReset.aria}`)
if (!result.sizeReset.first.includes('导出验证')) throw new Error(`还原后应回到默认顺序，实际 ${result.sizeReset.first}`)

await rm(entry, { force: true })
await rm(out, { force: true })
console.log('client dom smoke ok')
