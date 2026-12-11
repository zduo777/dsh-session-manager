/**
 * 把一条会话日志渲染成可读的 Markdown。
 *
 * 目标不是逐字节还原，而是「归档后还能看懂」：用户说了什么、模型答了什么、
 * 调了哪些工具、结果是什么。系统提示词、步进标记、hook 记录默认不写入。
 */

const TOOL_ARGS_LIMIT = 800
const TOOL_RESULT_LIMIT = 1200
const REASONING_LIMIT = 600

/** 截断长文本并标注省略量。 */
export function truncate(text, limit) {
  if (typeof text !== 'string') return ''
  if (text.length <= limit) return text
  return `${text.slice(0, limit)}\n…（省略 ${text.length - limit} 字）`
}

/** 取出事件里承载内容的块数组。 */
export function contentBlocksOf(data) {
  const blocks = data?.message?.content ?? data?.content
  return Array.isArray(blocks) ? blocks : []
}

/** 把内容块里的纯文本拼起来。 */
export function textOf(blocks) {
  if (!Array.isArray(blocks)) return ''
  const parts = []
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    else if (block.type === 'reasoning' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.filter(Boolean).join('\n\n').trim()
}

/**
 * 清洗用户消息：去掉每轮注入的运行时上下文与系统提醒。
 *
 * 这些内容是 Harness 写给模型的环境说明，归档时没有价值，还会把真正的
 * 对话挤到几屏之后。
 */
export function cleanUserText(text) {
  if (typeof text !== 'string') return ''
  let out = text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '')
    .replace(/<openviking-context>[\s\S]*?<\/openviking-context>/gi, '')
  const trimmed = out.trim()
  if (!trimmed) return ''
  if (/^Current runtime context\./.test(trimmed)) return ''
  if (/^<[a-z][a-z-]*[\s>]/i.test(trimmed) && !/^<details/i.test(trimmed)) return ''
  return trimmed
}

/** 工具调用参数尽量压成一行两行，避免整页都是 JSON。 */
export function summarizeArguments(args) {
  if (typeof args !== 'string') return ''
  const trimmed = args.trim()
  if (!trimmed) return ''
  try {
    const parsed = JSON.parse(trimmed)
    if (parsed && typeof parsed === 'object') {
      const interesting = ['command', 'description', 'file_path', 'path', 'query', 'url', 'prompt']
      const picked = {}
      for (const key of interesting) {
        if (typeof parsed[key] === 'string' && parsed[key].trim()) picked[key] = parsed[key]
      }
      if (Object.keys(picked).length > 0) return JSON.stringify(picked, null, 2)
    }
  } catch {
    /* 不是 JSON 就原样给 */
  }
  return truncate(trimmed, TOOL_ARGS_LIMIT)
}

/** 文件名里的标题片段：去掉路径分隔符和不可用字符。 */
export function slugTitle(title, fallback) {
  const base = String(title || fallback || 'untitled')
    .replace(/[\\/:*?"<>|\n\r\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const clipped = base.slice(0, 60).trim() || 'untitled'
  return clipped.replace(/ /g, '-')
}

/** 导出文件名：日期在前，便于按时间排序。 */
export function exportFileName(title, createdAt, id) {
  const date = new Date(Number.isFinite(createdAt) ? createdAt : Date.now())
  const stamp = Number.isNaN(date.getTime())
    ? '未知日期'
    : `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`
  return `${stamp}-${slugTitle(title, id)}.md`
}

const formatTime = (value) => {
  if (!Number.isFinite(value)) return '未知'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '未知'
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 渲染一条会话。
 * @param {object} input
 * @param {object} input.session 会话 header
 * @param {Array} input.events 事件数组（升序）
 * @param {object} [input.meta] 标签与备注
 * @param {string} [input.workspaceTitle]
 * @param {string} [input.title]
 * @param {boolean} [input.includeSystem] 是否包含系统提示词
 */
export function renderSessionMarkdown({ session, events, meta, workspaceTitle, title, includeSystem = false }) {
  const resolvedTitle = title || '未命名会话'
  const lines = [`# ${resolvedTitle}`, '']
  const facts = []
  if (workspaceTitle) facts.push(`- 工作区：${workspaceTitle}`)
  if (session?.cwd) facts.push(`- 目录：\`${session.cwd}\``)
  facts.push(`- 创建时间：${formatTime(session?.createdAt)}`)
  facts.push(`- 会话 ID：\`${session?.id ?? ''}\``)
  if (meta?.tags?.length) facts.push(`- 标签：${meta.tags.join('、')}`)
  if (meta?.note) facts.push(`- 备注：${meta.note.replace(/\n/g, ' ')}`)
  lines.push(...facts, '')

  const hasText = (value) => typeof value === 'string' && value.trim() !== ''
  let wrote = false

  for (const event of Array.isArray(events) ? events : []) {
    const type = event?.type
    const data = event?.data ?? {}

    if (type === 'turn/start') {
      if (wrote) lines.push('---', '')
      wrote = false
      continue
    }

    if (type === 'user/message') {
      // 只保留真人输入：运行时上下文、技能目录、插件注入都以别的 source kind 出现。
      const kind = data.source?.kind
      if (kind !== undefined && kind !== 'user') continue
      const text = cleanUserText(textOf(contentBlocksOf(data)))
      if (!hasText(text)) continue
      lines.push('## 用户', '', text, '')
      wrote = true
      continue
    }

    if (type === 'system/message') {
      if (!includeSystem) continue
      const text = textOf(contentBlocksOf(data))
      if (!hasText(text)) continue
      lines.push('## 系统', '', truncate(text, 2000), '')
      continue
    }

    if (type === 'assistant/message') {
      const blocks = contentBlocksOf(data)
      const text = blocks
        .filter((block) => block?.type === 'text' && hasText(block.text))
        .map((block) => block.text)
        .join('\n\n')
        .trim()
      const reasoning = blocks
        .filter((block) => block?.type === 'reasoning' && hasText(block.text))
        .map((block) => block.text)
        .join('\n\n')
        .trim()
      if (hasText(reasoning)) {
        lines.push('<details><summary>思考</summary>', '', truncate(reasoning, REASONING_LIMIT), '', '</details>', '')
      }
      if (hasText(text)) {
        lines.push('## 助手', '', text, '')
        wrote = true
      }
      continue
    }

    if (type === 'tool/call') {
      const name = typeof data.name === 'string' ? data.name : '未知工具'
      const args = summarizeArguments(data.arguments)
      lines.push(`> 调用工具 \`${name}\``, '')
      if (args) lines.push('```json', args, '```', '')
      continue
    }

    if (type === 'tool/result') {
      const text = textOf(contentBlocksOf(data))
      if (!hasText(text)) continue
      lines.push('> 工具结果', '', '```text', truncate(text, TOOL_RESULT_LIMIT), '```', '')
      continue
    }
  }

  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`
}
