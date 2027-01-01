// 工具实现（**单一出口**）：wb_* 工具与面板通道都从这里进。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-tools-impl

import { readEntry, searchEntries, escalationFor, resetEscalation, commitEntry, commitWriteSet, moveEntry, moveEntries, mergeEntries, removeAliases, appendText, deleteEntry, restoreEntry, evolutionTimeline, entityIndex, revisionHistory, revisionDetail, exportEvolutionMarkdown, validateWorldbook, listCatalog, buildBrief, workspaceStatus, resolveOrThrow, displayId, fileNameOf } from '../../application/entries/index.mjs'
import { normalizeCategoryId } from '../../domain/entries/index.mjs'
import { exportWorldbook, exportMindmap, exportGraphHtml } from '../../application/export/index.mjs'
import { queryGraph, linkRelation, unlinkRelation, graphStats, recomputeMentions } from '../../application/graph/index.mjs'
import { groupOptions, createGroup, renameGroup, archiveGroupWithEntries, ensureGroupDirsFor, DEFAULT_GROUP } from '../../application/workspace/index.mjs'
import { listSources, checkSource, sourceText, relabelSource, draftWrite, draftRead, draftTargetOf, declareSource, listDeclarations } from '../../application/sources/index.mjs'
import { wbError, CODES } from '../../kernel/index.mjs'
import { actionAllowed } from '../../domain/policy/index.mjs'
import { admit } from '../../application/experts/index.mjs'
import { noteLookupFailure, noteStructuredSuccess } from '../../application/apply/index.mjs'
import { claimTicket, renewTicket, releaseTicket, ticketStatus, adjustTicket } from '../../application/tickets/index.mjs'

function assertFeatureEnabled(context, name) {
  if (!context?.features?.[name]) {
    throw wbError(CODES.FEATURE_DISABLED, `能力「${name}」当前是关闭的。`, {
      hint: '把 features.json 里的对应开关改成 true（或在面板『设置 → 面板设置 → 能力开关 · 本工作区』里打开）。',
      data: { feature: name, features: context?.features ?? null },
    })
  }
}

