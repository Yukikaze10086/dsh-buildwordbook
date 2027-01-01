// 增强页确定性审计（P1-3 基础层）。
// 只做：正式页可读性/合同校验、共享 base_refs、visibility 分布、断链/stale。
// 语义冲突、模组分支与正史的张力由 optimizer/helper 进一步判断；这里不声称语义正确。

import {
  enhancementRootOf,
  validatePageData,
} from './pages.mjs'

export function listFinalPages(context) {
  const root = enhancementRootOf(context)
  const port = context?.ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  if (!port.exists(root)) return []
  const pages = []
  for (const entry of port.readdir(root)) {
    if (!entry.isDirectory() || entry.name.startsWith('_')) continue
    const file = port.join(root, entry.name, 'page.json')
    if (!port.exists(file)) continue
    try {
      pages.push({ pageId: entry.name, file, relative: port.relative(context.cwd, file).replace(/\\/g, '/'), data: JSON.parse(port.readText(file)) })
    } catch (error) {
      pages.push({ pageId: entry.name, file, relative: port.relative(context.cwd, file).replace(/\\/g, '/'), data: null, readError: String(error?.message ?? error) })
    }
  }
  return pages
}

export function auditEnhancementPages(context) {
  const errors = []
  const warnings = []
  const pages = []
  const byBase = new Map()
  for (const page of listFinalPages(context)) {
    if (!page.data) {
      errors.push(`page 无法读取：${page.relative}（${page.readError ?? '未知错误'}）`)
      continue
    }
    const validation = validatePageData(context, page.pageId, page.data, { forFinalize: true })
    for (const message of validation.errors ?? []) errors.push(`${page.pageId}：${message}`)
    for (const message of validation.warnings ?? []) warnings.push(`${page.pageId}：${message}`)
    pages.push({
      pageId: page.pageId,
      profile: page.data.profile ?? null,
      status: page.data.status ?? null,
      baseSnapshot: page.data.base_snapshot_digest ?? null,
      entries: Array.isArray(page.data.entries) ? page.data.entries.length : 0,
      visibility: [...new Set((page.data.entries ?? []).map((entry) => entry?.visibility).filter(Boolean))],
      ok: validation.ok,
    })
    for (const entry of page.data.entries ?? []) {
      for (const ref of entry?.base_refs ?? []) {
        const sid = String(ref ?? '').replace(/^sid:/, '').trim()
        if (!sid) continue
        const list = byBase.get(sid) ?? []
        list.push({ pageId: page.pageId, entryId: entry.id ?? null, entryRole: entry.entry_role ?? null, visibility: entry.visibility ?? null })
        byBase.set(sid, list)
      }
    }
  }
  const sharedBaseRefs = [...byBase.entries()]
    .filter(([, refs]) => new Set(refs.map((item) => item.pageId)).size > 1)
    .map(([sid, refs]) => ({ sid, pages: [...new Set(refs.map((item) => item.pageId))], refs }))
  return {
    version: 1,
    ok: errors.length === 0,
    pages,
    sharedBaseRefs,
    errors,
    warnings,
  }
}
