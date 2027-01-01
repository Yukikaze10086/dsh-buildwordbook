// 维护面黑盒用例：move/move-batch/merge/alias + delete/restore + groups 全动作（显式 V2 + 严格票据）。
import { receiptView, claimTicket, existsIn, listIn } from '../support.mjs'

export const id = 'maintenance-lifecycle'
export const description = 'wb_move 全动作 + wb_delete/wb_restore + wb_groups list/create/rename/promote/archive'
export const covers = { tools: ['wb_move', 'wb_delete', 'wb_restore', 'wb_groups'], panelActions: [] }

const doc = (title, categoryName) => '#' + ' ' + title + '\n简介：' + title + '的简介。\n详情：' + categoryName + '的详情。'

export async function run(ctx) {
  const ws = await ctx.makeWorkspace({
    name: 'maintenance-lifecycle',
    settings: [
      { name: '天使', category: 'species', text: doc('天使', '天界') },
      { name: '恶魔', category: 'species', text: doc('恶魔', '深渊') },
      { name: '龙王', category: 'species', text: doc('龙王', '海域') },
      { name: '精灵', category: 'species', text: doc('精灵', '森林') },
    ],
  })
  const plugin = await ctx.boot(ws)
  const call = (tool, args) => ctx.tool(plugin, ws, tool, args)
  const claim = (target) => claimTicket(ctx, plugin, ws, target)
  const [angel, demon, dragon, elf] = ws.seeds.map((seed) => seed.sid)
  ctx.token(angel, 'SID_ANGEL')
  ctx.token(demon, 'SID_DEMON')
  ctx.token(dragon, 'SID_DRAGON')
  ctx.token(elf, 'SID_ELF')

  const moved = await call('wb_move', {
    action: 'move',
    sid: angel,
    baseRev: 1,
    newName: '炽天使',
    reason: '统一命名：天使改炽天使',
    ticketId: (await claim({ sid: angel, op: 'move', summary: '改名炽天使' })).ticketId,
  })
  const aliasAdd = await call('wb_write', {
    action: 'update',
    sid: angel,
    baseRev: 2,
    markdown: '# 炽天使\n简介：炽天使的简介。\n详情：天界的详情。',
    alias: ['六翼'],
    reason: '增加检索别名六翼',
    ticketId: (await claim({ sid: angel, op: 'update', baseRev: 2, summary: '增加别名' })).ticketId,
  })
  const aliasRemoved = await call('wb_move', {
    action: 'alias',
    sid: angel,
    remove: ['六翼'],
    reason: '移除不再使用的别名',
    ticketId: (await claim({ sid: angel, op: 'update', summary: '删除别名' })).ticketId,
  })
  const movedBatch = await call('wb_move', {
    action: 'move-batch',
    atomic: true,
    reason: '批量换分类与改名',
    targets: [
      { sid: demon, baseRev: 1, newCategory: 'organization' },
      { sid: dragon, baseRev: 1, newName: '龙皇' },
    ],
  })
  const mergePreview = await call('wb_move', {
    action: 'merge',
    preview: true,
    target: { sid: demon },
    sources: [{ sid: dragon }],
    baseRev: 2,
    reason: '预览重复合并',
  })
  const merged = await call('wb_move', {
    action: 'merge',
    target: { sid: demon },
    sources: [{ sid: dragon }],
    baseRev: 2,
    reason: '合并龙皇到恶魔并保留重定向',
  })

  const badDelete = await call('wb_delete', { sid: elf, baseRev: 1, reason: '无票删除应被拒' })
  const deleted = await call('wb_delete', {
    sid: elf,
    baseRev: 1,
    reason: '软删精灵测试恢复',
    ticketId: (await claim({ sid: elf, op: 'delete', summary: '软删精灵' })).ticketId,
  })
  const docsAfterDelete = listIn(ws, '大肥鱼工作室/未分组/设定')
  const trashAfterDelete = listIn(ws, '大肥鱼工作室/未分组/工作区/回收站/未分组')
  const restored = await call('wb_restore', {
    sid: elf,
    reason: '恢复误删的精灵',
    ticketId: (await claim({ name: '精灵', category: 'species', op: 'restore', summary: '恢复精灵' })).ticketId,
  })
  const readRestored = await call('wb_read', { detail: 'full', sid: elf })

  const groupsList = await call('wb_groups', { action: 'list' })
  const groupCreate = await call('wb_groups', {
    action: 'create',
    name: '第二卷',
    dir: '第二卷',
    ticketId: (await claim({ kind: 'group', gid: '*', op: 'create', summary: '创建第二卷' })).ticketId,
  })
  const groupRename = await call('wb_groups', {
    action: 'rename',
    gid: '01',
    name: '北境卷',
    ticketId: (await claim({ kind: 'group', gid: '01', op: 'update', summary: '改名北境卷' })).ticketId,
  })
  const groupPromote = await call('wb_groups', {
    action: 'promote',
    gid: '01',
    reason: '临时组转正',
    ticketId: (await claim({ kind: 'group', gid: '01', op: 'update', summary: '转正临时组' })).ticketId,
  })
  const groupArchive = await call('wb_groups', {
    action: 'archive',
    gid: '01',
    reason: '本卷不再维护',
    ticketId: (await claim({ kind: 'group', gid: '01', op: 'update', summary: '归档第二卷' })).ticketId,
  })

  const view = (receipt, keys) => receiptView(receipt, keys)
  return {
    moved: view(moved, ['sid', 'displayId', 'rev', 'file', 'created']),
    aliasAdd: view(aliasAdd, ['sid', 'rev', 'aliases']),
    aliasRemoved: view(aliasRemoved, ['sid', 'displayId', 'removed', 'aliases']),
    movedBatch: view(movedBatch, ['batchId', 'total', 'moved', 'failed', 'atomic', 'rolledBack']),
    mergePreview: view(mergePreview, ['preview', 'target', 'sources', 'merged', 'baseRevRequired', 'redirectsPlanned', 'sidRedirectsPlanned', 'relationsToMigrate', 'relationsToDrop']),
    merged: view(merged, ['target', 'merged', 'redirects', 'sidRedirects', 'relationsMigrated', 'relationsDropped']),
    badDelete: view(badDelete, []),
    deleted: view(deleted, ['sid', 'displayId', 'rev', 'movedTo', 'hard']),
    restored: view(restored, ['sid', 'displayId', 'rev', 'restoredFrom', 'file', 'relationsRestored']),
    readRestored: view(readRestored, ['markdown', 'rev', 'ref']),
    groupsList: view(groupsList, ['groups', 'total', 'current']),
    groupCreate: view(groupCreate, ['created', 'groups', 'note']),
    groupRename: view(groupRename, ['groups']),
    groupPromote: view(groupPromote, ['promoted', 'groups', 'note']),
    groupArchive: view(groupArchive, ['archived', 'groups', 'note']),
    state: {
      docsAfterDelete,
      trashAfterDelete,
      docsAfterRestore: listIn(ws, '大肥鱼工作室/未分组/设定'),
      groupDirCreated: existsIn(ws, '大肥鱼仓库/第二卷/投递') && existsIn(ws, '大肥鱼工作室/第二卷/设定'),
      groupDirAfterArchive: existsIn(ws, '大肥鱼工作室/第二卷/设定'),
    },
    checks: {
      deleteBlockedWithoutTicket: badDelete.ok === false && badDelete.code === 'TICKET_REQUIRED',
      softDeleteMovedToTrash: deleted.ok && !docsAfterDelete.includes('种族与生命｜精灵.txt') && trashAfterDelete.some((name) => name.includes('精灵')),
      restoreBringsBack: restored.ok && readRestored.ok && listIn(ws, '大肥鱼工作室/未分组/设定').includes('种族与生命｜精灵.txt'),
      batchMovedBoth: movedBatch.ok && movedBatch.data?.moved?.length === 2,
      mergeRedirectsSource: merged.ok && merged.data?.merged === 1,
      groupLifecycle: groupCreate.ok && groupRename.ok && groupPromote.ok && groupArchive.ok,
    },
  }
}