// 面板只读/设置/目录动作黑盒用例（真实 handlePanelRequest）：11 个面板动作。
import { panelView, pick } from '../support.mjs'

export const id = 'panel-read-surface'
export const description = '面板动作：status/list/read/validate/features/groups/locate/revisions/catalog/ai_info/declarations + 冻结 page/completerGrant'
export const covers = {
  tools: [],
  panelActions: ['status', 'list', 'read', 'validate', 'features', 'groups', 'locate', 'revisions', 'catalog', 'ai_info', 'declarations', 'page', 'completerGrant'],
}

const ANGEL = '# 天使\n简介：有翼的天使。\n详情：来自天界。'
const DEMON = '# 恶魔\n简介：深渊的恶魔。\n详情：来自深渊。'

export async function run(ctx) {
  const ws = await ctx.makeWorkspace({
    name: 'panel-read-surface',
    settings: [
      { name: '天使', category: 'species', text: ANGEL },
      { name: '恶魔', category: 'species', text: DEMON },
    ],
  })
  const panel = (action, body = {}) => ctx.panel(ws, action, body)
  const sid = ws.seeds[0].sid
  ctx.token(sid, 'SID_ANGEL')

  const status = await panel('status', {})
  const list = await panel('list', {})
  const read = await panel('read', { sid })
  const validate = await panel('validate', { scope: 'entry', sid })
  const featuresGet = await panel('features', {})
  const featuresOff = await panel('features', { patch: { mindmap: false } })
  const featuresOn = await panel('features', { patch: { mindmap: true } })
  const groups = await panel('groups', {})
  const locate = await panel('locate', {})
  const revisions = await panel('revisions', { sid })
  const catalog = await panel('catalog', {})
  const aiInfo = await panel('ai_info', {})
  const declarations = await panel('declarations', {})
  const page = await panel('page', { pageAction: 'list' })
  const completerGrant = await panel('completerGrant', {})

  const view = (response, dataKeys, resultKeys = []) => panelView(response, dataKeys, resultKeys)
  const catalogData = catalog.body?.data ?? {}
  const catalogView = {
    ...panelView(catalog, ['ok']),
    order: catalogData.order ?? [],
    panelTool: catalogData.panelTool ?? null,
    categories: (catalogData.categories ?? []).map((c) => ({ id: c.id, toolCount: (c.tools ?? []).length })),
    tools: (catalogData.tools ?? []).map((t) => ({ tool: t.tool, category: t.category, actions: t.actions, feature: t.feature })),
  }
  return {
    status: view(status, ['version', 'paths', 'group', 'groups', 'counts', 'products', 'features', 'featureOrder', 'featuresFile', 'delegation', 'optimizerLedger', 'precheck', 'applyRecovery', 'optimizerSignal']),
    list: view(list, ['mode', 'total', 'returned', 'truncated', 'rows']),
    read: view(read, ['markdown', 'watermark', 'ref', 'rev', 'has_children', 'children_count', 'category', 'provenance']),
    validate: view(validate, ['scope', 'ref', 'deterministic', 'candidate', 'style', 'report']),
    featuresGet: view(featuresGet, ['features']),
    featuresOff: view(featuresOff, ['features', 'changed', 'rejected', 'featuresFile']),
    featuresOn: view(featuresOn, ['features', 'changed', 'rejected', 'featuresFile']),
    groups: view(groups, ['groups', 'total', 'current', 'allGroups', 'bound']),
    locate: view(locate, ['workspace', 'group', 'bound', 'bindings']),
    revisions: view(revisions, ['entry', 'total', 'revisions']),
    catalog: catalogView,
    aiInfo: view(aiInfo, ['ok', 'sessionId', 'model', 'defaultModel', 'canSelectModel', 'canSelectParentModel', 'modelRoutes', 'catalog', 'balance', 'usage', 'usageSessions', 'available', 'dbRecorded']),
    declarations: view(declarations, ['ok', 'items', 'total', 'file']),
    checks: {
      allOk: [status, list, read, validate, featuresGet, featuresOff, featuresOn, groups, locate, revisions, catalog, aiInfo, declarations].every((r) => r.body?.ok === true),
      featureToggleRoundTrip: featuresOff.body?.data?.changed?.[0] === 'mindmap' && featuresOn.body?.data?.changed?.[0] === 'mindmap' && featuresOn.body?.data?.features?.mindmap === true,
      locateHidesForeignBindings: locate.body?.ok === true && Object.keys(locate.body?.data?.bindings ?? {}).length <= 1,
    },
  }
}
