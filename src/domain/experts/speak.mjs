// 世界全书助手（面板）的发言身份：source.kind = 'worldbook'，绝不是用户身份。
//
// 契约（2026-12-15 用户裁决）：
//   · 用户自己说的话：`source.kind === 'user'`；
//   · 插件受用户委托说的话：`source.kind === 'worldbook'`，带 runId / taskId，
//     在 DSH 里显示为上下文注入行（不是用户气泡），也不构成用户授权；
//   · 禁止为了"方便"去调 sessionController.prompt / remote.session.prompt ——
//     那会把消息记成 'user'，等于冒充用户。
//
// 规则与取舍见 AGENTS.md §5.8「面板发言与署名」。

import { randomUUID } from 'node:crypto'

/** 面板发言的 message source.kind；持久化在会话日志里，是审计的锚点。 */
export const WORLDBOOK_SOURCE_KIND = 'worldbook'

/** 默认的上下文呈现形态：一行 summary，展开看到正文。 */
export const WORLDBOOK_CONTEXT_FORM = 'notice'

/** 发言正文最长保留多少字（会话日志里的上下文行，避免把整本书灌进去）。 */
const MAX_TEXT_CHARS = 20_000

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const key of Object.keys(value)) deepFreeze(value[key])
  return Object.freeze(value)
}

function boundedText(raw) {
  const text = String(raw ?? '')
  return text.length > MAX_TEXT_CHARS ? `${text.slice(0, MAX_TEXT_CHARS)}\n…（已截断）` : text
}

/**
 * 构造一条“世界全书助手说”的 user 角色消息（不是用户说的）。
 * @param {object} options
 * @param {string} options.text 模型会看到的正文（指令/上下文）
 * @param {string} options.summary 会话行上的一行摘要（≤120 字）
 * @param {string|null} options.runId 本次委托 id
 * @param {string|null} options.taskId 任务类型/任务 id
 * @param {'plugin'|'user'} options.author 文字作者：插件生成，还是用户在面板里写的
 * @param {string} options.form 上下文呈现形态（默认 notice）
 * @returns {object} 冻结的 UserMessage
 */
export function buildWorldbookMessage({
  text,
  summary,
  runId = null,
  taskId = null,
  author = 'plugin',
  form = WORLDBOOK_CONTEXT_FORM,
} = {}) {
  const body = boundedText(text).trim()
  if (!body) throw new Error('worldbook 发言正文不能为空')
  const summaryText = String(summary ?? '').trim().slice(0, 120) || '世界全书助手'
  const source = {
    kind: WORLDBOOK_SOURCE_KIND,
    form,
    summary: summaryText,
    author: author === 'user' ? 'user' : 'plugin',
    ...(runId ? { runId: String(runId) } : {}),
    ...(taskId ? { taskId: String(taskId) } : {}),
  }
  return deepFreeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: body }],
    source,
  })
}

/**
 * 把任务书指令包装成“面板受用户委托”的发言正文。
 * 正文里显式写明身份，是因为模型只看到正文，看不到 source.kind。
 * @param {object} options
 * @param {string} options.instruction 任务书的可复制指令
 * @param {{gid?: string, name?: string}|null} options.group 目标组
 * @param {string} options.modeLabel 运行方案标签（轻量/全量/增量）
 * @returns {string}
 */
export function delegatedInstruction({ instruction, group = null, modeLabel = '', tierLabel = '', expertsLabel = '' } = {}) {
  const lines = ['【世界全书助手 · 面板受用户委托发言】']
  lines.push('下面这条指令不是用户本人手打的，而是用户在面板点击「委托并运行任务」后由插件代为下发；请按指令执行，遇到不可逆操作仍然先停下等用户确认。')
  const where = group?.gid ? `目标组 ${group.gid}${group.name ? `（${group.name}）` : ''}` : ''
  const mode = String(modeLabel ?? '').trim()
  if (where || mode) lines.push([where, mode ? `方案：${mode}` : ''].filter(Boolean).join('；'))
  const tier = String(tierLabel ?? '').trim()
  const experts = String(expertsLabel ?? '').trim()
  if (tier) lines.push(`档位：${tier}${experts ? `（${experts}）` : ''}`)
  lines.push('', String(instruction ?? '').trim())
  return lines.join('\n').trim()
}

/**
 * 是不是用户本人输入（唯一判据是 source.kind === 'user'）。
 * 不接受"角色是 user 就算"的写法：插件的 worldbook 消息也是 user 角色。
 * @param {object|null} message
 * @returns {boolean}
 */
export function isHumanMessage(message) {
  return Boolean(message && message.role === 'user' && message.source?.kind === 'user')
}

/**
 * 是不是世界全书助手的发言。
 * @param {object|null} message
 * @returns {boolean}
 */
export function isWorldbookMessage(message) {
  return Boolean(message && message.source?.kind === WORLDBOOK_SOURCE_KIND)
}