function requireStrictTicket(context, args, what = '写入') {
  if (args?.__ownerPanel === true) return
  if (context?.config?.strictTickets === true && !String(args?.ticketId ?? '').trim()) {
    throw wbError(CODES.TICKET_REQUIRED, `${what}必须先领取工作票并带上 ticketId（strictTickets=true）。`, {
      hint: '先 wb_ticket{action:"claim", targets:[{sid/name/file, op, fields, baseRev, summary}]} 领票；被占就停并等待，不要先生成正文再重试。',
    })
  }
}
const TICKET_BODY_KEYS = ['markdown', 'text', 'body', 'content', 'markdown_text']
function hasTicketBody(obj) {
  return obj && typeof obj === 'object' && TICKET_BODY_KEYS.some((key) => typeof obj[key] === 'string' && obj[key].trim().length > 0)
}
function resolveTicketFile(context, target = {}) {
  const kind = String(target.kind ?? '').toLowerCase()
  if (kind === 'draft') {
    const info = draftTargetOf(context, target.name ?? null)
    return { file: info.file, row: null, key: info.key, draft: info }
  }
  if (kind === 'group') {
    const gid = String(target.gid ?? context.groupId ?? '*').trim() || '*'
    return { file: `组操作票 ${gid}`, row: null, key: `group:${context.paths?.cwd ?? context.cwd ?? ''}:${gid}`, group: { gid } }
  }
  if (kind === 'manifest') {
    return { file: '来源清单.json', row: null, key: `manifest:${context.paths?.cwd ?? context.cwd ?? ''}`, manifest: true }
  }
  const file = String(target.file ?? '').trim()
  if (file) return { file, row: null }
  try {
    const row = resolveOrThrow(context, { sid: target.sid ?? null, name: target.name ?? null, category: target.category ?? null, subPath: target.subPath ?? null })
    return { file: row.file, row }
  } catch (error) {
    // 新建条目还没有 txt：允许用 name+category 预领票，文件键按与写入相同的命名规则推导。
    if (error?.code === 'NOT_FOUND' && target.name && target.category) {
      const categoryId = normalizeCategoryId(target.category)
      if (categoryId) {
        const fileName = fileNameOf({ categoryId, subPath: Array.isArray(target.subPath) ? target.subPath : [], name: target.name })
        const fileRel = fileName
        return { file: fileRel, row: null }
      }
    }
    throw error
  }
}
function ticketActionHandler(context, args = {}) {
  const action = String(args?.action ?? 'status').trim().toLowerCase()
  const sessionId = String(context.sessionId ?? 'default')
  if (action === 'status') return { ok: true, action, ...ticketStatus({ context, sessionId }) }
  if (action === 'claim') {
    if (hasTicketBody(args)) throw wbError(CODES.INVALID_CONTENT, 'wb_ticket claim 只能带意图，不能带正文（markdown/text 等）。先领票，再生成正文。')
    const rawTargets = Array.isArray(args.targets) ? args.targets : (args.file || args.sid || args.name ? [args] : [])
    if (rawTargets.length === 0) throw wbError(CODES.INVALID_CONTENT, 'claim 需要 targets（至少一个目标）或 file/sid/name。', { hint: 'targets=[{file} 或 {sid} 或 {name,category}, op, fields, baseRev, summary]' })
    if (rawTargets.length > 20) throw wbError(CODES.INVALID_CONTENT, 'claim 一次最多 20 个目标。')
    if (rawTargets.some(hasTicketBody)) throw wbError(CODES.INVALID_CONTENT, 'wb_ticket claim 的 target 不能携带正文（markdown/text 等）；意图摘要请放 summary。')
    const results = []
    for (const raw of rawTargets) {
      if (!raw || typeof raw !== 'object') throw wbError(CODES.INVALID_CONTENT, 'claim 的每个目标必须是对象。')
      const resolved = resolveTicketFile(context, raw)
      const intent = raw.intent && typeof raw.intent === 'object' ? raw.intent : raw
      const claim = claimTicket({
        context,
        key: resolved.key ?? null,
        fileRel: resolved.file,
        sessionId,
        targetName: resolved.row?.name ?? raw.name ?? null,
        intent: intent,
        op: intent.op ?? null,
        fields: Array.isArray(intent.fields) ? intent.fields : [],
        baseRev: intent.baseRev ?? null,
      })
      results.push({ file: resolved.file, sid: resolved.row?.sid ?? null, name: resolved.row?.name ?? raw.name ?? null, ...claim })
    }
    const granted = results.filter((row) => row.granted)
    const queued = results.filter((row) => !row.granted)
    return { ok: true, action, results, granted, queued, note: queued.length ? '被占的目标已进入排队：不要为它们生成正文，也不要重试写工具；等 Host 通知后再继续。' : '已领到票：请按最新内容生成正文，写工具带 ticketId。' }
  }
  const raw = args?.targets?.[0] ?? args ?? {}
  const resolved = resolveTicketFile(context, raw)
  if (action === 'renew') {
    if (!String(args?.progress ?? '').trim()) throw wbError(CODES.INVALID_CONTENT, '续票必须带 progress（进度证明），不能空耗续票。')
    const res = renewTicket({ context, key: resolved.key ?? null, fileRel: resolved.file, sessionId, now: Date.now() })
    if (!res.renewed && res.reason === 'limit') throw wbError(CODES.RENEW_LIMIT, '这张工作票已经续过一次，不能再续。', { data: { file: resolved.file, ticketId: args?.ticketId ?? null } })
    if (!res.renewed && res.reason === 'expired') throw wbError(CODES.TICKET_EXPIRED, '工作票已过期，不能续票。', { data: { file: resolved.file } })
    if (!res.renewed) throw wbError(CODES.TICKET_MISMATCH, '当前会话没有持有这张票，不能续票。', { data: { file: resolved.file } })
    return { ok: true, action, file: resolved.file, ...res }
  }
  if (action === 'release') {
    const res = releaseTicket({ context, key: resolved.key ?? null, fileRel: resolved.file, sessionId, committed: false, reason: String(args?.reason ?? ''), ticketId: args?.ticketId ?? null })
    if (res.mismatch) throw wbError(CODES.TICKET_MISMATCH, `工作票 ${args?.ticketId ?? ''} 与当前持有者不匹配。`, { data: { file: resolved.file } })
    return { ok: true, action, file: resolved.file, ...res }
  }
  if (action === 'adjust') {
    const res = adjustTicket({ context, key: resolved.key ?? null, fileRel: resolved.file, sessionId, ticketId: args?.ticketId ?? null, intent: args?.intent ?? {} })
    if (!res.adjusted && res.reason === 'ticket-mismatch') throw wbError(CODES.TICKET_MISMATCH, '工作票号与持有者不匹配，不能调整意图。', { data: { file: resolved.file } })
    return { ok: true, action, file: resolved.file, ...res }
  }
  throw wbError(CODES.INVALID_CONTENT, `未知的 wb_ticket 动作：${action}`, { hint: '可用：claim / renew / release / adjust / status' })
}
/* ───────────────────────── 读 ───────────────────────── */

