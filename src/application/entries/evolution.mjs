// 演变时间线（施工 §9.8）：revisions + variants + source_events 三表。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-core-evolution
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

import { resolveOrThrow } from './resolve.mjs'
import { displayId } from './identity.mjs'
import { wbError, CODES } from '../../kernel/index.mjs'
import { relPath } from '../workspace/index.mjs'
import { assertOutDir } from '../export/index.mjs'

function daoOf(context) {
  const dao = context?.ports?.db?.dao ?? null
  if (!dao) throw new Error('缺少数据库端口（context.ports.db.dao）。')
  return dao
}

const KIND_LABEL = { user: '用户输入', ai: 'AI 输出', file: '文件', session: '会话' }

function stageOf(index, total) {
  if (index === 0) return '萌发'
  if (index === total - 1) return '定型'
  return '扩充'
}

/** MOD-01 实体索引只读视图：稳定锚点 + 别名元数据 + 同名消歧候选；只读，不改 canon。 */
export function entityIndex(context, { sid = null, name = null, category = null, subPath = null } = {}) {
  const db = context.db
  if (!db) throw wbError(CODES.NOT_FOUND, '还没有索引：先写一条条目（或跑一次对账）再来。')
  const dao = daoOf(context)
  const groupId = context.groupId
  const redirects = typeof dao.listSidRedirects === 'function' ? dao.listSidRedirects(db, { groupId }) : []
  const redirectsByTarget = new Map()
  for (const item of redirects) {
    if (!redirectsByTarget.has(item.toSid)) redirectsByTarget.set(item.toSid, [])
    redirectsByTarget.get(item.toSid).push(item.fromSid)
  }
  const normalizeLabel = (value) => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '')
  const entities = (dao.listEntries(db, { groupId, includeDeleted: false }) ?? [])
    .filter((row) => !row.deleted_at && !row.parent_sid)
    .map((row) => {
      const aliasRecords = typeof dao.listAliasRecords === 'function' ? dao.listAliasRecords(db, { groupId, sid: row.sid }) : []
      const meta = typeof dao.getEntityMeta === 'function' ? dao.getEntityMeta(db, { groupId, sid: row.sid }) : null
      const evidenceRefs = []
      const relatedEntities = []
      for (const record of aliasRecords) {
        for (const ref of Array.isArray(record.evidenceRefs) ? record.evidenceRefs : []) if (!evidenceRefs.includes(ref)) evidenceRefs.push(ref)
        if (record.source && !evidenceRefs.includes(record.source)) evidenceRefs.push(record.source)
        for (const related of Array.isArray(record.relatedEntities) ? record.relatedEntities : []) if (!relatedEntities.includes(related)) relatedEntities.push(related)
      }
      for (const ref of meta?.evidenceRefs ?? []) if (!evidenceRefs.includes(ref)) evidenceRefs.push(ref)
      for (const related of meta?.relatedEntities ?? []) if (!relatedEntities.includes(related)) relatedEntities.push(related)
      return {
        entityId: row.sid,
        anchorSid: row.sid,
        displayId: displayId(row),
        preferredLabel: row.name,
        name: row.name,
        category: row.category_id,
        entityType: meta?.entityType ?? aliasRecords.find((record) => record.entityType)?.entityType ?? row.category_id,
        scope: { groupId, pageId: null },
        aliases: aliasRecords.map((record) => record.alias),
        aliasRecords,
        redirectTo: null,
        redirectedSids: redirectsByTarget.get(row.sid) ?? [],
        resolutionStatus: meta?.resolutionStatus ?? null,
        evidenceRefs,
        relatedEntities,
      }
    })
  // 同名消歧：同组同名/同别名/旧名/译名的实体保持独立，只记录候选与原因，不自动合并。
  for (const entity of entities) {
    const labels = new Set([normalizeLabel(entity.preferredLabel), ...entity.aliases.map(normalizeLabel)].filter(Boolean))
    const candidates = []
    for (const other of entities) {
      if (other.anchorSid === entity.anchorSid) continue
      const otherLabels = new Set([normalizeLabel(other.preferredLabel), ...other.aliases.map(normalizeLabel)].filter(Boolean))
      const sharedLabels = [...labels].filter((label) => otherLabels.has(label))
      const samePreferred = normalizeLabel(entity.preferredLabel) === normalizeLabel(other.preferredLabel)
      const reasons = []
      if (samePreferred) reasons.push('same-preferred-label')
      if (sharedLabels.length > 0) reasons.push('shared-label')
      if (entity.entityType === other.entityType) reasons.push('same-entity-type')
      if (!samePreferred && sharedLabels.length === 0) continue
      candidates.push({
        entityId: other.anchorSid, sid: other.anchorSid, displayId: other.displayId, preferredLabel: other.preferredLabel,
        category: other.category, entityType: other.entityType, resolutionStatus: other.resolutionStatus ?? 'uncertain', sharedLabels, reasons,
        note: '仅候选：同名/共用标签不代表同一实体；请比较定义、时代、来源证据后由用户裁决。',
      })
    }
    entity.sameNameCandidates = candidates
    entity.disambiguationCandidates = candidates
    if (candidates.length > 0) entity.resolutionStatus = entity.resolutionStatus === 'distinct' ? 'distinct' : 'uncertain'
    else if (!entity.resolutionStatus) entity.resolutionStatus = 'confirmed'
  }
  if (sid || name) {
    const row = resolveOrThrow(context, { sid, name, category, subPath })
    const top = row.parent_sid ? dao.getEntryBySid(db, row.parent_sid) : row
    const matched = entities.filter((item) => item.anchorSid === top.sid)
    return { ok: true, entities: matched, total: matched.length, query: { sid: sid ?? null, name: name ?? null, resolvedSid: top.sid }, note: '实体以 anchorSid 为稳定锚点；别名与旧 SID 均解析到该锚点。' }
  }
  return { ok: true, entities, total: entities.length, note: '实体索引来自当前组存活顶层条目 + 别名元数据 + 合并 SID 重定向；同名/共用标签仅列为消歧候选，不自动合并。' }
}
export function evolutionTimeline(context, { sid = null, name = null, category = null, subPath = null, all = false } = {}) {
  const db = context.db
  if (!db) throw wbError(CODES.NOT_FOUND, '还没有索引：先写一条条目（或跑一次对账）再来。')

  const entryKeys = []
  let rows = []
  if (all) {
    rows = daoOf(context).listEntries(db, { groupId: context.groupId }).filter((row) => row.parent_sid === null)
    for (const row of rows) if (row.entry_key) entryKeys.push(row.entry_key)
  } else {
    const row = resolveOrThrow(context, { sid, name, category, subPath })
    const top = row.parent_sid ? daoOf(context).getEntryBySid(db, row.parent_sid) : row
    rows = [top]
    if (top.entry_key) entryKeys.push(top.entry_key)
  }
  if (entryKeys.length === 0) throw wbError(CODES.NOT_FOUND, '这些条目还没有 entry_key（不在索引里）。')

  const entryOf = new Map()
  for (const row of rows) if (row.entry_key) entryOf.set(row.entry_key, { sid: row.sid, name: row.name })

  const events = []
  for (const entryKey of entryKeys) {
    const owner = entryOf.get(entryKey) ?? null
    for (const rev of daoOf(context).listRevisions(db, { entryKey, limit: 500 })) {
      events.push({
        entry: owner,
        at: rev.at,
        stage: null,
        source: `台账 rev ${rev.rev}（${rev.actor}/${rev.action}）`,
        text: rev.reason ?? '',
        confidence: 'exact',
        field: rev.field ?? null,
      })
    }
    for (const event of daoOf(context).listSourceEvents(db, { entryKey, limit: 500 })) {
      events.push({
        entry: owner,
        at: event.at,
        stage: null,
        source: `来源引用（${KIND_LABEL[event.kind] ?? event.kind}${event.ref ? ` · ${event.ref}` : ''}）`,
        text: event.quote ?? '',
        confidence: event.confidence ?? 'exact',
      })
    }
    for (const variant of daoOf(context).listVariants(db, { entryKey, limit: 100 })) {
      events.push({
        at: variant.created_at,
        stage: null,
        source: `变体「${variant.label || variant.id}」（${variant.status}）`,
        text: variant.rationale ?? '',
        confidence: 'exact',
      })
    }
  }

  const exact = events.filter((event) => event.confidence === 'exact' && event.at)
  const inferred = events.filter((event) => event.confidence !== 'exact' && event.at)

  if (exact.length === 0 && inferred.length === 0) {
    throw wbError(CODES.NO_TIMESTAMP_SOURCE, '没有任何可用的精确时间戳，拒绝生成假时间线。', {
      hint: '三条出路：① 在「用户原文」行里加 @ts=2026-01-02（JS 会当成精确时间）；② 让这个条目再被写一次（台账会记 at）；③ 只导出「无时间戳的变化清单」（all:false + 不要求时间排序的做法见文档）。',
      data: {
        files: rows.map((row) => row.file),
        options: ['在引用行加 @ts', '再写一次以产生台账时间', '先补来源事件'],
      },
    })
  }

  const sorted = events
    .filter((event) => event.at)
    .sort((a, b) => String(a.at).localeCompare(String(b.at), 'zh-CN') || String(a.source).localeCompare(String(b.source), 'zh-CN'))
  const timeline = sorted.map((event, index) => ({ ...event, stage: event.stage ?? stageOf(index, sorted.length) }))

  return {
    timeline,
    basis: {
      entries: rows.length,
      revisions: timeline.filter((item) => item.source.startsWith('台账')).length,
      sourceEvents: timeline.filter((item) => item.source.startsWith('来源引用')).length,
      variants: timeline.filter((item) => item.source.startsWith('变体')).length,
      inferred: timeline.filter((item) => item.confidence !== 'exact').length,
    },
    ref: all ? null : { sid: rows[0].sid, displayId: displayId(rows[0]) },
  }
}

