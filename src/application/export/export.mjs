// 导出（施工 §9.9）。四条铁律：
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-core-export
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

import { portOf } from '../../ports/index.mjs'
import { buildWorldbookFromDocs, buildMentionIndex, loadAliases } from './docs-to-worldbook.mjs'
import { listFinalPages, filterPageRuntimeForView, PLAYER_VISIBILITIES } from '../pages/index.mjs'
import { renderMindmapHtml, renderMindmapMarkdown, renderMindmapJson } from './mindmap.mjs'
import { validateEntriesDocument } from '../../domain/entries/index.mjs'
import { renderGraphHtml } from '../graph/index.mjs'
import { wbError, CODES, warn } from '../../kernel/index.mjs'
import { relPath } from '../workspace/index.mjs'
import { prepareForRead, validateWorldbook } from '../entries/index.mjs'
import { roleResolverFor } from '../sources/index.mjs'

const fsPort = portOf('fs')
const dbPort = portOf('db')
const renderPort = portOf('render')
const dao = dbPort.dao
const DatabaseSync = dbPort.DatabaseSync
const { scanShortdocs, RESULTS_BOOK_HTML, RESULTS_BOOK_JSON, RESULTS_MINDMAP_HTML, RESULTS_MINDMAP_MD, RESULTS_MINDMAP_JSON, RESULTS_GRAPH_HTML, RESULTS_EVOLUTION_MD, STORE_SNAPSHOT_FILE_NAME, RESULTS_DIR_NAME, atomicWriteFile, escapeHtml } = fsPort
const { renderWorldbookHtml, anchorId } = renderPort

const FORMATS = new Set(['html', 'json', 'markdown'])

export function assertOutDir(context, outDir) {
  if (!outDir || !String(outDir).trim()) {
    throw wbError(CODES.INVALID_CONTENT, '导出必须显式给 outDir（不会默认创建 out/）。', {
      hint: `给一个目录，例如「${relPath(context, context.dirs.results)}」；解析后必须落在 ${RESULTS_DIR_NAME}/ 之内。`,
    })
  }
  const results = fsPort.resolve(context.paths.results)
  let abs = fsPort.isAbsolute(outDir) ? fsPort.resolve(outDir) : fsPort.resolve(context.cwd, outDir)

  if (abs !== results && !abs.startsWith(results + fsPort.sep)) {
    throw wbError(CODES.INVALID_NAME, `outDir 必须落在 ${RESULTS_DIR_NAME}/ 之内：${outDir}`, {
      hint: `成品目录是 ${relPath(context, context.paths.results)}；不要在它外面生成文件。`,
      data: { results: relPath(context, context.paths.results), given: outDir },
    })
  }
  return abs
}

