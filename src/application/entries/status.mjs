// 工作区状态（`wb_status`）：一眼回答"现在有几条、哪些组、产物出没出、下一步该干什么"。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-core-status
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

import { groupOptions } from '../workspace/index.mjs'
import { warn } from '../../kernel/index.mjs'
import { auditForContext } from '../diagnostics/index.mjs'
import { ticketStatus } from '../tickets/index.mjs'
import { listPendingApplyRecovery } from '../apply/index.mjs'
import { precheckWorkspace } from '../sources/index.mjs'
import { pageProfileDef, pageProfileDefs } from '../pages/index.mjs'
function filePortOf(context) {
  const port = context?.ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  return port
}
export function enhancementPagesOf(context) {
  const studioRoot = context?.dirs?.studioRoot
  if (!studioRoot) return []
  const root = filePortOf(context).join(studioRoot, '增强页')
  if (!filePortOf(context).exists(root)) return []
  const rows = []
  for (const entry of filePortOf(context).readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('_')) continue
    const finalFile = filePortOf(context).join(root, entry.name, 'page.json')
    const draftFile = filePortOf(context).join(root, '_draft', entry.name, 'page.json')
    const read = (file) => {
      try { return JSON.parse(filePortOf(context).readFileSync(file, 'utf8')) } catch { return null }
    }
    const finalData = filePortOf(context).exists(finalFile) ? read(finalFile) : null
    const draftData = filePortOf(context).exists(draftFile) ? read(draftFile) : null
    const data = finalData ?? draftData
    if (!data) continue
    const profileDef = pageProfileDef(context, data.profile)
    rows.push({
      pageId: entry.name,
      status: finalData ? 'final' : 'draft',
      profile: data.profile ?? null,
      templateKey: data.template_key ?? null,
      title: data.title ?? null,
      baseRev: data.base_rev ?? null,
      revision: Number(data.revision ?? 1),
      entries: Array.isArray(data.entries) ? data.entries.length : 0,
      entryList: (Array.isArray(data.entries) ? data.entries : []).map((entry) => ({
        id: entry?.id ?? null,
        title: entry?.title ?? '',
        content: entry?.content ?? '',
        entryRole: entry?.entry_role ?? null,
        visibility: entry?.visibility ?? null,
      })),
      visibilityOptions: Array.isArray(profileDef?.visibility) ? profileDef.visibility : [],
      hasDraft: filePortOf(context).exists(draftFile),
      hasFinal: Boolean(finalData),
      updatedAt: data.finalized_at ?? data.updated_at ?? null,
    })
  }
  return rows.sort((a, b) => String(a.pageId).localeCompare(String(b.pageId)))
}

function featuresOf(context) {
  if (context?.features && typeof context.features === 'object') return context.features
  const defaults = { read: true, search: true, write: true, delete: true, append: true, export: true, mindmap: false, graph: false, evolution: false, validate: true }
  try {
    const parsed = JSON.parse(filePortOf(context).readText(context.paths.features))
    for (const key of Object.keys(defaults)) if (typeof parsed?.[key] === 'boolean') defaults[key] = parsed[key]
    return defaults
  } catch {
    return defaults
  }
}
function daoOf(context) {
  const port = context?.ports?.db ?? null
  if (!port?.dao) throw new Error('缺少数据库端口（context.ports.db.dao）。')
  return port.dao
}