export function revisionHistory(context, { sid = null, name = null, category = null, subPath = null, limit = 200 } = {}) {
  const db = context.db
  if (!db) throw wbError(CODES.NOT_FOUND, '还没有索引：先写一条条目（或跑一次对账）再来。')
  const row = resolveOrThrow(context, { sid, name, category, subPath })
  const top = row.parent_sid ? daoOf(context).getEntryBySid(db, row.parent_sid) : row
  const rows = daoOf(context).listRevisions(db, { entryKey: top.entry_key, limit })
  return {
    entry: { sid: top.sid, displayId: displayId(top), name: top.name },
    total: rows.length,
    revisions: rows.map((rev) => ({
      rev: rev.rev,
      at: rev.at,
      actor: rev.actor,
      action: rev.action,
      field: rev.field ?? null,
      reason: rev.reason ?? '',
      beforeChars: String(rev.before ?? '').length,
      afterChars: String(rev.after ?? '').length,
    })),
    warnings: rows.length === 0 ? [{ code: 'NO_REVISION', message: '这条还没有修订记录（第一次写入之后才会有）。' }] : [],
  }
}

export function revisionDetail(context, { sid = null, name = null, category = null, subPath = null, rev = null } = {}) {
  const db = context.db
  if (!db) throw wbError(CODES.NOT_FOUND, '还没有索引：先写一条条目（或跑一次对账）再来。')
  if (rev === null || rev === undefined || rev === '') {
    throw wbError(CODES.INVALID_CONTENT, 'revision 需要 rev（第几版）。', { hint: '先 wb_evolution{action:"history"} 拿 rev 列表。' })
  }
  const row = resolveOrThrow(context, { sid, name, category, subPath })
  const top = row.parent_sid ? daoOf(context).getEntryBySid(db, row.parent_sid) : row
  const record = daoOf(context).getRevision(db, Number(rev), { entryKey: top.entry_key })
  if (!record) throw wbError(CODES.NOT_FOUND, `找不到 rev ${rev}。`, { hint: '先 wb_evolution{action:"history"} 看有哪些版本。' })
  if (record.entry_key && top.entry_key && record.entry_key !== top.entry_key) {
    throw wbError(CODES.INVALID_CONTENT, `rev ${rev} 不属于「${top.name}」。`, { hint: '用这条条目自己的 rev。' })
  }
  return {
    entry: { sid: top.sid, displayId: displayId(top), name: top.name },
    revision: {
      rev: record.rev,
      at: record.at,
      actor: record.actor,
      action: record.action,
      field: record.field ?? null,
      reason: record.reason ?? '',
      before: record.before ?? '',
      after: record.after ?? '',
    },
  }
}

