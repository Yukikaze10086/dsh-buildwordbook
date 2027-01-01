// 来源/草稿/成品导出黑盒用例：真实扫描确认 → 草稿三模式 → wb_sources 全动作 → 三种导出与越界拒绝。
import { receiptView, claimTicket, pick, existsIn, listIn } from '../support.mjs'

export const id = 'sources-drafts-exports'
export const description = 'wb_sources 全动作 + wb_draft_write/read + wb_export_book/wb_export_mindmap（含越界拒绝）'
export const covers = { tools: ['wb_sources', 'wb_draft_write', 'wb_draft_read', 'wb_export_book', 'wb_export_mindmap'], panelActions: [] }

const SOURCE_REL = '大肥鱼仓库/未分组/投递/稿.txt'
const DRAFT = '### 天使\n来源：' + SOURCE_REL + '#1-5\n完整拆解。'

export async function run(ctx) {
  const ws = await ctx.makeWorkspace({
    name: 'sources-drafts-exports',
    inbox: [{ path: '稿.txt', text: '第一行\n第二行\n第三行\n第四行\n第五行\n' }],
  })
  const plugin = await ctx.boot(ws)
  const call = (tool, args) => ctx.tool(plugin, ws, tool, args)
  const panel = (action, body = {}) => ctx.panel(ws, action, body)
  const claim = (target) => claimTicket(ctx, plugin, ws, target)

  const scan = await panel('scan', {})
  const entries = scan.body?.data?.inventory?.entries ?? []
  const confirm = await panel('confirm', { selected: entries.filter((e) => e.selectable !== false).map((e) => e.id) })

  const sourcesList = await call('wb_sources', { action: 'list' })
  const sourcesCheck = await call('wb_sources', { action: 'check', path: SOURCE_REL })
  const sourcesText = await call('wb_sources', { action: 'text', path: SOURCE_REL, from: 1, to: 3 })
  const declared = await call('wb_sources', {
    action: 'declare',
    path: SOURCE_REL,
    from: 1,
    to: 2,
    origin: 'author',
    intent: 'assertion',
    authority: 'provisional',
    scope: 'global',
    note: '确认前两行来自作者',
    reason: '记录来源声明意图',
  })
  const declarations = await call('wb_sources', { action: 'declarations', path: SOURCE_REL })
  const draftCreate = await call('wb_draft_write', {
    name: '拆解-天使',
    text: '### 天使\n来源：' + SOURCE_REL + '#1-2\n前半拆解。',
    mode: 'create',
    reason: '拆解来源前两行',
    ticketId: (await claim({ kind: 'draft', name: '拆解-天使', op: 'create', summary: '创建拆解草稿' })).ticketId,
  })
  const draftAppend = await call('wb_draft_write', {
    name: '拆解-天使',
    text: '### 天使\n来源：' + SOURCE_REL + '#3-5\n后半拆解。',
    mode: 'append',
    reason: '追加拆解后半段',
    ticketId: (await claim({ kind: 'draft', name: '拆解-天使', op: 'append', summary: '追加拆解草稿' })).ticketId,
  })
  const draftReplace = await call('wb_draft_write', {
    name: '拆解-天使',
    text: DRAFT,
    mode: 'replace',
    reason: '合并覆盖整段来源',
    ticketId: (await claim({ kind: 'draft', name: '拆解-天使', op: 'update', summary: '替换拆解草稿' })).ticketId,
  })
  const draftList = await call('wb_draft_read', {})
  const draftByName = await call('wb_draft_read', { name: '拆解-天使' })
  const draftByEntity = await call('wb_draft_read', { entity: '天使' })

  const sourceMarkdown = (title, categoryName) => [
    '# ' + title,
    '简介：' + title + '的简介。',
    '详情：' + title + '的详情。',
    '用户原文：',
    SOURCE_REL + '#1-5',
    '> 第一行',
    'AI 补充：',
    '整理：按拆解草稿整理。',
  ].join('\n')
  const writtenAngel = await panel('write', {
    mode: 'create',
    target: { category: 'species', name: '天使' },
    markdown: sourceMarkdown('天使', '种族与生命'),
    reason: '从已确认来源创建天使条目',
  })
  const writtenElf = await panel('write', {
    mode: 'create',
    target: { category: 'species', name: '精灵' },
    markdown: sourceMarkdown('精灵', '种族与生命'),
    reason: '从已确认来源创建精灵条目',
  })

  const exportClaim = async (summary) => (await claim({ kind: 'group', gid: '00', op: 'export', summary })).ticketId
  const bookJson = await call('wb_export_book', { format: 'json', outDir: '大肥鱼工作室/未分组/成品', ticketId: await exportClaim('导出世界书 JSON') })
  const bookHtml = await call('wb_export_book', { format: 'html', outDir: '大肥鱼工作室/未分组/成品', ticketId: await exportClaim('导出世界书 HTML') })
  const bookMd = await call('wb_export_book', { format: 'markdown', outDir: '大肥鱼工作室/未分组/成品', ticketId: await exportClaim('导出世界书 Markdown') })
  const outside = await call('wb_export_book', {
    format: 'json',
    outDir: '大肥鱼工作室/未分组/设定',
    ticketId: await exportClaim('越界导出应被拒'),
  })

  const mindmaps = {}
  for (const format of ['html', 'mermaid', 'freemind', 'md', 'json']) {
    const receipt = await call('wb_export_mindmap', {
      format,
      out: '大肥鱼工作室/未分组/成品',
      ticketId: await exportClaim('导出思维导图 ' + format),
    })
    mindmaps[format] = {
      ...receiptView(receipt, ['path', 'nodes', 'edges', 'bytes']),
      fileExists: receipt.ok ? existsIn(ws, receipt.data.path) : false,
    }
  }

  const relabelClaim = await claim({ kind: 'manifest', op: 'update', summary: '修正来源角色' })
  const relabeled = await call('wb_sources', {
    action: 'relabel',
    path: SOURCE_REL,
    role: 'assistant-restate',
    reason: '来源角色判据修正（导出完成后执行，避免改变已确认来源的用户原文层）',
    ticketId: relabelClaim.ticketId,
  })

  const view = (receipt, keys) => receiptView(receipt, keys)
  const docs = listIn(ws, '大肥鱼工作室/未分组/设定')
  const products = listIn(ws, '大肥鱼工作室/未分组/成品')
  return {
    scan: { ok: scan.body?.ok, inventoryEntries: entries.length, confirmOk: confirm.body?.ok, confirmed: confirm.body?.data?.confirmed ?? null },
    sourcesList: view(sourcesList, ['ok', 'hasManifest', 'total', 'counts', 'sources', 'hint']),
    sourcesCheck: view(sourcesCheck, ['ok', 'found', 'source', 'counts']),
    sourcesText: view(sourcesText, ['ok', 'path', 'file', 'kind', 'totalLines', 'range', 'chars', 'text', 'truncated', 'nextRange']),
    declared: view(declared, ['ok', 'declared', 'total', 'note']),
    declarations: view(declarations, ['ok', 'items', 'total', 'file', 'note']),
    relabeled: view(relabeled, ['ok', 'changed', 'path', 'oldRole', 'role', 'audit', 'auditFile']),
    draftCreate: view(draftCreate, ['file', 'name', 'bytes', 'mode', 'existed', 'spans', 'reason']),
    draftAppend: view(draftAppend, ['file', 'name', 'bytes', 'mode', 'existed', 'spans', 'reason']),
    draftReplace: view(draftReplace, ['file', 'name', 'bytes', 'mode', 'existed', 'spans', 'reason']),
    draftList: view(draftList, ['files', 'total']),
    draftByName: view(draftByName, ['name', 'file', 'chars', 'bytes', 'range', 'text', 'truncated', 'nextRange']),
    draftByEntity: view(draftByEntity, ['entity', 'drafts', 'total', 'totalChars', 'truncated']),
    panelWrites: [writtenAngel, writtenElf].map((r) => ({
      ok: r.body?.ok,
      sid: r.body?.data?.sid ? '<SID>' : null,
      rev: r.body?.data?.rev ?? null,
      created: r.body?.data?.created ?? null,
      warnings: (r.body?.data?.warnings ?? []).map((w) => w.code),
    })),
    bookJson: view(bookJson, ['path', 'bytes', 'entries', 'store']),
    bookHtml: view(bookHtml, ['path', 'bytes', 'entries']),
    bookMd: view(bookMd, ['path', 'bytes', 'entries']),
    outside: view(outside, ['results', 'given']),
    mindmaps,
    state: {
      docs,
      products,
      bookFiles: ['世界书.json', '世界书.html', '世界书.md'].map((name) => [name, existsIn(ws, '大肥鱼工作室/未分组/成品/' + name)]),
      outsideRejected: outside.ok === false && outside.code === 'INVALID_NAME' && !docs.includes('世界书.json'),
      draftFileExists: existsIn(ws, '大肥鱼工作室/未分组/工作区/草稿/拆解/拆解-天使.md'),
    },
    checks: {
      allFiveMindmapsExist: Object.values(mindmaps).every((m) => m.ok && m.fileExists),
      validBookExportsExist: bookJson.ok && bookHtml.ok && bookMd.ok && existsIn(ws, '大肥鱼工作室/未分组/成品/世界书.json') && existsIn(ws, '大肥鱼工作室/未分组/成品/世界书.html') && existsIn(ws, '大肥鱼工作室/未分组/成品/世界书.md'),
      outsideWriteBlocked: outside.ok === false && outside.code === 'INVALID_NAME',
    },
  }
}