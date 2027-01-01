// 三段式定位（施工 §6.2）：sid → name+category(+subPath) → 唯一即命中 → 多命中给候选 → 没命中给 provenance。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-core-resolve

import { wbError, CODES } from '../../kernel/index.mjs'
// 条目七分类归一化（与 shortdoc.normalizeCategory 等价；待统一下沉到 domain）。
const CATEGORY_ID_SET = new Set(['world', 'geography', 'species', 'organization', 'artifact', 'history', 'other'])
const CATEGORY_NAME_TO_ID = Object.freeze({ 世界观: 'world', 世界地理: 'geography', 种族与生命: 'species', 组织与势力: 'organization', 器物与技术: 'artifact', 历史与事件: 'history', 其他: 'other' })
function normalizeCategory(value) {
  if (!value) return null
  const raw = String(value).trim()
  if (!raw) return null
  if (CATEGORY_ID_SET.has(raw)) return raw
  const migrated = raw === 'detail' ? 'other' : raw
  if (CATEGORY_ID_SET.has(migrated)) return migrated
  return CATEGORY_NAME_TO_ID[raw] ?? null
}
import { displayId, parseDisplayId } from './identity.mjs'
import { scanDrift } from './reconcile.mjs'

function daoOf(context) {
  const dao = context?.ports?.db?.dao ?? null
  if (!dao) throw new Error('缺少数据库端口（context.ports.db.dao）。')
  return dao
}

const MAX_CANDIDATES = 5

function provenanceOf(context) {
  const db = context.db
  const drift = db ? scanDrift(context) : { files: 0, drift: [], missing: [] }
  return {
    scannedEntries: db ? daoOf(context).countEntries(db, { groupId: context.groupId }) : 0,
    indexedAt: db ? daoOf(context).getMeta(db, 'last_reconcile') : null,
    drift: (drift.drift?.length ?? 0) + (drift.missing?.length ?? 0),
    files: drift.files ?? 0,
    groupId: context.groupId,
  }
}

/** 名字+分类的模糊兜底：没命中时给"你是不是要这几个"（≤5）。 */
function nearMatches(context, name) {
  if (!name) return []
  const db = context.db
  if (!db) return []
  const rows = daoOf(context).listEntries(db, { groupId: context.groupId })
  const needle = String(name).trim()
  return rows
    .filter((row) => row.parent_sid === null && (row.name.includes(needle) || needle.includes(row.name)))
    .slice(0, MAX_CANDIDATES)
    .map((row) => ({ sid: row.sid, displayId: displayId(row), name: row.name, category: row.category_id, brief: row.brief ?? '' }))
}