const read = (context, args) => readEntry(context, args)
const search = (context, args) => {
  const result = searchEntries(context, args)
  const sessionId = context?.sessionId ?? null
  /**
   * W-13 三级阶梯：content 模式一条都没搜到时，附上 escalation
   * （1 次 → 改写重试；2 次 → 给主表浏览；3 次 → 去看盘上有没有文件）。
   * `escalationFor` 早就写好了，但一直没被调用 —— 未命中只回空 hits，调用方不知道该干嘛。
   */
  if (String(args?.mode ?? 'content') === 'content') {
    if ((result?.total ?? 0) === 0) {
      return { ...result, escalation: escalationFor({ sessionId, query: String(args?.q ?? '') }) }
    }
    /**
     * 命中即清零 —— **清整个会话的阶梯**，不是只清这一条查询。
     * W-13 的语义是"能搜到东西说明词是对的"，所以哪怕这次命中的是另一个词，
     * 下一次真没搜到也该从 level 1（改写重试）重新开始，而不是接着上次的 level 3。
     */
    resetEscalation(sessionId)
  }
  return result
}
const list = (context, args) => listCatalog(context, args)
const sources = (context, args) => {
  const action = String(args?.action ?? 'list')
  if (action === 'check') return checkSource(context, { path: args?.path ?? null })
  if (action === 'text') return sourceText(context, { path: args?.path ?? null, from: args?.from ?? null, to: args?.to ?? null, maxChars: args?.maxChars, fromChar: args?.fromChar ?? 0 })
  if (action === 'declare') return declareSource(context, { path: args?.path ?? null, from: args?.from ?? null, to: args?.to ?? null, origin: args?.origin ?? 'unknown', intent: args?.intent ?? 'unknown', authority: args?.authority ?? 'provisional', scope: args?.scope ?? 'global', note: args?.note ?? '', reason: args?.reason ?? '', target: args?.target ?? null, supersedes: args?.supersedes ?? null })
  if (action === 'declarations') return listDeclarations(context, { path: args?.path ?? null })
  if (action === 'relabel') {
    requireStrictTicket(context, args, '来源 role 修正')
    return withScopedTicket(context, args, manifestTicketKey(context), '来源清单.json', () => relabelSource(context, { path: args?.path ?? null, role: args?.role ?? null, reason: args?.reason ?? '', actor: 'tool:wb_sources' }), '来源 role 修正')
  }
  return listSources(context, { limit: args?.limit, offset: args?.offset })
}
const lineage = (context, args) => {
  const hasTarget = Boolean(args?.sid || args?.name || args?.fileName)
  /**
   * 默认动作 = **时间线**（2.0 wb_evolution 的原始契约，验收 35/46/47 依赖它）：
   *   给 sid            → { entry, timeline, basis }（阶段：萌发 → 扩充 → 定型）
   *   action:"history"  → 修订列表
   *   action:"revision" → 某一版全文（或带 rev）
   *   什么都不给        → 全库时间线
   */
  const action = String(args?.action ?? (args?.rev !== undefined && args?.rev !== null ? 'revision' : hasTarget ? 'timeline' : 'all'))
  if (action === 'entities') return entityIndex(context, { sid: args?.sid, name: args?.name, category: args?.category, subPath: args?.subPath })
  if (action === 'revision') return revisionDetail(context, { sid: args?.sid, fileName: args?.fileName, rev: args?.rev })
  if (action === 'history') return revisionHistory(context, { sid: args?.sid, fileName: args?.fileName, limit: args?.limit })
  /**
   * 带 `out` = 导出演变时间线 Markdown（2.0 的手感，验收 37 依赖它）。
   * 之前这条路径被"默认动作"吞掉了：调用方给了 out 却只拿到一份 JSON 时间线，文件没落地。
   */
  if (args?.out) {
    return exportEvolutionMarkdown(context, {
      out: args.out,
      sid: args?.sid ?? null,
      fileName: args?.fileName ?? null,
      all: args?.all === true || !hasTarget,
    })
  }
  if (action === 'timeline' && hasTarget) return evolutionTimeline(context, args)
  return evolutionTimeline(context, { ...args, all: true })
}

/* ───────────────────────── 写（只写 txt 内容） ───────────────────────── */

