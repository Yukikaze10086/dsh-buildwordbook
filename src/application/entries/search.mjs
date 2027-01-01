// 搜索（施工 §7 `wb_search`）：两种模式。
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

import { displayId } from './identity.mjs'
import { outlineOf, parseBody, parseFileName } from '../../domain/entries/index.mjs'
import { listDocFiles, prepareForRead, findEntryByFileScan } from './reconcile.mjs'
import { wbError, CODES } from '../../kernel/index.mjs'

function daoOf(context) {
  const dao = context?.ports?.db?.dao ?? null
  if (!dao) throw new Error('缺少数据库端口（context.ports.db.dao）。')
  return dao
}

const INDEX_LIMIT_MAX = 200
const CONTENT_LIMIT_MAX = 50

// 大库索引搜索缓存：挂在 db 连接对象上，按 group + entries 修订指纹失效（不跨库、不跨修订）。
// 2026-12-31（MOD-02 / r154）：缓存键显式加入「内容版本 + 抽取器版本」维度。
// - SEARCH_CACHE_VERSION：索引/检索算法与缓存结构版本；算法或返回结构变化时递增。
// - SEARCH_EXTRACTOR_VERSION：正文抽取口径（字段/行号/摘要）版本；抽取规则变化时递增。
// 两者与 groupContentVersionOf()（条目计数、current_rev 和、updated_at/mtime/size/hash、brief/name 长度）
// 一起构成失效指纹：条目正文/摘要/名称变化（经 wb_write 或对账）后旧缓存不再命中。
export const SEARCH_CACHE_VERSION = 'mod02-search-cache-v2'
export const SEARCH_EXTRACTOR_VERSION = 'entries-outline-v1'
const QUERY_CACHE_KEY = Symbol.for('worldbook.entriesQueryCache.v2')

function cacheOf(db) {
  try {
    let cache = db[QUERY_CACHE_KEY]
    if (!cache) {
      cache = new Map()
      Object.defineProperty(db, QUERY_CACHE_KEY, { value: cache, enumerable: false, configurable: true })
    }
    return cache
  } catch { return null }
}

/** 内容/抽取器无关的轻量修订指纹（保留旧行为：只用于索引缓存的粗粒度判等）。 */
function groupRevisionOf(db, groupId) {
  try {
    const row = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(current_rev), 0) AS revs, COALESCE(MAX(updated_at), '') AS updated, COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END), 0) AS live FROM entries WHERE group_id = ?").get(String(groupId))
    return `${row.n}|${row.revs}|${row.live}|${row.updated}`
  } catch { return null }
}

/**
 * 内容/抽取器版本指纹：给 brief 混合检索缓存与搜索索引缓存用。
 * 只要正文写入（current_rev / updated_at / mtime / size / hash / brief/name 长度）变化就会变。
 */
export function groupContentVersionOf(db, groupId) {
  try {
    const row = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(current_rev), 0) AS revs, COALESCE(MAX(updated_at), '') AS updated, COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END), 0) AS live, COALESCE(SUM(mtime_ms), 0) AS mtimes, COALESCE(SUM(size), 0) AS sizes, COALESCE(MAX(hash), '') AS hashmax, COALESCE(SUM(LENGTH(COALESCE(brief, ''))), 0) AS brieflen, COALESCE(SUM(LENGTH(COALESCE(name, ''))), 0) AS namelen FROM entries WHERE group_id = ?").get(String(groupId))
    return `${row.n}|${row.revs}|${row.live}|${row.updated}|${row.mtimes}|${row.sizes}|${row.hashmax}|${row.brieflen}|${row.namelen}`
  } catch { return null }
}

