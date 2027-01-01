// 图谱与按需注入黑盒用例：wb_graph_link link/unlink/rebuild-mentions + wb_export_graph query/stats/export + wb_brief。
import { receiptView, claimTicket, existsIn } from '../support.mjs'

export const id = 'graph-and-brief'
export const description = 'wb_graph_link 全动作 + wb_export_graph 全动作 + wb_brief（关系注入）'
export const covers = { tools: ['wb_graph_link', 'wb_export_graph', 'wb_brief'], panelActions: [] }

const ANGEL = '# 天使\n简介：有翼的天使。\n详情：来自天界。'
const DEMON = '# 恶魔\n简介：深渊的恶魔。\n详情：来自深渊。'

export async function run(ctx) {
  const ws = await ctx.makeWorkspace({
    name: 'graph-and-brief',
    settings: [
      { name: '天使', category: 'species', text: ANGEL },
      { name: '恶魔', category: 'species', text: DEMON },
    ],
  })
  const plugin = await ctx.boot(ws)
  const call = (tool, args) => ctx.tool(plugin, ws, tool, args)
  const claim = (target) => claimTicket(ctx, plugin, ws, target)
  const angel = ws.seeds[0].sid
  const demon = ws.seeds[1].sid
  ctx.token(angel, 'SID_ANGEL')
  ctx.token(demon, 'SID_DEMON')

  const linked = await call('wb_graph_link', {
    action: 'link',
    source: { sid: angel },
    target: { sid: demon },
    relation: { core: 'aligns', label: '同伴' },
    reason: '同属天界阵营',
    ticketId: (await claim({ sid: angel, op: 'update', summary: '建立天使与恶魔的关系' })).ticketId,
  })
  const query1 = await call('wb_export_graph', { action: 'query', sid: angel, depth: 1 })
  const query2 = await call('wb_export_graph', { action: 'query', sid: angel, depth: 2, core: 'aligns' })
  const stats1 = await call('wb_export_graph', { action: 'stats' })
  const briefWithEdge = await call('wb_brief', { names: ['天使'], depth: 1, budgetTokens: 800 })
  const briefTight = await call('wb_brief', { scene: '天使与恶魔对峙', depth: 1, budgetTokens: 8 })
  const exportGraph = await call('wb_export_graph', {
    action: 'export',
    ticketId: (await claim({ kind: 'group', gid: '00', op: 'export', summary: '导出知识图谱' })).ticketId,
  })
  const unlinkMissingLabel = await call('wb_graph_link', {
    action: 'unlink',
    source: { sid: angel },
    target: { sid: demon },
    relation: { core: 'aligns' },
    ticketId: (await claim({ sid: angel, op: 'update', summary: '尝试按核心关系删边' })).ticketId,
  })
  const unlinked = await call('wb_graph_link', {
    action: 'unlink',
    source: { sid: angel },
    target: { sid: demon },
    relation: { core: 'aligns', label: '同伴' },
    ticketId: (await claim({ sid: angel, op: 'update', summary: '删除同伴关系' })).ticketId,
  })
  const rebuilt = await call('wb_graph_link', { action: 'rebuild-mentions' })
  const stats2 = await call('wb_export_graph', { action: 'stats' })

  const view = (receipt, keys) => receiptView(receipt, keys)
  const nameOfDisplay = (display) => {
    for (const seed of ws.seeds) {
      if (display && String(display).includes(seed.sid)) return seed.name
    }
    return String(display)
  }
  const stableNames = (a, b) => [nameOfDisplay(a), nameOfDisplay(b)].sort()
  const stableRelationEdge = (edge) => {
    const ends = stableNames(edge.from ?? edge.source, edge.to ?? edge.target)
    if (edge.from !== undefined) return { ...edge, from: ends[0], to: ends[1] }
    return { ...edge, source: ends[0], target: ends[1] }
  }
  const linkedView = view(linked, ['core', 'label', 'symmetric'])
  const linkedEnds = stableNames(linked.data?.source, linked.data?.target)
  linkedView.data.source = linkedEnds[0]
  linkedView.data.target = linkedEnds[1]
  const queryView = (receipt) => {
    const out = view(receipt, ['root', 'nodes', 'edges', 'truncated', 'depth'])
    out.data.edges = (receipt.data?.edges ?? []).map(stableRelationEdge)
    return out
  }
  const briefWithEdgeView = view(briefWithEdge, ['tokens', 'budgetTokens', 'nodes', 'dropped', 'search'])
  briefWithEdgeView.data.edges = (briefWithEdge.data?.edges ?? []).map(stableRelationEdge)
  // 对称关系的正文展示行方向不稳定（存储层无序），这里只保留节点注入块；关系由 edges 断言。
  briefWithEdgeView.data.text = String(briefWithEdge.data?.text ?? '').split('\n').filter((line) => !line.includes('--[')).join('\n')
  return {
    linked: linkedView,
    query1: queryView(query1),
    query2: queryView(query2),
    stats1: view(stats1, ['nodes', 'edges', 'byCore']),
    briefWithEdge: briefWithEdgeView,
    briefTight: view(briefTight, ['text', 'tokens', 'budgetTokens', 'nodes', 'edges', 'dropped']),
    exportGraph: view(exportGraph, ['path', 'nodes', 'edges', 'bytes']),
    unlinkMissingLabel: view(unlinkMissingLabel, ['removed', 'hint', 'existing']),
    unlinked: view(unlinked, ['removed', 'hint']),
    rebuilt: view(rebuilt, ['inserted', 'entries', 'skippedShortNames', 'removed']),
    stats2: view(stats2, ['nodes', 'edges', 'byCore']),
    checks: {
      linkVisible: linked.ok && query1.data?.edges?.length === 1 && query2.data?.edges?.length === 1,
      briefHasRelation: briefWithEdge.ok && briefWithEdge.data?.edges?.length === 1,
      briefTrimsUnderBudget: briefTight.ok && briefTight.data?.tokens <= briefTight.data?.budgetTokens,
      graphHtmlExists: exportGraph.ok && existsIn(ws, exportGraph.data.path),
      unlinkRequiresLabel: unlinkMissingLabel.ok && unlinkMissingLabel.data?.removed === 0,
      unlinkRemoved: unlinked.ok && unlinked.data?.removed === 1 && stats2.data?.edges === 0,
      rebuildMentions: rebuilt.ok && rebuilt.data?.entries === 2,
    },
  }
}