/**
 * 并行想法（`wb_write{action:"variant"}`）：
 *   · 带 `variantId` → 推进已有变体状态（draft / adopted / rejected）；
 *   · 不带 → 记一条新变体（不改正文，不动 rev —— 它不是"写终稿"，是"留一个候选"）。
 * 这条分支以前长在 index.js 的 toolWrite 里，矩阵 v2 收进 impl 后必须一起搬过来。
 */
function withScopedTicket(context, args, key, fileRel, fn, what = '操作') {
  const ticketId = args?.ticketId ?? null
  const sessionId = String(context.sessionId ?? 'default')
  const ticket = claimTicket({ context, key, fileRel, sessionId, targetName: fileRel, ticketId })
  if (!ticket.granted && ticket.code === 'TICKET_EXPIRED') throw wbError(CODES.TICKET_EXPIRED, `「${fileRel}」的工作票 ${ticketId} 已过期，不能继续${what}。`, { hint: '重新用 wb_ticket{action:"claim"} 领票后再操作。', data: { file: fileRel, ticketId } })
  if (!ticket.granted && ticket.code === 'TICKET_MISMATCH') throw wbError(CODES.TICKET_MISMATCH, `工作票 ${ticketId} 与本次${what}的目标/会话不匹配。`, { hint: '确认 ticketId 是同一目标刚领到的票（组用 kind:"group",gid；清单用 kind:"manifest"）。', data: { file: fileRel, ticketId } })
  if (!ticket.granted && ticket.code === 'BASELINE_STALE') throw wbError(CODES.BASELINE_STALE, `来源清单在领票后发生变化，不能继续${what}（${ticketId}）。`, { hint: '重新读最新来源清单并重新领票。', data: { file: fileRel, claimedManifestDigest: ticket.claimedManifestDigest ?? null, manifestDigest: ticket.manifestDigest ?? null } })
  if (!ticket.granted) throw wbError(CODES.TICKET_HELD, `「${fileRel}」正在被另一个 agent 操作（${ticket.holder?.sessionId ?? '未知会话'}）。`, { hint: `你已进入排队，第 ${ticket.queuePosition} 位。`, data: { ticket: { file: fileRel, queuePosition: ticket.queuePosition, holder: ticket.holder } } })
  let committed = false
  try {
    const result = fn()
    committed = true
    return result
  } finally {
    releaseTicket({ context, key, fileRel, sessionId, committed, targetName: fileRel, reason: String(args?.reason ?? '') || what, diff: what })
  }
}
const groupTicketKey = (context, gid = null) => `group:${context.paths?.cwd ?? context.cwd ?? ''}:${String(gid ?? '*').trim() || '*'}`
const manifestTicketKey = (context) => `manifest:${context.paths?.cwd ?? context.cwd ?? ''}`
function withEntryTicket(context, row, args, fn, what = '操作') {
  const ticketId = args?.ticketId ?? null
  const sessionId = String(context.sessionId ?? 'default')
  const ticket = claimTicket({ context, fileRel: row.file, sessionId, targetName: row.name, ticketId })
  if (!ticket.granted && ticket.code === 'TICKET_EXPIRED') throw wbError(CODES.TICKET_EXPIRED, `「${row.name}」的工作票 ${ticketId} 已过期，不能继续${what}。`, { hint: '重新用 wb_ticket{action:"claim"} 领票后再操作。', data: { file: row.file, ticketId } })
  if (!ticket.granted && ticket.code === 'TICKET_MISMATCH') throw wbError(CODES.TICKET_MISMATCH, `工作票 ${ticketId} 与当前文件/会话不匹配。`, { hint: '确认 ticketId 是这份文件、这个会话刚领到的票。', data: { file: row.file, ticketId } })
  if (!ticket.granted && ticket.code === 'BASELINE_STALE') throw wbError(CODES.BASELINE_STALE, `来源清单在领票后发生变化，不能继续${what}（${ticketId}）。`, { hint: '重新读最新来源清单并重新领票。', data: { file: row.file, claimedManifestDigest: ticket.claimedManifestDigest ?? null, manifestDigest: ticket.manifestDigest ?? null } })
  if (!ticket.granted) throw wbError(CODES.TICKET_HELD, `「${row.name}」正在被另一个 agent 写入（${ticket.holder?.sessionId ?? '未知会话'}）。`, { hint: `你已进入排队，第 ${ticket.queuePosition} 位。${what}也要等这张票。`, data: { ticket: { file: row.file, queuePosition: ticket.queuePosition, holder: ticket.holder } } })
  let committed = false
  try {
    const result = fn()
    committed = true
    return result
  } finally {
    releaseTicket({ context, fileRel: row.file, sessionId, committed, targetName: row.name, reason: String(args?.reason ?? '') || what, diff: what })
  }
}
function writeVariant(context, args) {
  const status = String(args?.variant?.status ?? args?.status ?? '').trim()
  const legal = ['draft', 'adopted', 'rejected']
  /**
   * 回执必须带 `sid` / `rev`（2026-11-27）：写类工具的回执以前不同构 —— 正常写有 sid/rev，
   * 变体只回 `entryKey`，而没有任何工具吃 entryKey。模型写完变体想知道"这是哪条、现在第几版"
   * 只能再 read 一次，而 read 又要求 sid。这里统一成同一套字段。
   */
  const receiptOf = (entryKey, base) => {
    const entry = entryKey ? context.ports.db.dao.getEntryByKey(context.db, entryKey) : null
    return {
      ...base,
      sid: entry?.sid ?? null,
      displayId: entry ? displayId(entry) : null,
      rev: Number(entry?.current_rev ?? 0),
    }
  }
  if (args?.variantId) {
    if (!legal.includes(status)) {
      throw wbError(CODES.INVALID_CONTENT, `变体状态只能是 ${legal.join(' / ')}，收到：${status || '(空)'}`, {
        hint: 'draft=候选，adopted=已采纳进正文，rejected=已否决。',
      })
    }
    const existing = context.ports.db.dao.listVariants(context.db, { groupId: context.groupId, limit: 2000 }).find((v) => String(v.id) === String(args.variantId))
    if (!existing) throw wbError(CODES.NOT_FOUND, `找不到变体 ${args.variantId}。`, { hint: '用 wb_lineage 看这条条目的变体。' })
    const row = context.ports.db.dao.getEntryByKey(context.db, existing.entry_key)
    if (!row) throw wbError(CODES.NOT_FOUND, `变体 ${args.variantId} 所属条目不存在。`)
    const updated = withEntryTicket(context, row, args, () => context.ports.db.dao.setVariantStatus(context.db, String(args.variantId), status), '推进变体状态')
    if (!updated) throw wbError(CODES.NOT_FOUND, `找不到变体 ${args.variantId}。`, { hint: '用 wb_lineage 看这条条目的变体。' })
    // `updated:true` 让调用方分得清"推进了已有变体"和"新建了一条候选"（W-14 契约）
    return receiptOf(updated.entry_key, { variantId: updated.id, status: updated.status, entryKey: updated.entry_key, updated: true })
  }
  const row = resolveOrThrow(context, { sid: args?.target?.sid ?? args?.sid ?? null, name: args?.target?.name ?? args?.name ?? null, category: args?.target?.category ?? args?.category ?? null, subPath: args?.target?.subPath ?? args?.subPath ?? null })
  const label = String(args?.variant?.label ?? args?.label ?? '').trim()
  const rationale = String(args?.variant?.rationale ?? args?.rationale ?? '').trim()
  if (!label && !rationale) {
    throw wbError(CODES.INVALID_CONTENT, '记变体至少要有 label 或 rationale。', { hint: '例如 {action:"variant", variant:{label:"另一种设定", rationale:"为什么"}}' })
  }
  const at = new Date().toISOString()
  const inserted = withEntryTicket(context, row, args, () => context.ports.db.dao.insertVariant(context.db, {
    entry_key: row.entry_key,
    group_id: context.groupId,
    label: label || '（未命名想法）',
    rationale,
    status: 'draft',
    created_at: at,
  }), '记变体')
  return receiptOf(row.entry_key, {
    variantId: inserted.id,
    entryKey: row.entry_key,
    label: inserted.label,
    status: inserted.status,
    note: '变体只是候选：采纳时把它写进正文，再 {action:"variant", variantId, variant:{status:"adopted"}}。',
  })
}