function resolveEntry(context, { sid = null, name = null, category = null, subPath = null } = {}) {
  const db = context.db

  if (sid) {
    // displayId（组码-分类码-文件码-sid）当 UID 递进来也要认（P1-6）：
    // wb_brief 的提示语就是"按 displayId 调 wb_read"，以前这里只认裸 sid，照做必 NOT_FOUND
    const sidKey = parseDisplayId(sid)?.sid ?? sid
    const row = db ? daoOf(context).getEntryBySid(db, sidKey) : null
    if (row && row.group_id !== context.groupId) {
      // 越组：存在性天然可见（组码就在 display_id 里），所以这里直接拒，不装作不存在
      throw wbError(CODES.GROUP_FORBIDDEN, `sid ${sidKey} 属于组 ${row.group_id}，本会话绑定的是组 ${context.groupId}。`, {
        hint: '换绑到那个组，或让绑定了那个组的会话去处理。',
        data: { bound: context.groupId, target: row.group_id, given: sid },
      })
    }
    if (row && !row.deleted_at) {
      assertSidAgreesWithName(context, row, { sid, name, category, subPath })
      return { kind: 'hit', row }
    }
    // MOD-01：合并来源的旧 SID 重定向到目标条目（软删行仍可从 redirect 表找到目标）。
    if (db && (!row || row.deleted_at)) {
      const redirectSid = typeof daoOf(context).findSidRedirect === 'function' ? daoOf(context).findSidRedirect(db, { groupId: context.groupId, fromSid: sidKey }) : null
      if (redirectSid) {
        const target = daoOf(context).getEntryBySid(db, redirectSid)
        if (target && !target.deleted_at) {
          if (target.group_id !== context.groupId) throw wbError(CODES.GROUP_FORBIDDEN, `sid ${sidKey} 重定向到组 ${target.group_id}，本会话绑定的是组 ${context.groupId}。`)
          assertSidAgreesWithName(context, target, { sid, name, category, subPath })
          return { kind: 'hit', row: target, viaRedirect: true, redirectedFrom: sidKey }
        }
      }
    }
    if (row && row.deleted_at) {
      return { kind: 'missing', reason: 'deleted', provenance: provenanceOf(context), suggest: [], escalation: { level: 1, allowed: false } }
    }
    return { kind: 'missing', reason: 'no-such-sid', provenance: provenanceOf(context), suggest: nearMatches(context, name), escalation: { level: 1, allowed: false } }
  }

  const categoryId = normalizeCategory(category)
  if (!name) {
    return { kind: 'invalid', errors: ['需要 sid，或 name（配合 category）之一。'] }
  }
  /**
   * 别名（2026-12-03，I1）：别名是**组内唯一**的标识，不挂分类。
   * 所以先按别名找一遍 —— 用别名定位不必再带 category。
   */
  const aliasRows = db ? daoOf(context).listEntriesByAlias(db, { groupId: context.groupId, alias: name }) : []
  /** 不看 deleted 的别名记录：用来区分"别名指向已删条目"与"根本没这个别名"。 */
  const aliasRecord = db ? daoOf(context).findAliasOwner(db, { groupId: context.groupId, alias: name }) : null
  if (!categoryId) {
    if (aliasRows.length === 1) return { kind: 'hit', row: aliasRows[0], viaAlias: true }
    if (aliasRows.length > 1) return { kind: 'ambiguous', candidates: aliasRows.map((row) => toCandidate(row, context)), viaAlias: true }
    if (aliasRecord) {
      const row = daoOf(context).getEntryBySid(db, aliasRecord.sid)
      return {
        kind: 'missing',
        reason: row?.deleted_at ? 'deleted' : 'not-found',
        provenance: provenanceOf(context),
        suggest: [],
        escalation: { level: 1, allowed: false },
      }
    }
    return { kind: 'invalid', errors: [`分类不合法：${category ?? '(未给)'}`, '合法分类 id 或中文名：world/世界观、geography/世界地理、species/种族与生命、organization/组织与势力、artifact/器物与技术、history/历史与事件、other/其他。'] }
  }
  const sectionPath = (subPath ?? []).filter(Boolean).join('｜')

  if (db) {
    const exact = daoOf(context).findTopEntry(db, { groupId: context.groupId, categoryId, sectionPath, name })
    if (exact) {
      // 同一个词既是这条的名字、又是另一条的别名 → 两条候选，不静默取一个
      if (aliasRows.length === 1 && aliasRows[0].sid !== exact.sid) {
        return { kind: 'ambiguous', candidates: [exact, aliasRows[0]].map((row) => toCandidate(row, context)), viaAlias: true }
      }
      return { kind: 'hit', row: exact }
    }
    // 同名字段宽松一点：跨子路径找同名（可能是同一件事写在了不同子路径）
    const loose = db
      .prepare('SELECT * FROM entries WHERE group_id=? AND category_id=? AND name=? AND parent_sid IS NULL AND deleted_at IS NULL')
      .all(context.groupId, categoryId, name)
    if (loose.length === 1) return { kind: 'hit', row: loose[0], loose: true }
    if (loose.length > 1) return { kind: 'ambiguous', candidates: loose.slice(0, MAX_CANDIDATES).map((row) => toCandidate(row, context)) }
    if (aliasRows.length === 1) return { kind: 'hit', row: aliasRows[0], viaAlias: true }
    if (aliasRows.length > 1) return { kind: 'ambiguous', candidates: aliasRows.map((row) => toCandidate(row, context)), viaAlias: true }
  }

  const suggest = nearMatches(context, name)
  return {
    kind: 'missing',
    reason: 'not-found',
    provenance: provenanceOf(context),
    suggest,
    escalation: { level: suggest.length > 0 ? 1 : 1, nextLevel: { level: 2, allowed: true, tool: 'wb_search', params: { mode: 'index', q: name } }, allowed: false },
  }
}