export function exportEvolutionMarkdown(context, { out = null, ...rest } = {}) {
  const { timeline, basis } = evolutionTimeline(context, rest)
  const lines = ['# 演变时间线', '', `- 条目数：${basis.entries}`, `- 事件数：${timeline.length}（台账 ${basis.revisions} / 来源 ${basis.sourceEvents} / 变体 ${basis.variants}）`, '']
  for (const item of timeline) {
    lines.push(`## ${item.entry?.name ? `${item.entry.name} · ` : ''}${item.stage} · ${item.at}`)
    lines.push(`- 来源：${item.source}`)
    if (item.field) lines.push(`- 字段：${item.field}`)
    if (item.text) lines.push(`- 说明：${item.text}`)
    if (item.confidence !== 'exact') lines.push(`- 置信：${item.confidence}（由文件时间推断，不是精确时间）`)
    lines.push('')
  }
  const markdown = lines.join('\n')
  if (!out) return { markdown, timeline, basis }
  const abs = assertOutDir(context, out)
  const port = context.ports.fs
  port.mkdirSync(port.dirname(abs), { recursive: true })
  const tmp = `${abs}.tmp-${process.pid}`
  port.writeFileSync(tmp, markdown, 'utf8')
  port.renameSync(tmp, abs)
  return { path: relPath(context, abs), bytes: port.statSync(abs).size, timeline, basis }
}