const write = (context, args) => {
  const action = String(args?.action ?? 'create')
  if (['create', 'update', 'section', 'write-set', 'append'].includes(action)) requireStrictTicket(context, args, '写终稿')
  if (action === 'append') {
    /**
     * `append` 有独立的能力位（面板「能力开关」里就能关）。
     *
     * 为什么单独查一次：`wb_append` 已并入 `wb_write`，而工具级 `feature` 是 `write` ——
     * 只查 write 的话，关掉 append 开关是个**空动作**（用户会以为关了）。这里按 action 再查一次。
     */
    assertFeatureEnabled(context, 'append')
    return appendText(context, args)
  }
  if (action === 'variant') {
    requireStrictTicket(context, args, '记变体')
    return writeVariant(context, args)
  }
  if (action === 'move' || action === 'move-batch' || action === 'merge') {
    throw wbError(CODES.INVALID_CONTENT, `「${action}」不是写内容的动作：它改的是库里的结构。`, {
      hint: '用 wb_move{action:"move"|"move-batch"|"merge"}（维护动作）。',
      data: { movedTo: 'wb_move' },
    })
  }
  /**
   * 工具层的 action 必须映射到 commitEntry 的 mode（2026-11-27 修）：
   *   · action:"section" → mode:"section"（锚点 + 片段），以前没映射，
   *     片段被当成整篇替换，于是报「第一行必须是 # 条目名」——看起来像"分节功能坏了"；
   *   · action:"update"  → mode:"replace"。
   */
  const mode = action === 'section' ? 'section' : 'replace'
  /**
   * 顶层 `sid` / `name` / `category` / `fileName` 也接受（2026-11-27 修）：
   * 文档与回执都写着"带 sid"，但以前只认 `target:{sid}`，直接给顶层 sid 会回
   * 「找不到条目：(未给目标)」—— agent 照着文档调必然踩。
   * `fileName` 是面板通道里 sid 的别名（与 wb_lineage 同一套约定）：以前它只当"有目标"的
   * 哨兵、既不映射进 target 也不进回执，于是面板传来的 fileName 一样报「(未给目标)」（P1-8）。
   */
  const hasTopTarget = Boolean(args?.sid || args?.name || args?.fileName)
  const target = args?.target
    ? { ...args.target, ...(args?.fileName && args.target.fileName === undefined ? { fileName: args?.fileName } : {}) }
    : hasTopTarget
      ? {
          sid: args?.sid ?? args?.fileName ?? null,
          name: args?.name ?? null,
          category: args?.category ?? null,
          subPath: args?.subPath ?? null,
          fileName: args?.fileName ?? null,
        }
      : {}
  if (action === 'write-set') {
    return commitWriteSet(context, {
      target,
      operations: args?.operations ?? [],
      baseRev: args?.baseRev ?? null,
      reason: args?.reason,
      actor: args?.actor ?? {},
      alias: args?.alias ?? null,
      ticketId: args?.ticketId ?? null,
    })
  }
  return commitEntry(context, { ...args, target, action, mode })
}
const draft_write = (context, args) => {
  requireStrictTicket(context, args, '写草稿')
  return draftWrite(context, args)
}
const draft_read = (context, args) => draftRead(context, args)