export function workspaceStatus(context) {
  const db = context.db
  const gid = context.groupId

  let counts = null
  let groups = []
  const stats = context.ports.workspace.groupCountsV2(context)
  counts = { entries: stats.current, all: stats.all }
  groups = stats.rows.map(({ gid, name, dir, archived, entries }) => ({ gid, name, dir, archived, entries }))

  const products = {
    book: ['世界书.html', '世界书.json'].some((name) => filePortOf(context).exists(filePortOf(context).join(context.dirs.results, name))),
    mindmap: filePortOf(context).exists(filePortOf(context).join(context.dirs.results, '世界书思维导图.html')),
    graph: filePortOf(context).exists(filePortOf(context).join(context.dirs.results, '知识图谱.html')),
  }
  const inventoryFile = filePortOf(context).join(context.paths.logs, '清单.json')
  const manifestFile = filePortOf(context).join(context.paths.logs, '来源清单.json')
  const pipeline = {
    hasInventory: filePortOf(context).exists(inventoryFile),
    hasManifest: filePortOf(context).exists(manifestFile),
  }
  const features = featuresOf(context)

  const structureLostAt = db ? daoOf(context).getMeta(db, 'structure_lost_at') : null

  const nativeAccess = auditForContext(context)
  const warnings = []

  if (nativeAccess?.writeHigh) {
    const counts = nativeAccess.counts ?? {}
    warnings.push(
      warn(
        'NATIVE_WRITE_HIGH',
        `本次会话有 ${counts.writeManaged} 次原生工具（write/edit/pwsh 写动作）直接改受管目录，` +
          '这些写入没有台账、没有 rev、没有保真校验 —— 删改在台账里是不可见的。' +
          (counts.writeSamples?.length ? `样例：${counts.writeSamples.slice(0, 2).join('；')}` : ''),
      ),
    )
  }
  if (nativeAccess?.high) {
    const counts = nativeAccess.counts ?? {}
    warnings.push(
      warn(
        'NATIVE_ACCESS_HIGH',
        `本次会话有 ${counts.managed} 次原生工具（read ${counts.readManaged} / shell ${counts.shellManaged}）直接碰到受管目录，` +
          `超过阈值 ${nativeAccess.threshold}。这些调用没有锁、没有台账、rev 不参与三判 —— 删减会不可见。` +
          (counts.samples?.length ? `最近样本：${counts.samples.slice(0, 2).join('；')}` : ''),
      ),
    )
  }

  let applyRecovery = []
  try {
    applyRecovery = listPendingApplyRecovery({ dataDir: context.config?.dataDir ?? null, cwd: context.cwd, ports: context.ports })
  } catch {
    applyRecovery = []
  }
  if (applyRecovery.length > 0) {
    warnings.push(warn('APPLY_RECOVERY_PENDING', `有 ${applyRecovery.length} 个未完成的 apply 批次待恢复：${applyRecovery.map((item) => `${item.batchId}(${item.status})`).slice(0, 3).join('、')}。请先按恢复 runbook 人工处理，不要重复 apply。`))
  }

  let next = null
  if (!pipeline.hasManifest) next = '还没有确认过的来源：请用户在面板「载入」里生成清单并提交确认（工具面不替人挑选来源）。'
  else if (!counts || Number(counts.entries) === 0) next = '来源已确认但还没有条目：wb_list 看空目录 → wb_write{action:"create"} 建第一条。'
  else if (!products.book) next = '条目有了、成品还没出：wb_validate{scope:"chapter"} 过一遍，再 wb_export_book{format:"html"}。'

  else next = '成品已出：继续增量（wb_search{mode:"index"} 看目录，再对着清单里还没落成条目的来源补写）或 wb_export_book 重新导出。'

  return {
    cwd: context.cwd,
    group: gid,
    counts,
    groups,
    products,
    pipeline,
    features,

    structure: { state: structureLostAt ? 'lost' : 'ok', lostAt: structureLostAt },

    allowed: Object.entries(features).filter(([, on]) => on === true).map(([key]) => key),

    panel: context.config?.panelRoute ?? null,

    nativeAccess,

    tickets: ticketStatus({ context, sessionId: context.sessionId ?? null }),
    precheck: precheckWorkspace(context),
    applyRecovery,
    enhancementPages: enhancementPagesOf(context),
    pageProfiles: Object.keys(pageProfileDefs(context)),
    warnings,
    next,
  }
}
