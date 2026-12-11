/**
 * 构建产物冒烟：在隔离沙箱里执行 lib/client.js，模拟 DSH 的模块加载器。
 *
 * 这一步验证的是「真正会被下发给浏览器的那个文件」，而不是 src 源码：
 *  - __ModuleLoader__.load 的 id 与包名一致
 *  - factory(require('react')) 能拿到 apply / inject
 *  - apply 注册了三个槽位，面板能渲染
 *  - 在函数作用域里执行（模拟打包器把脚本包一层）也能加载
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const require = createRequire(import.meta.url)
const source = readFileSync(join(root, 'lib', 'client.js'), 'utf8')

const loaded = []
const sandboxWindow = {
  __ModuleLoader__: {
    load(entry) {
      loaded.push(entry)
    }
  },
  confirm: () => true
}
const sandbox = {
  window: sandboxWindow,
  document: {
    head: { appendChild() {} },
    body: { appendChild() {}, dispatchEvent() {} },
    getElementById: () => null,
    createElement: () => ({ remove() {} })
  },
  Blob: class {},
  URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
  setTimeout,
  clearTimeout,
  console
}

const run = (code, scope) => {
  const names = Object.keys(scope)
  const fn = new Function(...names, code)
  fn(...names.map((name) => scope[name]))
}

// 关键：像打包器一样把脚本放进函数作用域，验证不依赖顶层 var 暴露到 window。
run(source, sandbox)
if (loaded.length !== 1) throw new Error(`应注册 1 个模块，实际 ${loaded.length}`)
const entry = loaded[0]
const expectedId = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name
if (entry.id !== expectedId) throw new Error(`模块 id 不对：${entry.id}`)

const exported = entry.factory((name) => {
  if (name === 'react') return React
  throw new Error(`未预期的 require：${name}`)
})
if (typeof exported.apply !== 'function') throw new Error('factory 没有返回 apply')
if (!Array.isArray(exported.inject) || !exported.inject.includes('slots')) {
  throw new Error(`客户端 inject 必须声明 slots，实际 ${JSON.stringify(exported.inject)}`)
}

const registered = []
const ctx = {
  effect: (fn) => {
    const dispose = fn()
    return () => (typeof dispose === 'function' ? dispose() : undefined)
  },
  slots: {
    register: (spec, Component) => {
      registered.push({ spec, Component })
      return () => {}
    },
    inject: (slot, factory) => factory()
  },
  get: () => undefined
}
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ sessions: [], workspaces: [], tags: [], totals: { sessions: 0, bytes: 0, blank: 0, archived: 0, workspaces: 0 }, availability: {} }) })
exported.apply(ctx)

const names = registered.map((item) => item.spec.name)
for (const expected of ['main', 'sidebar.panellist', 'sidebar.workspaces.session.menu.item']) {
  if (!names.includes(expected)) throw new Error(`缺少槽位注册：${expected}`)
}

const panel = registered.find((item) => item.spec.name === 'main').Component
const html = renderToStaticMarkup(React.createElement(panel))
if (!html.includes('会话管理')) throw new Error('面板渲染缺少标题')
if (!html.includes('sm-root')) throw new Error('面板根节点不对')

console.log(
  JSON.stringify(
    { moduleId: entry.id, slots: names, inject: exported.inject, panelHtmlLength: html.length },
    null,
    2
  )
)
console.log('bundle smoke ok')