/* ───────────────────────── 维护（库与 txt 的增删改查/复原） ───────────────────────── */

const move = (context, args) => {
  const action = String(args?.action ?? 'move')
  if (action === 'move') requireStrictTicket(context, args, '移动条目')
  if (action === 'alias') {
    requireStrictTicket(context, args, '删别名')
    return removeAliases(context, args)
  }
  if (action === 'merge') return mergeEntries(context, args)
  if (action === 'move-batch') return moveEntries(context, args)
  if (action === 'move') return moveEntry(context, args)
  throw wbError(CODES.INVALID_CONTENT, '未知的 move 动作：' + action, { hint: '可用：move / move-batch / merge / alias（删别名）' })
}
const remove = (context, args) => {
  requireStrictTicket(context, args, '删除条目')
  return deleteEntry(context, args)
}
const restore = (context, args) => {
  requireStrictTicket(context, args, '恢复条目')
  return restoreEntry(context, args)
}
const groupsCore = (context, args) => {
  {
    const action = String(args?.action ?? 'list').trim()
    const rows = () => context.ports.workspace.listGroupRowsV2(context, { includeArchived: true })
    if (action === 'list') return { groups: rows(), total: rows().length, current: context.groupId }
    if (action === 'create') {
      const name = String(args?.name ?? '').trim()
      const created = context.ports.workspace.createGroupV2(context, { name, dir: args?.dir ?? null })
      return {
        created,
        groups: rows(),
        note: name
          ? '组已建好（注册表 + 目录 + 组库）；要写这一组，请在面板里把会话绑过去（工具不改绑定）。'
          : `没给名字，已自动命名「${created.name}」；注册表、目录与组库都建了。要写这一组，请在面板里绑定。`,
      }
    }
    if (action === 'rename') {
      const gid = String(args?.gid ?? '').trim()
      const name = String(args?.name ?? '').trim()
      if (!gid || !name) throw wbError(CODES.INVALID_CONTENT, '改名要带 gid 与 name。')
      context.ports.workspace.renameGroupV2(context, gid, name)
      return { groups: rows() }
    }
    if (action === 'archive') {
      const gid = String(args?.gid ?? '').trim()
      const reason = String(args?.reason ?? '').trim()
      if (!gid) throw wbError(CODES.INVALID_CONTENT, '归档要带 gid。')
      const archived = context.ports.workspace.archiveGroupV2(context, gid, { reason })
      return { archived, groups: rows(), note: '条目软删（可 wb_restore 恢复），目录与组库保留。' }
    }
    if (action === 'promote') {
      const gid = String(args?.gid ?? '').trim()
      if (!gid) throw wbError(CODES.INVALID_CONTENT, '转正临时组要带 gid。')
      const promoted = context.ports.workspace.promoteGroupV2(context, gid)
      return { promoted, groups: rows(), note: '临时组已转为正式组；文件、目录与产物不变。' }
    }
    throw wbError(CODES.INVALID_CONTENT, '未知的 groups 动作：' + action, { hint: '可用：list / create / rename / archive' })
  }
}

