/**
 * 侧栏「定位到当前会话」按钮的 jsdom 验收。
 *
 * 三种标题行结构各建一个假 DSH 侧栏，验证按钮都能插进「工作区」那一行：
 *   1. 标准结构：sectionHeader + headerActions（DSH 现在的类名）
 *   2. 扁平结构：没有 headerActions，搜索/筛选/添加是同一行的兄弟按钮
 *   3. 只剩标题文字：搜索按钮不认得了，只能按「工作区」文字找到那一行
 * 并验证点它会展开会话、滚到当前行、高亮，以及行被 React 重渲染冲掉后自动补回。
 */
import { build } from 'esbuild'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFile, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const entry = join(root, 'tests', '.client-locate-entry.mjs')

await writeFile(
  entry,
  `
import React from 'react'
import { JSDOM } from 'jsdom'
import { apply, useReact } from '../src/client.jsx'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
useReact(React)

const STANDARD = '<div id="sidebar">' +
  '<div class="x_sectionHeader">' +
    '<span>工作区</span>' +
    '<div class="x_searchSlot"><button type="button" aria-label="搜索会话"><svg></svg></button></div>' +
    '<div class="x_headerActions"><button type="button" class="x_iconButton" aria-label="添加工作区"><svg></svg></button></div>' +
  '</div>' +
  '<div id="rows"><button type="button" id="expander">展开其余 68 个会话</button></div>' +
'</div>'

const FLAT = '<div id="sidebar">' +
  '<div class="row_head">' +
    '<span>工作区</span>' +
    '<button type="button" class="flat_icon" aria-label="搜索会话"><svg></svg></button>' +
    '<button type="button" class="flat_icon" aria-label="筛选会话"><svg></svg></button>' +
    '<button type="button" class="flat_icon" aria-label="添加工作区"><svg></svg></button>' +
  '</div>' +
  '<div id="rows"><button type="button" id="expander">展开其余 68 个会话</button></div>' +
'</div>'

const TITLE_ONLY = '<div id="sidebar">' +
  '<div class="unknown_header">' +
    '<span>工作区</span>' +
    '<div class="unknown_cluster"><button type="button" class="ghost_btn" aria-label="新建工作区"><svg></svg></button></div>' +
  '</div>' +
  '<div id="rows"><button type="button" id="expander">展开其余 68 个会话</button></div>' +
'</div>'

async function mount(html) {
  const dom = new JSDOM('<!doctype html><html><head></head><body>' + html + '</body></html>', {
    url: 'http://127.0.0.1:43129/'
  })
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  globalThis.MutationObserver = dom.window.MutationObserver
  try { Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true }) } catch {}
  globalThis.styles = { insert: () => () => {} }
  dom.window.Element.prototype.scrollIntoView = function () { this.dataset.scrolled = '1' }
  const ctx = {
    effect: (fn) => { const d = fn(); return () => (typeof d === 'function' ? d() : undefined) },
    slots: { register: () => () => {}, inject: (slot, factory) => factory() },
    get: () => undefined
  }
  apply(ctx)
  await sleep(30)
  return dom
}

// 第一次点击「展开其余」后，才把当前会话行放出来（模拟折叠状态）
function openRowOnExpand(dom) {
  const expander = dom.window.document.getElementById('expander')
  if (!expander) return
  expander.addEventListener('click', () => {
    const row = dom.window.document.createElement('div')
    row.setAttribute('role', 'treeitem')
    row.setAttribute('aria-selected', 'true')
    row.setAttribute('data-row-key', 'session:session-abc')
    row.textContent = '当前会话'
    dom.window.document.querySelector('#rows').appendChild(row)
  })
}

async function run(html, expectedParent, expectedClass) {
  const dom = await mount(html)
  const doc = dom.window.document
  openRowOnExpand(dom)
  const button = doc.getElementById('qingchen-locate-session')
  const inserted = {
    exists: Boolean(button),
    parentClass: button?.parentElement?.className ?? '',
    parentMatches: Boolean(button) && button.parentElement === doc.querySelector(expectedParent),
    ariaLabel: button?.getAttribute('aria-label') ?? '',
    sharedClass: button?.className ?? '',
    hasIcon: Boolean(button?.querySelector('svg')),
    classMatches: (button?.className ?? '') === expectedClass
  }
  button?.click()
  await sleep(400)
  const row = doc.querySelector('[role="treeitem"][aria-selected="true"]')
  const afterClick = {
    rowFound: Boolean(row),
    scrolled: row?.dataset.scrolled === '1',
    flashed: row?.classList.contains('sm-locate-flash') ?? false
  }
  // 模拟 React 重渲染把按钮冲掉
  button?.remove()
  await sleep(450)
  const reinserted = Boolean(doc.getElementById('qingchen-locate-session'))
  dom.window.close()
  return { inserted, afterClick, reinserted }
}

const standard = await run(STANDARD, '.x_headerActions', 'x_iconButton')
const flat = await run(FLAT, '.row_head', 'flat_icon')
const titleOnly = await run(TITLE_ONLY, '.unknown_cluster', 'ghost_btn')

process.stdout.write(JSON.stringify({ standard, flat, titleOnly }))
`
)

const out = join(root, 'tests', '.client-locate-entry.built.mjs')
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

for (const [name, scenario] of Object.entries(result)) {
  if (!scenario.inserted.exists) throw new Error(`${name}: 没有插入定位按钮`)
  if (!scenario.inserted.parentMatches) throw new Error(`${name}: 按钮没落在预期的操作区（${scenario.inserted.parentClass}）`)
  if (scenario.inserted.ariaLabel !== '定位到当前会话') throw new Error(`${name}: 按钮缺少可访问名称`)
  if (!scenario.inserted.hasIcon) throw new Error(`${name}: 按钮没有图标`)
  if (!scenario.inserted.classMatches) throw new Error(`${name}: 没有沿用该行按钮样式（${scenario.inserted.sharedClass}）`)
  if (!scenario.afterClick.rowFound) throw new Error(`${name}: 没有展开出当前会话行`)
  if (!scenario.afterClick.scrolled) throw new Error(`${name}: 没有滚动到当前会话`)
  if (!scenario.afterClick.flashed) throw new Error(`${name}: 没有高亮当前会话`)
  if (!scenario.reinserted) throw new Error(`${name}: 重渲染后没有补回按钮`)
}

await rm(entry, { force: true })
await rm(out, { force: true })
console.log('locate button smoke ok (standard / flat / title-only)')
