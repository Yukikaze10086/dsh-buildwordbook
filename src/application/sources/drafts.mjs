// 草稿流转（`wb_draft_write` / `wb_draft_read`）：工作流 B 的"细碎临时文件"。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-core-drafts
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

import { wbError, CODES } from '../../kernel/index.mjs'
import { relPath } from '../workspace/index.mjs'
import { assertInside } from '../../domain/entries/index.mjs'
import { extractSpans, draftIndex } from './two-phase.mjs'
import { claimTicket, releaseTicket } from '../tickets/index.mjs'

const DRAFT_DIR = '拆解'
const MAX_DRAFT_BYTES = 512 * 1024

function filePortOf(context) {
  const port = context?.ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  return port
}

function draftRoot(context) {
  return filePortOf(context).join(context.dirs.tempDocs, DRAFT_DIR)
}

function safeDraftName(raw) {
  const text = String(raw ?? '').trim()
  if (!text) throw wbError(CODES.INVALID_CONTENT, '草稿要带 name。', { hint: '例如 {"name":"示例稿-人物"}' })
  const base = text
    .replace(/[\\/]+/g, '-')
    .replace(/[:*?"<>|]+/g, '-')
    .replace(/\.+/g, '.')
    .replace(/^\.+/, '')
    .slice(0, 80)
  if (!base) throw wbError(CODES.INVALID_NAME, '草稿名不合法。', { hint: '不要用纯符号/纯点号做名字。' })
  return base.toLowerCase().endsWith('.md') ? base : `${base}.md`
}

export function draftTargetOf(context, name = null) {
  const root = draftRoot(context)
  const fileName = safeDraftName(name)
  const abs = filePortOf(context).join(root, fileName)
  return { key: String(abs).split(filePortOf(context).sep).join('/'), file: relPath(context, abs), abs, fileName }
}

export function draftWrite(context, { name = null, text = '', mode = 'create', reason = '', ticketId = null } = {}) {
  const content = String(text ?? '')
  if (!content.trim()) throw wbError(CODES.INVALID_CONTENT, '草稿内容不能为空。')
  const bytes = Buffer.byteLength(content, 'utf8')
  if (bytes > MAX_DRAFT_BYTES) {
    throw wbError(CODES.INVALID_CONTENT, `单份草稿超过 ${Math.round(MAX_DRAFT_BYTES / 1024)}KB，请拆成几份。`, {
      hint: '草稿是"细碎临时文件"：一条/一段一份最好，太大反而失去拆解的意义。',
      data: { bytes, limit: MAX_DRAFT_BYTES },
    })
  }
  const root = draftRoot(context)
  const fileName = safeDraftName(name)
  const abs = assertInside(root, fileName, filePortOf(context))
  const existed = filePortOf(context).exists(abs)
  filePortOf(context).mkdirp(root)
  if (existed && mode === 'create') {
    throw wbError(CODES.INVALID_CONTENT, `草稿已存在：${fileName}`, {
      hint: '换一个名字，或用 mode:"append" 续写、mode:"replace" 覆盖。',
      data: { file: relPath(context, abs) },
    })
  }
  // D5.5：append 必须按「已有大小 + 换行 + 本次字节」检查累计上限，不能只看本次。
  if (mode === 'append' && existed) {
    const existingBytes = filePortOf(context).stat(abs).size
    const addedBytes = 1 + bytes
    const totalBytes = existingBytes + addedBytes
    if (totalBytes > MAX_DRAFT_BYTES) {
      throw wbError(CODES.INVALID_CONTENT, `追加后草稿会超过 ${Math.round(MAX_DRAFT_BYTES / 1024)}KB，请拆成几份。`, {
        hint: '草稿是"细碎临时文件"：一条/一段一份最好；本次未写入。',
        data: { bytes: totalBytes, existingBytes, addedBytes, limit: MAX_DRAFT_BYTES },
      })
    }
  }
  const draftSession = String(context.sessionId ?? 'default')
  const draftKey = String(abs).split(filePortOf(context).sep).join('/')
  const draftTicket = claimTicket({ context, key: draftKey, fileRel: relPath(context, abs), sessionId: draftSession, targetName: fileName, ticketId, intent: { op: 'draft-write', fields: ['草稿'], summary: `${mode} 草稿 ${fileName}` } })
  if (!draftTicket.granted && draftTicket.code === 'TICKET_EXPIRED') {
    throw wbError(CODES.TICKET_EXPIRED, `草稿「${fileName}」的工作票 ${ticketId} 已过期，不能继续写。`, { hint: '重新用 wb_ticket{action:"claim"} 领票后再写草稿。', data: { file: relPath(context, abs), ticketId } })
  }
  if (!draftTicket.granted && draftTicket.code === 'TICKET_MISMATCH') {
    throw wbError(CODES.TICKET_MISMATCH, `工作票 ${ticketId} 与这份草稿/当前会话不匹配。`, { hint: '确认 ticketId 是这份草稿刚领到的票。', data: { file: relPath(context, abs), ticketId } })
  }
  if (!draftTicket.granted && draftTicket.code === 'BASELINE_STALE') {
    throw wbError(CODES.BASELINE_STALE, `来源清单在领票后发生变化，不能继续写草稿「${fileName}」。`, { hint: '重新读最新来源清单并重新领票。', data: { file: relPath(context, abs), claimedManifestDigest: draftTicket.claimedManifestDigest ?? null, manifestDigest: draftTicket.manifestDigest ?? null } })
  }
  if (!draftTicket.granted) {
    throw wbError(CODES.TICKET_HELD, `草稿「${fileName}」正在被另一个 agent 写入（${draftTicket.holder?.sessionId ?? '未知会话'}）。`, { hint: `你已进入排队，第 ${draftTicket.queuePosition} 位。`, data: { ticket: { file: relPath(context, abs), queuePosition: draftTicket.queuePosition, holder: draftTicket.holder } } })
  }
  let draftCommitted = false
  try {
    if (mode === 'append' && existed) filePortOf(context).appendFileSync(abs, `\n${content}`, 'utf8')
    else filePortOf(context).writeText(abs, content)

    const spans = extractSpans(filePortOf(context).readText(abs), { mode: 'draft' })
    draftCommitted = true
    return {
    file: relPath(context, abs),
    name: filePortOf(context).basename(fileName, '.md'),
    bytes,
    mode: existed ? mode : 'create',
    existed,
    spans: spans.length,
    reason: String(reason ?? '') || null,
    next:
      spans.length === 0
        ? '草稿里没认出「来源路径#行区间」。写条目时这段来源会被判成"没拆过"而拒写——补上形如 大肥鱼仓库/<组>/投递/xxx.txt#12-40 的行。'
        : `覆盖 ${spans.length} 段来源；聚合阶段用 wb_draft_read{entity:"…"} 只读该实体碎片。`,
    }
  } finally {
    releaseTicket({ context, key: draftKey, fileRel: relPath(context, abs), sessionId: draftSession, committed: draftCommitted, targetName: fileName, reason, diff: `${mode} ${fileName}` })
  }
}

export function draftRead(context, { name = null, entity = null, maxChars = 6000, range = null } = {}) {
  const root = draftRoot(context)

  if (entity && !name) {
    const keyword = String(entity).trim()
    if (!keyword) throw wbError(CODES.INVALID_CONTENT, 'entity 不能为空。')
    const { drafts } = draftIndex(context)
    const hits = drafts.filter((draft) => draft.name.includes(keyword) || draft.file.includes(keyword))
    if (hits.length === 0) {
      throw wbError(CODES.NOT_FOUND, `没有和「${keyword}」相关的拆解草稿。`, {
        hint: '先 wb_draft_write 把该实体的来源拆开；或 wb_draft_read（不带 name/entity）看现有草稿名。',
        data: { drafts: drafts.map((d) => d.name).slice(0, 30) },
      })
    }
    const limit = Math.max(200, Math.min(60000, Number(maxChars) || 6000))
    let budget = limit
    const parts = []
    for (const draft of hits) {
      const abs = filePortOf(context).join(context.cwd, draft.file.split('/').join(filePortOf(context).sep))
      let text = ''
      try {
        text = filePortOf(context).readText(abs)
      } catch {
        continue
      }
      const slice = text.length > budget ? text.slice(0, Math.max(0, budget)) : text
      budget -= slice.length
      parts.push({
        name: draft.name,
        file: draft.file,
        chars: text.length,
        spans: draft.spans.length,
        text: slice,
        truncated: slice.length < text.length,
      })
      if (budget <= 0) break
    }
    const totalChars = parts.reduce((sum, p) => sum + p.chars, 0)
    return {
      entity: keyword,
      drafts: parts,
      total: parts.length,
      totalChars,
      truncated: parts.some((p) => p.truncated),
      next: `这就是「${keyword}」的全部拆解碎片（${parts.length} 份 / ${totalChars} 字）；照着它聚合写条目，不必再读原始语料。`,
    }
  }
  const listOf = () => {
    if (!filePortOf(context).exists(root)) return []
    return filePortOf(context).listNames(root)
      .filter((file) => file.toLowerCase().endsWith('.md'))
      .map((file) => {
        const abs = filePortOf(context).join(root, file)
        const stat = filePortOf(context).stat(abs)
        return {
          name: filePortOf(context).basename(file, '.md'),
          file: relPath(context, abs),
          bytes: stat.size,
          at: new Date(stat.mtimeMs).toISOString(),
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'zh'))
  }

  if (!name) {
    const files = listOf()
    return {
      files,
      total: files.length,
      next: files.length === 0 ? '还没有拆解草稿：先用 wb_draft_write 把语料拆成一份份草稿。' : '按 name 读其中一份：wb_draft_read{name:"…"}',
    }
  }

  const fileName = safeDraftName(name)
  const abs = assertInside(root, fileName, filePortOf(context))
  if (!filePortOf(context).exists(abs)) {
    throw wbError(CODES.NOT_FOUND, `找不到这份草稿：${fileName}`, {
      hint: '先 wb_draft_read（不带 name）看有哪些。',
      data: { candidates: listOf().map((item) => item.name).slice(0, 20) },
    })
  }
  const raw = filePortOf(context).readText(abs)
  const lines = raw.split('\n')
  let startLine = 1
  let endLine = lines.length
  if (range && /^\d+\s*-\s*\d+$/.test(String(range))) {
    const [from, to] = String(range).split('-').map((n) => Number(n.trim()))
    startLine = Math.max(1, from)
    endLine = Math.min(lines.length, Math.max(startLine, to))
  }
  const slice = lines.slice(startLine - 1, endLine).join('\n')
  const limit = Math.max(200, Math.min(60000, Number(maxChars) || 6000))
  const clipped = slice.length > limit
  return {
    name: filePortOf(context).basename(fileName, '.md'),
    file: relPath(context, abs),
    chars: raw.length,
    bytes: Buffer.byteLength(raw, 'utf8'),
    range: `${startLine}-${endLine}`,
    text: clipped ? slice.slice(0, limit) : slice,
    truncated: clipped,
    nextRange: clipped ? `${startLine + slice.slice(0, limit).split('\n').length - 1}-${endLine}` : null,
  }
}