const graph_link = (context, args) => {
  const action = String(args?.action ?? 'link')
  if (action === 'link' || action === 'unlink') requireStrictTicket(context, args, '图谱连线')
  if (action === 'link') return linkRelation(context, args)
  if (action === 'unlink') return unlinkRelation(context, args)
  if (action === 'rebuild-mentions') return recomputeMentions(context, args)
  // 查看（query / stats）不在这里：那是"输出与体检"的一环，统一走 wb_export_graph
  throw wbError(CODES.INVALID_CONTENT, '未知的连线动作：' + action, { hint: '可用：link / unlink / rebuild-mentions。查邻居与统计请用 wb_export_graph{action:"query"|"stats"}。' })
}

const groups = (context, args) => {
  const action = String(args?.action ?? 'list').trim()
  if (action === 'list') return groupsCore(context, args)
  requireStrictTicket(context, args, '组管理')
  const scopeGid = action === 'create' ? '*' : (String(args?.gid ?? '').trim() || '*')
  return withScopedTicket(context, args, groupTicketKey(context, scopeGid), `组操作票 ${scopeGid}`, () => groupsCore(context, args), '组管理')
}
/* ───────────────────────── 生成 ───────────────────────── */

const export_book = (context, args) => {
  requireStrictTicket(context, args, '导出世界书')
  return withScopedTicket(context, args, groupTicketKey(context, context.groupId), `导出 ${context.groupId}`, () => exportWorldbook(context, args), '导出世界书')
}
const export_mindmap = (context, args) => {
  requireStrictTicket(context, args, '导出导图')
  return withScopedTicket(context, args, groupTicketKey(context, context.groupId), `导出 ${context.groupId}`, () => exportMindmap(context, args), '导出导图')
}
const export_graph = (context, args) => {
  const action = String(args?.action ?? 'export')
  if (action === 'query') return queryGraph(context, args)
  if (action === 'stats') return graphStats(context, args)
  if (action === 'export') {
    requireStrictTicket(context, args, '导出图谱')
    return withScopedTicket(context, args, groupTicketKey(context, context.groupId), `导出 ${context.groupId}`, () => exportGraphHtml(context, args), '导出图谱')
  }
  throw wbError(CODES.INVALID_CONTENT, '未知的图谱动作：' + action, { hint: '可用：query / stats / export（建边用 wb_graph_link）。' })
}
const status = (context, args) => workspaceStatus(context)
const brief = (context, args) => buildBrief(context, args)
const validate = (context, args) => validateWorldbook(context, { ...args, depth: args?.depth ?? 1 })

/* ───────────────────────── 表 ───────────────────────── */

/** 新名字 → 实现。**顺序即注册顺序**（读 → 写 → 维护 → 生成）。 */
const TOOL_IMPL = Object.freeze({
  wb_list: list,
  wb_search: search,
  wb_read: read,
  wb_sources: sources,
  wb_lineage: lineage,

  wb_draft_write: draft_write,
  wb_draft_read: draft_read,
  wb_write: write,
  wb_ticket: ticketActionHandler,

  wb_move: move,
  wb_delete: remove,
  wb_restore: restore,
  wb_groups: groups,
  wb_graph_link: graph_link,

  wb_export_book: export_book,
  wb_export_mindmap: export_mindmap,
  wb_export_graph: export_graph,
  wb_brief: brief,
  wb_status: status,
  wb_validate: validate,
})

/**
 * 旧名 → 新名（迁移期兼容）。
 * `wb_graph` 一个旧名拆成两个新工具，所以要按 action 分流。
 */