function cachedTopRows(context) {
  const db = context.db
  const dao = daoOf(context)
  const groupId = String(context.groupId)
  const version = groupRevisionOf(db, groupId)
  const contentVersion = groupContentVersionOf(db, groupId)
  const cache = version ? cacheOf(db) : null
  const key = `top|${SEARCH_CACHE_VERSION}|${SEARCH_EXTRACTOR_VERSION}|${groupId}|${version}|${contentVersion}`
  if (cache?.has(key)) return cache.get(key)
  const all = dao.listEntries(db, { groupId })
  const parentIds = new Set(all.filter((row) => row.parent_sid !== null).map((row) => row.parent_sid))
  const rows = all.filter((row) => row.parent_sid === null).map((row) => ({ ...row, hasChildren: parentIds.has(row.sid) }))
  if (cache) {
    cache.set(key, rows)
    while (cache.size > 8) cache.delete(cache.keys().next().value)
  }
  return rows
}
function hitOf({ text, q, fileName, block, fieldName, fieldText, lineStart, snippetChars }) {
  const idx = fieldText.toLowerCase().indexOf(q.toLowerCase())
  if (idx < 0) {
    if (!String(block?.title ?? '').toLowerCase().includes(q.toLowerCase())) return null
  }
  const at = Math.max(0, idx)
  const from = Math.max(0, at - Math.floor(snippetChars / 3))
  const snippet = fieldText.slice(from, from + snippetChars).replace(/\s+/g, ' ').trim()
  return {
    file: fileName,
    name: block.title,
    field: fieldName,
    lines: [block.startLine, block.endLine],
    focusLine: lineStart + (fieldText.slice(0, at).split('\n').length - 1),
    snippet,
    ...(idx >= 0 ? {} : { matchedIn: 'name' }),
  }
}

function searchContent(context, { q, category, limit, snippetChars }) {
  const prepared = prepareForRead(context)
  const files = listDocFiles(context)
  const hits = []
  let total = 0
  const needle = String(q)
  // 内容命中回填条目 sid / rev：从当前组索引取（读取前已 prepareForRead 对账）。
  const rowsByFile = new Map()
  try {
    const dao = daoOf(context)
    if (context.db) {
      for (const row of dao.listEntries(context.db, { groupId: String(context.groupId) })) {
        const key = String(row.file ?? '')
        if (!rowsByFile.has(key)) rowsByFile.set(key, [])
        rowsByFile.get(key).push(row)
      }
    }
  } catch { /* 没有索引时退回旧行为：sid/rev 为 null */ }
  const rowForBlock = (fileName, block) => {
    const rows = rowsByFile.get(String(fileName)) ?? []
    const byRange = rows.find((row) => row.name === block.title
      && Number(row.start_line ?? 0) <= Number(block.startLine ?? 0)
      && Number(row.end_line ?? 0) >= Number(block.endLine ?? block.startLine ?? 0))
    const byName = byRange ?? rows.find((row) => row.name === block.title)
    return byName ?? rows.find((row) => row.level === 1) ?? null
  }
  for (const fileName of files) {
    const parsed = parseFileName(fileName)
    if (category && parsed.categoryId !== category) continue
    const abs = context.ports.fs.join(context.dirs.docs, fileName)
    let text = ''
    try {
      text = context.ports.fs.readText(abs)
    } catch {
      continue
    }
    const outline = outlineOf(text)
    if (!outline.ok) continue
    const body = parseBody(text, { fileName })
    const blocks = [outline.head, ...outline.children]
    const parsedBlocks = [body.head, ...(body.head?.children ?? [])]
    for (const [index, block] of blocks.entries()) {
      const parsedBlock = parsedBlocks[index]
      const fields = {

        名称: block.title ?? '',
        简介: parsedBlock?.summary ?? '',
        详情: parsedBlock?.detail ?? '',
        用户原文: parsedBlock?.sourceBlock ?? '',
        'AI 补充': parsedBlock?.aiBlock ?? '',
      }
      for (const [fieldName, fieldText] of Object.entries(fields)) {
        if (!fieldText) continue
        if (!fieldText.toLowerCase().includes(needle.toLowerCase())) continue
        total += 1
        const lineStart = block.fields?.find((f) => f.name === fieldName)?.startLine ?? block.startLine
        if (hits.length < limit) {
          const row = rowForBlock(fileName, block)
          hits.push({
            ...hitOf({ text: 0, q: needle, fileName, block, fieldName, fieldText, lineStart, snippetChars }),
            sid: row?.sid ?? null,
            rev: row?.current_rev ?? null,
            category: parsed.categoryId,
            sectionPath: (parsed.subPath ?? []).join('｜'),
          })
        }
      }
    }
  }
  return {
    mode: 'content',
    total,
    returned: hits.length,
    truncated: total > hits.length,
    hits,
    warnings: prepared.warnings ?? [],
    scanned: files.length,
  }
}

