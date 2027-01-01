// 面板写/删/导出/迁移黑盒用例：write/delete/export/migrate（真实 handlePanelRequest）。
import { panelView, receiptView, claimTicket, existsIn, listIn } from '../support.mjs'

export const id = 'panel-write-lifecycle'
export const description = '面板动作：write + delete + export + migrate（含产物落地与越界/迁移前置拒绝）'
export const covers = { tools: [], panelActions: ['write', 'delete', 'export', 'migrate'] }

const SOURCE_REL = '大肥鱼仓库/未分组/投递/稿.txt'

export async function run(ctx) {
  const ws = await ctx.makeWorkspace({
    name: 'panel-write-lifecycle',
    inbox: [{ path: '稿.txt', text: '第一行\n第二行\n第三行\n第四行\n第五行\n' }],
  })
  const plugin = await ctx.boot(ws)
  const panel = (action, body = {}) => ctx.panel(ws, action, body)
  const call = (tool, args) => ctx.tool(plugin, ws, tool, args)

  const scan = await panel('scan', {})
  const entries = scan.body?.data?.inventory?.entries ?? []
  const confirm = await panel('confirm', { selected: entries.filter((e) => e.selectable !== false).map((e) => e.id) })
  const draftClaim = await claimTicket(ctx, plugin, ws, { kind: 'draft', name: '拆解-精灵', op: 'create', summary: '为面板写准备拆解草稿' })
  const draft = await call('wb_draft_write', {
    name: '拆解-精灵',
    text: '### 精灵\n来源：' + SOURCE_REL + '#1-5\n完整拆解。',
    mode: 'create',
    reason: '覆盖已确认来源的五行',
    ticketId: draftClaim.ticketId,
  })
  const markdownOf = (title) => [
    '# ' + title,
    '简介：' + title + '的简介。',
    '详情：' + title + '的详情。',
    '用户原文：',
    SOURCE_REL + '#1-5',
    '> 第一行',
    'AI 补充：',
    '整理：按拆解草稿整理。',
  ].join('\n')

  const writeElf = await panel('write', {
    mode: 'create',
    target: { category: 'species', name: '精灵' },
    markdown: markdownOf('精灵'),
    reason: '面板从已确认来源创建精灵',
  })
  const writeDwarf = await panel('write', {
    mode: 'create',
    target: { category: 'species', name: '矮人' },
    markdown: markdownOf('矮人'),
    reason: '面板从已确认来源创建矮人',
  })
  const elfSid = writeElf.body?.data?.sid
  const dwarfSid = writeDwarf.body?.data?.sid
  ctx.token(elfSid, 'SID_ELF')
  ctx.token(dwarfSid, 'SID_DWARF')

  const deleted = await panel('delete', {
    sid: dwarfSid,
    baseRev: writeDwarf.body?.data?.rev ?? 1,
    reason: '面板删除矮人测试软删',
  })
  const docsAfterDelete = listIn(ws, '大肥鱼工作室/未分组/设定')
  const trashAfterDelete = listIn(ws, '大肥鱼工作室/未分组/工作区/回收站/未分组')

  const exportBook = await panel('export', { kind: 'book', format: 'html', outDir: '大肥鱼工作室/未分组/成品' })
  const exportMindmap = await panel('export', { kind: 'mindmap', format: 'html', outDir: '大肥鱼工作室/未分组/成品' })
  const exportOutside = await panel('export', { kind: 'book', format: 'html', outDir: '../外面' })
  const migrate = await panel('migrate', { dryRun: true })

  const view = (response, dataKeys, resultKeys = []) => panelView(response, dataKeys, resultKeys)
  return {
    scan: { ok: scan.body?.ok, inventoryEntries: entries.length, confirmOk: confirm.body?.ok },
    draft: receiptView(draft, ['file', 'name', 'bytes', 'mode', 'existed', 'spans']),
    writeElf: view(writeElf, ['sid', 'displayId', 'rev', 'file', 'created', 'warnings']),
    writeDwarf: view(writeDwarf, ['sid', 'displayId', 'rev', 'file', 'created', 'warnings']),
    deleted: view(deleted, ['sid', 'displayId', 'rev', 'movedTo', 'hard']),
    exportBook: view(exportBook, ['path', 'bytes', 'entries']),
    exportMindmap: view(exportMindmap, ['path', 'nodes', 'edges', 'bytes']),
    exportOutside: view(exportOutside, ['results', 'given']),
    migrate: view(migrate, ['ok', 'code', 'lines', 'dryRun']),
    state: {
      docsAfterDelete,
      trashAfterDelete,
      products: listIn(ws, '大肥鱼工作室/未分组/成品'),
    },
    checks: {
      panelWriteCreatesEntry: writeElf.body?.ok === true && writeDwarf.body?.ok === true && draft.ok === true,
      panelDeleteSoft: deleted.body?.ok === true && !docsAfterDelete.includes('种族与生命｜矮人.txt') && trashAfterDelete.length === 1,
      bookFilesExist: exportBook.body?.ok === true && existsIn(ws, '大肥鱼工作室/未分组/成品/世界书.json') && existsIn(ws, '大肥鱼工作室/未分组/成品/世界书.html'),
      mindmapFileExists: exportMindmap.body?.ok === true && existsIn(ws, '大肥鱼工作室/未分组/成品/世界书思维导图.html'),
      outsideExportRejected: exportOutside.body?.ok === false && !existsIn(ws, '外面/世界书.html'),
      migrateDryRunNoWrite: migrate.body?.ok === true && migrate.body?.data?.dryRun === true && !existsIn(ws, '大肥鱼工作室/创作台'),
    },
  }
}