/** 工具名归一：2.0 的旧名（wb_append / wb_export / …）已在 2.2 摘除，只认主名。 */
function resolveToolCall(tool, args = {}) {
  const name = String(tool ?? '')
  if (Object.prototype.hasOwnProperty.call(TOOL_IMPL, name)) return { tool: name, args }
  throw wbError(CODES.INVALID_CONTENT, `未知工具：${name || '(空)'}`, {
    hint: `可用：${Object.keys(TOOL_IMPL).join(' / ')}`,
    data: { tools: Object.keys(TOOL_IMPL) },
  })
}

/**
 * 参数摊平守卫（P1-9）：有些宿主/模型会把参数包一层 `args` / `payload` / `params` 再递进来，
 * 这时每个字段都读不到，报出来的却是"缺 sid / 缺 reason"——看着像工具坏了。
 * 只在**顶层只有一个包装键、且值是对象**时拒，正常调用与空对象一律放行。
 */
const WRAPPER_KEYS = Object.freeze(['args', 'payload', 'params'])

function assertFlatArgs(args) {
  const keys = Object.keys(args ?? {})
  if (keys.length !== 1 || !WRAPPER_KEYS.includes(keys[0])) return
  const wrapped = args[keys[0]]
  if (!wrapped || typeof wrapped !== 'object' || Array.isArray(wrapped)) return
  throw wbError(CODES.INVALID_CONTENT, '工具参数要平铺在顶层，不要包一层 args/payload/params。', {
    hint: '例如 wb_read{sid:"00-01-ABC-XXXXXX", detail:"full"}：把包装里的字段直接放到顶层。',
    data: { received: keys },
  })
}

/**
 * **唯一调用点**：工具注册（index.js）与面板通道都走这里。
 * `exec` 存在时把 actor / sessionId 注入（禁止事项 15：不许来自入参）。
 */
export async function invokeTool(context, tool, args = {}, exec = null, { role = null, tier = null } = {}) {
  assertFlatArgs(args)
  const resolved = resolveToolCall(tool, args)
  if (!actionAllowed(resolved.tool, resolved.args, { role, tier })) {
    throw wbError(CODES.EXPERT_UNAVAILABLE, `当前角色不允许执行 ${resolved.tool} 的动作。`, {
      hint: '请由父代理或人工执行该动作；专家角色只允许自己的只读/职责范围。',
      data: { tool: resolved.tool, action: String(resolved.args?.action ?? ''), role },
    })
  }
  const handler = TOOL_IMPL[resolved.tool]
  const sessionId = exec?.agent?.session?.header?.id ?? null
  const actor = sessionId ? { actor: 'agent', sessionId } : {}
  const payload = actor.actor ? { ...resolved.args, actor: { ...(resolved.args.actor ?? {}), ...actor } } : resolved.args

  /**
   * 代理层门禁（2026-12-01）。
   *
   * **只对 agent 生效**：面板与脚本是人在操作，没有"传参失败→自我修正"这回事，
   * 而且面板的 read 动作本来就按 fileName 走，一律拦会把面板打死。
   *
   * 判据只盯一件事：**不传参、直接读本地文件**（绝对路径 / 受管目录 / grep 形状 / 整读）。
   * 命中且本会话还没有钥匙 → NEEDS_KEY（回执里写明怎么挣钥匙）；
   * 命中但有钥匙 → 放行，并留一条 UNLOCK_USED 痕迹。
   *
   * 2026-12-02：具体判据与"留痕/记钥匙用量"都收进 **准入中枢**（guard-hub），
   * 这里只发一次 `admit()` —— 以后增加守卫族，不改这个调用点。
   */
  const bypass = admit(context, { tool: resolved.tool, args: resolved.args, sessionId })

  // 面板/人工动作没有 agent exec：不是 agent 写，跳过 claim-first 必填票（内部仍按原逻辑自动领票/加锁）。
  if (!sessionId) return handler(context, { ...payload, __ownerPanel: true })

  /**
   * 失败计数只数**传参查询**（2026-12-01）：
   * 绕过型调用即使失败也不计数 —— 否则连点两次门禁就能自己把钥匙换出来，门禁等于没有。
   */
  try {
    const data = await handler(context, payload)
    if (!bypass.verdict.bypass) noteStructuredSuccess(context)
    return data
  } catch (error) {
    if (!bypass.verdict.bypass) noteLookupFailure(context, { tool: resolved.tool, action: resolved.args?.action ?? null, error })
    throw error
  }
}
