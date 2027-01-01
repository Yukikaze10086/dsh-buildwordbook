// 只读面黑盒用例：目录/搜索/切片/演变/状态/校验（显式 V2 + 生产约束）。
import { receiptView, pick, warningCodes } from '../support.mjs'

export const id = 'read-validate'
export const description = '只读面：wb_list/wb_search/wb_read/wb_lineage/wb_status/wb_validate'
export const covers = { tools: ['wb_list', 'wb_search', 'wb_read', 'wb_lineage', 'wb_status', 'wb_validate'], panelActions: [] }

const ANGEL = '# 天使\n简介：有翼的天使。\n详情：来自天界。'
const DEMON = '# 恶魔\n简介：深渊的恶魔。\n详情：来自深渊。'

export async function run(ctx) {
  const ws = await ctx.makeWorkspace({
    name: 'read-validate',
    settings: [
      { name: '天使', category: 'species', text: ANGEL },
      { name: '恶魔', category: 'species', text: DEMON },
    ],
  })
  const plugin = await ctx.boot(ws)
  const sid = ws.seeds[0].sid
  const list = await ctx.tool(plugin, ws, 'wb_list', {})
  const listDeleted = await ctx.tool(plugin, ws, 'wb_list', { includeDeleted: true, limit: 10 })
  const searchContent = await ctx.tool(plugin, ws, 'wb_search', { q: '天使', mode: 'content' })
  const searchIndex = await ctx.tool(plugin, ws, 'wb_search', { mode: 'index' })
  const readBrief = await ctx.tool(plugin, ws, 'wb_read', { detail: 'brief', sid })
  const readFull = await ctx.tool(plugin, ws, 'wb_read', { detail: 'full', sid })
  const readChildren = await ctx.tool(plugin, ws, 'wb_read', { detail: 'children', sid })
  const validateChapter = await ctx.tool(plugin, ws, 'wb_validate', { scope: 'chapter' })
  const validateCandidate = await ctx.tool(plugin, ws, 'wb_validate', {
    scope: 'entry',
    sid,
    text: '# 候选天使\n简介：候选简介。\n详情：候选详情。',
  })
  const history = await ctx.tool(plugin, ws, 'wb_lineage', { action: 'history', sid })
  const revision = await ctx.tool(plugin, ws, 'wb_lineage', { action: 'revision', sid, rev: 1 })
  const timeline = await ctx.tool(plugin, ws, 'wb_lineage', { action: 'timeline', sid })
  const allOut = await ctx.tool(plugin, ws, 'wb_lineage', { action: 'all', out: '大肥鱼工作室/未分组/成品/演变时间线.md' })
  const entities = await ctx.tool(plugin, ws, 'wb_lineage', { action: 'entities' })
  const status = await ctx.tool(plugin, ws, 'wb_status', {})

  const viewOf = (receipt, keys) => receiptView(receipt, keys)
  return {
    list: viewOf(list, ['group', 'total', 'children', 'hasEntries', 'categories']),
    listDeleted: viewOf(listDeleted, ['group', 'total', 'children', 'hasEntries', 'categories']),
    searchContent: viewOf(searchContent, ['mode', 'total', 'returned', 'truncated', 'hits']),
    searchIndex: viewOf(searchIndex, ['mode', 'total', 'returned', 'rows']),
    readBrief: viewOf(readBrief, ['markdown', 'watermark', 'ref', 'rev', 'has_children', 'children_count', 'category', 'provenance']),
    readFull: viewOf(readFull, ['markdown', 'watermark', 'ref', 'rev', 'has_children', 'children_count', 'category', 'provenance']),
    readChildren: viewOf(readChildren, ['markdown', 'ref', 'rev', 'has_children', 'children', 'provenance']),
    validateChapter: {
      ...viewOf(validateChapter, ['scope', 'deterministic', 'consistency', 'fidelity', 'style', 'report']),
      conflicts: (validateChapter.data?.conflicts ?? []).map((c) => ({ code: c.code, entry: c.entry ?? null })),
      workOrderCount: (validateChapter.data?.workOrder ?? []).length,
    },
    validateCandidate: viewOf(validateCandidate, ['scope', 'ref', 'deterministic', 'candidate', 'style', 'report']),
    history: viewOf(history, ['entry', 'total', 'revisions']),
    revision: viewOf(revision, ['entry', 'revision']),
    timeline: viewOf(timeline, ['timeline', 'basis', 'ref']),
    lineageAllOut: {
      ...viewOf(allOut, ['path', 'bytes']),
      timelineCount: (allOut.data?.timeline ?? []).length,
      outputExists: await import('node:fs').then((fs) => fs.existsSync(ws.cwd + '/大肥鱼工作室/未分组/成品/演变时间线.md')),
    },
    entities: viewOf(entities, ['ok', 'entities', 'total']),
    status: viewOf(status, ['group', 'counts', 'groups', 'products', 'structure', 'allowed', 'features', 'panel', 'precheck']),
  }
}
