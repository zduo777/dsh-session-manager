/**
 * 「定位到当前会话」在面板打开 / 分组折叠下的验收。
 *
 * 0.5.9 及以前的实现只认 `[role="treeitem"][aria-selected="true"]`，但 DSH 打开
 * 任意主面板（含本插件的「会话管理」）时 `current` 是 undefined，没有任何会话行
 * 带 aria-selected，于是按钮静默返回 false——点了完全没反应。
 *
 * 这里覆盖三条路径：
 *   1. 面板打开：没有 aria-selected，靠 uiWorkspace.mainReference.sessionId
 *      + data-row-key 找到行并滚动高亮；
 *   2. 工作区分组折叠：先展开所在分组，再找到行；
 *   3. 真的找不到：按钮抖一下（sm-locate-miss）而不是毫无反馈。
 */
import { build } from 'esbuild'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFile, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const entry = join(root, 'tests', '.client-locate-panel-entry.mjs')

await writeFile(
  entry,
  `
import React from 'react'
import { JSDOM } from 'jsdom'
import { apply, useReact } from '../src/client.jsx'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
useReact(React)

const HEADER = '<div class="x_sectionHeader">' +
  '<span>工作区</span>' +
  '<div class="x_searchSlot"><button type="button" aria-label="搜索会话"><svg></svg></button></div>' +
  '<div class="x_headerActions"><button type="button" class="x_iconButton" aria-label="添加工作区"><svg></svg></button></div>' +
'</div>'

async function mount(html, service) {
  const dom = new JSDOM('<!doctype html><html><head></head><body>' + html + '</body></html>', {
    url: 'http://127.0.0.1:43129/'
  })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.MutationObserver = dom.window.MutationObserver
  try {
    Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
  } catch {}
  globalThis.styles = { insert: () => () => {} }
  dom.window.Element.prototype.scrollIntoView = function () { this.dataset.scrolled = '1' }
  const ctx = {
    effect: (fn) => { const d = fn(); return () => (typeof d === 'function' ? d() : undefined) },
    slots: { register: () => () => {}, inject: (slot, factory) => factory() },
    get: (name) => {
      if (name === 'uiWorkspace') return service
      if (name === 'layout') return { panelInfo: { getSnapshot: () => ({ activePanelId: service?.activePanelId ?? null }) } }
      return undefined
    }
  }
  apply(ctx)
  await sleep(30)
  return dom
}

/** 面板打开：列表里有当前会话行，但没有任何 aria-selected。 */
async function panelOpen() {
  let opened = ''
  const dom = await mount(
    '<div id="sidebar">' + HEADER +
      '<div id="rows">' +
        '<div role="treeitem" data-row-key="session:session-abc" aria-selected="false">当前会话</div>' +
        '<div role="treeitem" data-row-key="session:session-def" aria-selected="false">另一个会话</div>' +
      '</div>' +
    '</div>',
    {
      activePanelId: 'qingchen-session-manager',
      mainReference: { sessionId: 'session-abc' },
      openSession: (id) => { opened = id }
    }
  )
  const doc = dom.window.document
  doc.getElementById('qingchen-locate-session')?.click()
  await sleep(400)
  const row = doc.querySelector('[data-row-key="session:session-abc"]')
  const result = {
    reopened: opened,
    scrolled: row?.dataset.scrolled === '1',
    flashed: row?.classList.contains('sm-locate-flash') ?? false,
    untouchedOther: doc.querySelector('[data-row-key="session:session-def"]')?.dataset.scrolled !== '1'
  }
  dom.window.close()
  return result
}

/** 当前会话所在工作区分组是折叠的：点击定位要先展开它。 */
async function collapsedGroup() {
  const dom = await mount(
    '<div id="sidebar">' + HEADER +
      '<div id="rows">' +
        '<div role="treeitem" aria-expanded="false" data-row-key="workspace:ws-1">开发</div>' +
        '<div role="treeitem" aria-expanded="true" data-row-key="workspace:ws-2">另一个工作区</div>' +
      '</div>' +
    '</div>',
    {
      mainReference: { sessionId: 'session-abc' },
      workspaces: { list: { getSnapshot: () => ({ items: [{ workspaceId: 'ws-1', sessionIds: ['session-abc'] }] }) } }
    }
  )
  const doc = dom.window.document
  const group = doc.querySelector('[data-row-key="workspace:ws-1"]')
  group.addEventListener('click', () => {
    group.setAttribute('aria-expanded', 'true')
    const row = doc.createElement('div')
    row.setAttribute('role', 'treeitem')
    row.setAttribute('data-row-key', 'session:session-abc')
    row.setAttribute('aria-selected', 'false')
    doc.getElementById('rows').appendChild(row)
  })
  doc.getElementById('qingchen-locate-session')?.click()
  await sleep(500)
  const row = doc.querySelector('[data-row-key="session:session-abc"]')
  const result = {
    expanded: group.getAttribute('aria-expanded') === 'true',
    scrolled: row?.dataset.scrolled === '1',
    flashed: row?.classList.contains('sm-locate-flash') ?? false
  }
  dom.window.close()
  return result
}

/** 当前会话根本不在列表里：按钮要给出反馈，而不是静默返回。 */
async function missing() {
  const dom = await mount(
    '<div id="sidebar">' + HEADER +
      '<div id="rows"><div role="treeitem" data-row-key="session:other" aria-selected="false">别的会话</div></div>' +
    '</div>',
    { mainReference: { sessionId: 'session-gone' } }
  )
  const doc = dom.window.document
  const button = doc.getElementById('qingchen-locate-session')
  button?.click()
  await sleep(200)
  const result = {
    shook: button?.classList.contains('sm-locate-miss') ?? false,
    title: button?.title ?? ''
  }
  dom.window.close()
  return result
}

const result = {
  panelOpen: await panelOpen(),
  collapsedGroup: await collapsedGroup(),
  missing: await missing()
}
process.stdout.write(JSON.stringify(result))
`
)

const out = join(root, 'tests', '.client-locate-panel-entry.built.mjs')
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
  external: ['react', 'react-dom', 'jsdom']
})

const result = JSON.parse(execFileSync(process.execPath, [out], { encoding: 'utf8', cwd: root }))
console.log(JSON.stringify(result, null, 2))

if (result.panelOpen.reopened !== 'session-abc') throw new Error('面板打开时没有先切回当前会话')
if (!result.panelOpen.scrolled) throw new Error('面板打开时没有滚动到当前会话')
if (!result.panelOpen.flashed) throw new Error('面板打开时没有高亮当前会话')
if (!result.panelOpen.untouchedOther) throw new Error('滚动到了别的会话行')
if (!result.collapsedGroup.expanded) throw new Error('没有展开当前会话所在的工作区分组')
if (!result.collapsedGroup.scrolled) throw new Error('展开分组后没有滚动到当前会话')
if (!result.missing.shook) throw new Error('找不到会话时按钮没有给出反馈')

await rm(entry, { force: true })
await rm(out, { force: true })
console.log('locate button ok (panel-open / collapsed-group / missing)')