function toCandidate(row, context = null) {
  const out = { sid: row.sid, displayId: displayId(row), name: row.name, category: row.category_id, sectionPath: row.section_path, brief: row.brief ?? '' }
  try {
    const dao = context?.ports?.db?.dao
    const db = context?.db
    if (dao && db) {
      const meta = typeof dao.getEntityMeta === 'function' ? dao.getEntityMeta(db, { groupId: context.groupId, sid: row.sid }) : null
      const records = typeof dao.listAliasRecords === 'function' ? dao.listAliasRecords(db, { groupId: context.groupId, sid: row.sid }) : []
      out.entityId = row.sid
      out.preferredLabel = row.name
      out.entityType = meta?.entityType ?? records.find((record) => record.entityType)?.entityType ?? row.category_id
      out.resolutionStatus = meta?.resolutionStatus ?? null
      out.aliases = records.map((record) => record.alias)
    }
  } catch { /* 候选元数据尽力而为，不影响定位 */ }
  out.ambiguityHint = '多条候选互不覆盖；用 sid 重试，或比较 entityType/aliases 与来源后由用户确认；不要凭同名猜同一个实体。'
  return out
}

/**
 * sid 与 name 同时给、却指向两条不同条目时必须报错（P1-7）：
 * 调用方带上 name 是想动"这个名字"的条目，静默按 sid 走改的是另一条，而回执看不出来。
 * 两参指向同一条就照常通过（这是常见写法，不能变红）。
 */
function assertSidAgreesWithName(context, row, { sid, name, category, subPath }) {
  if (!name) return
  const byName = resolveEntry(context, { name, category, subPath })
  if (byName.kind !== 'hit' || byName.row.sid === row.sid) return
  throw wbError(CODES.AMBIGUOUS, `sid 与 name 指向两条不同的条目：sid ${sid} 是「${row.name}」，name「${name}」是「${byName.row.name}」。`, {
    hint: '两个参数删掉一个再调：要按 sid 就删掉 name，要按名字就删掉 sid。',
    data: { sid, name, bySid: { sid: row.sid, name: row.name }, byName: { sid: byName.row.sid, name: byName.row.name } },
  })
}

/** resolve + 翻成回执异常。读/写/删都走它，保证错误形状一致。 */
export function resolveOrThrow(context, args) {
  const result = resolveEntry(context, args)
  if (result.kind === 'hit') return result.row
  if (result.kind === 'ambiguous') {
    throw wbError(CODES.AMBIGUOUS, `「${args.name}」在多个子路径下都存在，无法自动选。`, {
      hint: '用 candidates 里的 sid 再调一次（或用 subPath 指定）。',
      data: { candidates: result.candidates },
    })
  }
  if (result.kind === 'invalid') {
    throw wbError(CODES.INVALID_CONTENT, result.errors.join('；'), { hint: '给 sid，或给 name+category。' })
  }
  const hint =
    result.reason === 'deleted'
      ? '这个条目已被软删：同名重建会沿用原 sid（action:"create"）。'
      : args.sid
        ? // P6（2026-12-02）：agent 编造 sid 时，回执要直接给出下一步 —— 纪律写在 SKILL.md 里它看不到
          '这个 sid 不在库里：先 wb_search{mode:"index"} 拿真实 sid（displayId 不是 sid），不要凭记忆猜。'
        : '换一种写法重试；或先用 wb_search（mode:"content"）搜正文，再决定是否新建。'
  throw wbError(CODES.NOT_FOUND, args.sid ? `没有 sid ${args.sid}。` : `没有「${args.category}｜${args.name}」。`, {
    hint,
    data: { suggest: result.suggest ?? [], provenance: result.provenance, escalation: result.escalation },
  })
}

export { toCandidate }