function exportGroupStore(context, dirAbs) {
  const gid = context.groupId ?? '00'
  const srcFile = context.paths?.store
  if (!srcFile || !fsPort.existsSync(srcFile)) return null
  const target = fsPort.join(dirAbs, '_store', STORE_SNAPSHOT_FILE_NAME)
  const tmp = `${target}.tmp-${process.pid}`
  try {

    fsPort.mkdirSync(fsPort.dirname(target), { recursive: true })
    if (fsPort.existsSync(tmp)) fsPort.rmSync(tmp, { force: true })

    let snapshot = false
    if (context.db && typeof context.db.exec === 'function') {
      try {
        const sqlPath = tmp.replace(/\\/g, '/').replace(/'/g, "''")
        context.db.exec(`VACUUM INTO '${sqlPath}'`)
        snapshot = fsPort.existsSync(tmp)
      } catch {
        snapshot = false
      }
    }
    if (!snapshot) {

      try {
        context.db?.exec?.('PRAGMA wal_checkpoint(TRUNCATE)')
      } catch {

      }
      fsPort.copyFileSync(srcFile, tmp)
    }
    const db = new DatabaseSync(tmp)
    try {

      const integrity = dao.purgeOtherGroups(db, { groupId: gid })
      const verdict = String(Object.values(integrity ?? {})[0] ?? 'unknown')
      if (verdict !== 'ok') throw new Error(`integrity_check=${verdict}`)
      const entries = dao.countLiveEntries(db)
      db.close()
      fsPort.renameSync(tmp, target)
      return {
        path: relPath(context, target),
        file: STORE_SNAPSHOT_FILE_NAME,
        bytes: fsPort.statSync(target).size,
        entries,
        group: gid,
        ...(snapshot ? {} : { warning: 'SNAPSHOT_COPY_FALLBACK：VACUUM INTO 不可用，副本可能缺少 -wal 里的最后几次提交' }),
      }
    } catch (error) {
      try {
        db.close()
      } catch {

      }
      throw error
    }
  } catch (error) {
    try {
      if (fsPort.existsSync(tmp)) fsPort.rmSync(tmp, { force: true })
    } catch {

    }
    return { error: String(error?.message ?? error) }
  }
}

export function buildForExport(context, { title = null, exclude = [], prepareLevel = 'write' } = {}) {

  prepareForRead(context, { level: prepareLevel })
  const scan = scanShortdocs({ docsDir: context.dirs.docs, resolver: roleResolverFor(context) , port: context.ports.fs })
  if (scan.errors.length > 0) {
    throw wbError(CODES.INVALID_CONTENT, `条目文档有 ${scan.errors.length} 处结构/引用错误，先修再导出。`, {
      hint: '用 wb_validate 看完整清单；**已有成品没有被改动**。',
      data: { errors: scan.errors.slice(0, 20), counts: scan.counts },
    })
  }
  const qualityCheck = prepareLevel === 'read' ? null : validateWorldbook(context, { scope: 'chapter', strictness: 'strict' })
  const qualitySummary = qualityCheck?.data?.qualitySummary ?? qualityCheck?.qualitySummary ?? null
  if (Number(qualitySummary?.blocked ?? 0) > 0) {
    throw wbError(CODES.INVALID_CONTENT, `质量门阻断导出：确定性审计有 ${qualitySummary.blocked} 项 blocking 发现，请先修复。`, {
      hint: '用 wb_validate{scope:"chapter"} 查看 layers/workOrder；已有成品没有被改动。',
      data: { qualitySummary, layers: qualityCheck?.data?.layers ?? qualityCheck?.layers ?? null, conflicts: (qualityCheck?.data?.conflicts ?? qualityCheck?.conflicts ?? []).filter((item) => item?.severity === 'blocking').slice(0, 20) },
    })
  }
  if (scan.counts.files === 0) {
    throw wbError(CODES.NOT_FOUND, '这个组里还没有条目文档，没有可导出的内容。', {
      hint: `先让 agent 往 ${relPath(context, context.dirs.docs)} 写条目（wb_write）。`,
    })
  }
  const aliases = loadAliases(context.paths.studio, context.ports.fs).aliases
  const mentionIndex = buildMentionIndex(scan.docs)
  const built = buildWorldbookFromDocs({ docs: scan.docs, scan }, { title: title ?? context.config.title ?? '世界观设定书', aliases, mentionIndex })
  const validation = validateEntriesDocument(built.worldbook)

  const excluded = new Set(exclude ?? [])
  if (excluded.size > 0) {
    for (const section of built.worldbook.sections ?? []) {
      section.entries = (section.entries ?? []).filter((entry) => !excluded.has(entry.title) && !excluded.has(entry.key) && !excluded.has(section.category))
    }
    built.worldbook.sections = (built.worldbook.sections ?? []).filter((section) => (section.entries ?? []).length > 0)
  }
  return { scan, built, validation, title: built.worldbook.title }
}

function baseAnchorBySid(context) {
  const map = new Map()
  try {
    for (const row of context.db?.prepare('SELECT sid, name FROM entries WHERE group_id = ? AND deleted_at IS NULL').all(String(context.groupId)) ?? []) {
      map.set(row.sid, anchorId(row.name))
    }
  } catch {
    /* 无库时退化为纯文本 base_refs */
  }
  return map
}

function pagesForView(context, view) {
  const pages = listFinalPages(context)
    .filter((page) => page.data)
    .map((page) => ({ ...page.data, page_id: page.pageId }))
  const mode = String(view ?? 'all')
  return pages
    .map((page) => ({
      ...page,
      entries: mode === 'player'
        ? (page.entries ?? []).filter((entry) => PLAYER_VISIBILITIES.includes(entry?.visibility))
        : (page.entries ?? []),
    }))
    .map((page) => {
      if (mode !== 'player' || !page.runtime) return page
      const runtime = filterPageRuntimeForView(page.runtime, 'player')
      if (runtime) return { ...page, runtime }
      const { runtime: _removed, ...rest } = page
      return rest
    })
    .filter((page) => page.entries.length > 0)
}

export function exportWorldbook(context, { format = 'html', outDir = null, exclude = [], title = null, pageView = 'all' } = {}) {
  if (!FORMATS.has(format)) {
    throw wbError(CODES.INVALID_CONTENT, `format 只能是 html / json / markdown，收到：${format}`)
  }
  const dirAbs = assertOutDir(context, outDir)
  const { built, validation, scan } = buildForExport(context, { title, exclude })
  const pages = pagesForView(context, pageView)
  const worldbook = pages.length ? { ...built.worldbook, enhancementPages: pages } : built.worldbook

  const fileName = format === 'html' ? RESULTS_BOOK_HTML : format === 'json' ? RESULTS_BOOK_JSON : '世界书.md'
  const fileAbs = fsPort.join(dirAbs, fileName)
  let content
  if (format === 'html') content = renderWorldbookHtml(worldbook, { validation, baseAnchorBySid: baseAnchorBySid(context), pageView })
  else if (format === 'json') content = JSON.stringify(worldbook, null, 2) + '\n'
  else content = renderMarkdown(worldbook)

  atomicWriteFile(fileAbs, content)
  const stat = fsPort.statSync(fileAbs)

  const groupStore = exportGroupStore(context, dirAbs)
  return {
    path: relPath(context, fileAbs),
    bytes: stat.size,
    entries: (built.worldbook.sections ?? []).reduce((sum, section) => sum + (section.entries?.length ?? 0), 0),
    group: context.groupId ?? null,
    store: groupStore,
    warnings: scan.warnings.length ? [warn('SCAN_WARNINGS', `条目文档有 ${scan.warnings.length} 条提醒（未阻止导出）。`)] : [],
  }
}

export function exportMindmap(context, { format = 'html', out = null, root = null, title = null } = {}) {
  if (!['html', 'mermaid', 'freemind', 'md', 'json'].includes(format)) {
    throw wbError(CODES.INVALID_CONTENT, `format 只能是 html / mermaid / freemind / md / json，收到：${format}`)
  }
  const dirAbs = assertOutDir(context, out ?? fsPort.join(context.dirs.results, ''))
  const { built } = buildForExport(context, { title })
  const worldbook = built.worldbook
  if (root) {

    const sections = (worldbook.sections ?? []).filter((section) => section.category === root || section.name === root || (section.entries ?? []).some((entry) => entry.title === root || entry.key === root))
    worldbook.sections = sections
  }
  const nameMap = {
    html: RESULTS_MINDMAP_HTML,
    md: RESULTS_MINDMAP_MD,
    json: RESULTS_MINDMAP_JSON,
    mermaid: '世界书思维导图.mmd',
    freemind: '世界书思维导图.mm',
  }
  const fileAbs = fsPort.join(dirAbs, nameMap[format])
  let content
  if (format === 'html') content = renderMindmapHtml(worldbook, { title: worldbook.title })
  else if (format === 'md') content = renderMindmapMarkdown(worldbook, { title: worldbook.title })
  else if (format === 'json') content = renderMindmapJson(worldbook, { title: worldbook.title })
  else if (format === 'mermaid') content = renderMermaid(worldbook)
  else content = renderFreemind(worldbook)

  atomicWriteFile(fileAbs, content)
  const nodes = (worldbook.sections ?? []).reduce((sum, section) => sum + 1 + (section.entries?.length ?? 0), 0)
  return { path: relPath(context, fileAbs), bytes: fsPort.statSync(fileAbs).size, nodes, edges: Math.max(0, nodes - 1) }
}

export function exportGraphHtml(context, { out = null } = {}) {
  const dirAbs = assertOutDir(context, out ?? fsPort.join(context.dirs.results, ''))
  const fileAbs = fsPort.join(dirAbs, RESULTS_GRAPH_HTML)
  const result = renderGraphHtml(context, {})
  atomicWriteFile(fileAbs, result.html)
  return { path: relPath(context, fileAbs), bytes: fsPort.statSync(fileAbs).size, nodes: result.nodes, edges: result.edges }
}

function renderMarkdown(worldbook) {
  const lines = [`# ${worldbook.title}`, '']
  for (const section of worldbook.sections ?? []) {
    lines.push(`## ${section.name}`, '')
    for (const entry of section.entries ?? []) {
      lines.push(`### ${entry.title}`, '')
      if (entry.canonical) lines.push(entry.canonical, '')
      for (const child of entry.children ?? []) {
        lines.push(`- **${child.title}**：${child.summary ?? ''}`)
      }
      if ((entry.children ?? []).length) lines.push('')
    }
  }
  return lines.join('\n')
}

function renderMermaid(worldbook) {
  const lines = ['mindmap', `  root((${worldbook.title}))`]
  for (const section of worldbook.sections ?? []) {
    lines.push(`    ${section.name}`)
    for (const entry of section.entries ?? []) {
      lines.push(`      ${entry.title}`)
      for (const child of entry.children ?? []) lines.push(`        ${child.title}`)
    }
  }
  return lines.join('\n') + '\n'
}

function renderFreemind(worldbook) {
  const node = (text, depth, children = []) => {
    const pad = '  '.repeat(depth)
    const inner = children.map((child) => node(child.text, depth + 1, child.children ?? [])).join('\n')
    return `${pad}<node TEXT="${escapeHtml(text)}">${inner ? `\n${inner}\n${pad}` : ''}</node>`
  }
  const sections = (worldbook.sections ?? []).map((section) => ({
    text: section.name,
    children: (section.entries ?? []).map((entry) => ({ text: entry.title, children: (entry.children ?? []).map((child) => ({ text: child.title })) })),
  }))
  return `<?xml version="1.0" encoding="UTF-8"?>\n<map version="1.0.1">\n${node(worldbook.title, 1, sections)}\n</map>\n`
}