function searchIndex(context, { q, category, limit }) {
  const db = context.db
  const needle = q ? String(q).toLowerCase() : null
  const rows = []
  if (db) {
    const allTop = cachedTopRows(context)
    for (const row of allTop) {
      if (category && row.category_id !== category) continue
      if (needle && !(`${row.name} ${row.brief ?? ''}`.toLowerCase().includes(needle))) continue
      rows.push({
        sid: row.sid,
        displayId: displayId(row),
        name: row.name,
        category: row.category_id,
        sectionPath: row.section_path,
        brief: row.brief ?? '',
        rev: row.current_rev,
        hasChildren: Boolean(row.hasChildren),
        _file: row.file,
      })
    }
    return { mode: 'index', total: rows.length, returned: Math.min(rows.length, limit), truncated: rows.length > limit, rows: rows.slice(0, limit) }
  }

  for (const fileName of listDocFiles(context)) {
    const parsed = parseFileName(fileName)
    if (!parsed.ok) continue
    if (category && parsed.categoryId !== category) continue
    if (needle && !parsed.entryName.toLowerCase().includes(needle)) continue
    rows.push({
      sid: null,
      displayId: null,
      name: parsed.entryName,
      category: parsed.categoryId,
      sectionPath: (parsed.subPath ?? []).join('｜'),
      brief: '',
      rev: 0,
      hasChildren: null,
      _file: fileName,
    })
  }
  return { mode: 'index', total: rows.length, returned: Math.min(rows.length, limit), truncated: rows.length > limit, rows: rows.slice(0, limit), warnings: [{ code: 'UNINDEXED', message: '还没有库：这一页按文件名列出，写之前会先建索引。' }] }
}

export function searchEntries(context, { q = null, category = null, mode = 'content', limit = 20, snippetChars = 200 } = {}) {
  if (!['content', 'index'].includes(mode)) {
    throw wbError(CODES.INVALID_CONTENT, `mode 只能是 content / index，收到：${mode}`, { hint: 'content 搜正文；index 是主表浏览。' })
  }
  const maxLimit = mode === 'index' ? INDEX_LIMIT_MAX : CONTENT_LIMIT_MAX
  const safeLimit = Math.max(1, Math.min(maxLimit, Number(limit) || 20))
  const safeSnippet = Math.max(40, Math.min(1000, Number(snippetChars) || 200))
  if (mode === 'content') {
    if (!q) throw wbError(CODES.INVALID_CONTENT, 'content 模式需要 q。', { hint: '要浏览全部条目请用 mode:"index"。' })
    return searchContent(context, { q, category, limit: safeLimit, snippetChars: safeSnippet })
  }
  return searchIndex(context, { q, category, limit: safeLimit })
}

const escalationWindow = new Map()

export function escalationFor({ sessionId, query, scope = 'entry' }) {
  const key = `${sessionId}:${query}`
  const now = Date.now()
  const hit = escalationWindow.get(key)
  const state = hit && now - hit.at < 30 * 60 * 1000 ? hit : { count: 0, at: now }
  state.count += 1
  state.at = now
  escalationWindow.set(key, state)
  if (state.count === 1) return { level: 1, allowed: false, hint: '改写名字/换个说法再试一次（同一次会话里第二次会给你主表浏览）。' }
  if (state.count === 2) return { level: 2, allowed: true, tool: 'wb_search', params: { mode: 'index', q: query } }
  return { level: 3, allowed: true, scope: 'files', readonly: true, hint: '主表里也没有：确认盘上确实没有这篇 txt 之后，再考虑自建条目。' }
}

export function resetEscalation(sessionId, query = null) {

  if (query !== null && query !== undefined) {
    escalationWindow.delete(`${sessionId}:${query}`)
    return
  }
  for (const key of escalationWindow.keys()) if (!sessionId || key.startsWith(`${sessionId}:`)) escalationWindow.delete(key)
}

export { findEntryByFileScan }
