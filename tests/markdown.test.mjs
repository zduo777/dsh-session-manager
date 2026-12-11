import assert from 'node:assert/strict'
import test from 'node:test'

import { exportFileName, renderSessionMarkdown, slugTitle, summarizeArguments } from '../dsh/markdown.js'

const session = {
  id: 'session-1',
  createdAt: Date.UTC(2026, 10, 6, 2, 30),
  cwd: '/tmp/demo'
}

const events = [
  { type: 'session', seq: 0, data: {} },
  { type: 'turn/start', seq: 1, data: { turn: 1 } },
  {
    type: 'user/message',
    seq: 2,
    data: { content: [{ type: 'text', text: '帮我看看这个表为什么是空的' }] }
  },
  {
    type: 'assistant/message',
    seq: 3,
    data: {
      message: {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: '先确认分区' },
          { type: 'text', text: '我先查一下分区。' },
          { type: 'tool-call', name: 'bash', arguments: '{"command":"ls"}' }
        ]
      }
    }
  },
  {
    type: 'tool/call',
    seq: 4,
    data: { name: 'bash', arguments: '{"command":"ls -la","description":"列目录"}' }
  },
  {
    type: 'tool/result',
    seq: 5,
    data: { message: { role: 'tool', content: [{ type: 'text', text: 'total 0' }] } }
  },
  { type: 'turn/end', seq: 6, data: { turn: 1 } },
  { type: 'turn/start', seq: 7, data: { turn: 2 } },
  {
    type: 'user/message',
    seq: 8,
    data: { content: [{ type: 'text', text: '那换个口径呢？' }] }
  }
]

test('渲染 Markdown：用户、助手、工具、思考、轮次分隔', () => {
  const markdown = renderSessionMarkdown({
    session,
    events,
    title: '空表排查',
    workspaceTitle: '数仓',
    meta: { tags: ['数仓', '排查'], note: '结论：分区没跑' }
  })
  assert.match(markdown, /^# 空表排查/m)
  assert.match(markdown, /- 工作区：数仓/)
  assert.match(markdown, /- 标签：数仓、排查/)
  assert.match(markdown, /- 备注：结论：分区没跑/)
  assert.match(markdown, /## 用户\n\n帮我看看这个表为什么是空的/)
  assert.match(markdown, /<details><summary>思考<\/summary>/)
  assert.match(markdown, /## 助手\n\n我先查一下分区。/)
  assert.match(markdown, /调用工具 `bash`/)
  assert.match(markdown, /"command": "ls -la"/)
  assert.match(markdown, /工具结果/)
  assert.match(markdown, /total 0/)
  assert.match(markdown, /---\n\n## 用户\n\n那换个口径呢？/)
  assert.doesNotMatch(markdown, /系统/)
})

test('默认不导出系统提示词', () => {
  const withSystem = [
    ...events,
    { type: 'system/message', seq: 9, data: { message: { role: 'system', content: [{ type: 'text', text: '你是一个助手' }] } } }
  ]
  assert.doesNotMatch(renderSessionMarkdown({ session, events: withSystem }), /你是一个助手/)
  assert.match(renderSessionMarkdown({ session, events: withSystem, includeSystem: true }), /你是一个助手/)
})

test('工具参数只保留关键字段', () => {
  const summary = summarizeArguments('{"command":"ls","description":"列目录","extra":"噪声"}')
  assert.match(summary, /"command": "ls"/)
  assert.match(summary, /"description": "列目录"/)
  assert.doesNotMatch(summary, /噪声/)
})

test('文件名用日期 + 标题，非法字符被替换', () => {
  assert.equal(slugTitle('a/b:c*d', 'x'), 'a-b-c-d')
  const name = exportFileName('空表/排查', Date.UTC(2026, 10, 6), 'session-1')
  assert.equal(name, '20261106-空表-排查.md')
})

test('用户消息清洗：去掉运行时上下文与系统提醒', async () => {
  const { cleanUserText } = await import('../dsh/markdown.js')
  assert.equal(cleanUserText('正常的问题'), '正常的问题')
  assert.equal(
    cleanUserText('<system-reminder>规则一大堆</system-reminder>真正的问题'),
    '真正的问题'
  )
  assert.equal(cleanUserText('Current runtime context. This snapshot...'), '')
  assert.equal(cleanUserText('<system-reminder>只剩提醒</system-reminder>'), '')
})
