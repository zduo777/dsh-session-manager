/**
 * 客户端渲染冒烟：不启动浏览器，用 React 服务端渲染跑一遍面板。
 *
 * 验证：apply() 注册了哪些槽位、初始渲染不崩、关键文案存在。
 */
import { build } from 'esbuild'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const require = createRequire(import.meta.url)

const entry = join(root, 'tests', '.client-entry.mjs')
await writeFile(
  entry,
  `
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { apply, useReact } from '../src/client.jsx'

const registered = []
const ctx = {
  effect: (fn) => { const d = fn(); return () => (typeof d === 'function' ? d() : undefined) },
  slots: {
    register: (spec, Component) => { registered.push({ spec, Component }); return () => {} },
    inject: (slot, factory) => factory()
  },
  get: () => undefined
}
globalThis.styles = { insert: () => () => {} }
globalThis.window = { confirm: () => true }
useReact(React)
apply(ctx)

const panel = registered.find((r) => r.spec.name === 'main')
const icon = registered.find((r) => r.spec.name === 'sidebar.panellist')
const menu = registered.find((r) => r.spec.name === 'sidebar.workspaces.session.menu.item')

globalThis.fetch = async () => ({
  ok: true,
  status: 200,
  json: async () => ({
    generatedAt: 1,
    sessions: [
      { id: 's1', title: '导出验证', cwd: '/w/a', createdAt: 1762000000000, lastPromptAt: 1762100000000, blank: false, turns: 3, steps: 12, bytes: 2048, live: false, archived: false, pinned: false, workspaceId: 'w1', workspaceTitle: '项目 A', tags: ['数仓'], note: '' },
      { id: 's2', title: '', cwd: '/w/b', createdAt: 1762000000000, lastPromptAt: null, blank: true, turns: 0, steps: 0, bytes: 12, live: false, archived: true, pinned: false, workspaceId: null, workspaceTitle: '', tags: [], note: '' }
    ],
    workspaces: [{ id: 'w1', title: '项目 A', sessions: 1, archived: 0, bytes: 2048, lastPromptAt: 1762100000000 }],
    tags: ['数仓'],
    totals: { sessions: 2, bytes: 2060, blank: 1, archived: 1, pinned: 0, workspaces: 1 },
    availability: { projectionCache: true, contentSearch: true }
  })
})

const panelHtml = renderToStaticMarkup(React.createElement(panel.Component))
const iconHtml = renderToStaticMarkup(React.createElement(icon.Component, { size: 16, active: false }))
const menuHtml = renderToStaticMarkup(React.createElement(menu.Component, { sessionId: 's1', displayTitle: '导出验证' }))

process.stdout.write(JSON.stringify({
  slots: registered.map((r) => r.spec.name),
  panelHasTitle: panelHtml.includes('会话管理'),
  panelHasSubtitle: panelHtml.includes('工作区'),
  iconHasSvg: iconHtml.startsWith('<svg'),
  menuHasLabel: menuHtml.includes('导出 Markdown'),
  panelHtml
}, null, 2))
`
)

const out = join(root, 'tests', '.client-entry.built.mjs')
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
  external: ['react', 'react-dom', 'react-dom/server']
})

const { execFileSync } = await import('node:child_process')
const result = JSON.parse(execFileSync(process.execPath, [out], { encoding: 'utf8', cwd: root }))
const panelHtml = result.panelHtml
delete result.panelHtml

console.log(JSON.stringify(result, null, 2))
if (process.env.SHOW_HTML) console.log(panelHtml)
if (!result.slots.includes('main')) throw new Error('没有注册 main 面板')
if (!result.slots.includes('sidebar.panellist')) throw new Error('没有注册侧栏图标')
if (!result.slots.includes('sidebar.workspaces.session.menu.item')) throw new Error('没有注册会话菜单项')
if (!result.panelHasTitle) throw new Error('面板初始渲染缺少标题')
if (!result.iconHasSvg) throw new Error('图标不是 svg')
if (!result.menuHasLabel) throw new Error('菜单项文案缺失')
if (panelHtml.length < 800) throw new Error('面板渲染内容过短')

await rm(entry, { force: true })
await rm(out, { force: true })
console.log('client render smoke ok')
