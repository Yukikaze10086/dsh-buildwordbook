// 写路径 + 工作票黑盒用例：claim-first / 显式 ticketId / 续票/调整/退票 / 全部 wb_write 动作。
import { receiptView, claimTicket, pick, listIn } from '../support.mjs'

export const id = 'write-and-ticket'
export const description = 'wb_ticket 全动作 + wb_write create/update/section/append/variant/write-set 与严格票据门'
export const covers = { tools: ['wb_ticket', 'wb_write'], panelActions: [] }

const ANGEL_V1 = '# 天使\n简介：有翼的天使。\n详情：来自天界。\nAI 补充：\n整理：夹具。'
const ANGEL_V2 = '# 天使\n简介：有翼的天使。\n详情：来自天界，守护人间。\nAI 补充：\n整理：夹具。'

export async function run(ctx) {
  const ws = await ctx.makeWorkspace({ name: 'write-ticket' })
  const plugin = await ctx.boot(ws)
  const call = (tool, args) => ctx.tool(plugin, ws, tool, args)
  const ticketView = (receipt) => receiptView(receipt, [
    'ok', 'action', 'file', 'renewed', 'renewals', 'ttl', 'adjusted', 'role', 'intent',
    'released', 'promoted', 'waiting', 'holders', 'mine', 'granted', 'queued', 'results', 'note',
  ])

  const status0 = await call('wb_ticket', { action: 'status' })
  const badClaim = await call('wb_ticket', { action: 'claim', targets: [{ name: '预制', category: 'species', op: 'create', markdown: '预制正文' }] })

  const createClaim = await claimTicket(ctx, plugin, ws, { kind: 'entry', name: '天使', category: 'species', op: 'create', summary: '创建天使条目' })
  const createTicket = createClaim.ticketId
  ctx.token(createTicket, 'TICKET_CREATE')
  const noTicket = await call('wb_write', { action: 'create', target: { category: 'species', name: '无票条目' }, markdown: '# 无票条目\n简介：不应落盘。', reason: '无票写入应被拒' })
  const created = await call('wb_write', { action: 'create', target: { category: 'species', name: '天使' }, markdown: ANGEL_V1, reason: '从稿提炼天使条目', ticketId: createTicket })
  const sid = created?.data?.sid
  ctx.token(sid, 'SID_ANGEL')
  const stale = await call('wb_write', { action: 'update', sid, baseRev: created?.data?.rev, markdown: ANGEL_V2, reason: '复用已核销旧票应被拒', ticketId: createTicket })

  const lifecycleClaim = await claimTicket(ctx, plugin, ws, { sid, op: 'update', fields: ['简介'], baseRev: 1, summary: '改简介' })
  const lifecycleTicket = lifecycleClaim.ticketId
  ctx.token(lifecycleTicket, 'TICKET_LIFECYCLE')
  const renewed = await call('wb_ticket', { action: 'renew', sid, progress: '已读最新 rev 与简介', ticketId: lifecycleTicket })
  const adjusted = await call('wb_ticket', { action: 'adjust', sid, ticketId: lifecycleTicket, intent: { op: 'update', fields: ['简介'], summary: '只改简介' } })
  const released = await call('wb_ticket', { action: 'release', sid, ticketId: lifecycleTicket, reason: '本轮不写' })

  const updateClaim = await claimTicket(ctx, plugin, ws, { sid, op: 'update', fields: ['详情'], baseRev: 1, summary: '补充详情' })
  ctx.token(updateClaim.ticketId, 'TICKET_UPDATE')
  const updated = await call('wb_write', { action: 'update', sid, baseRev: 1, markdown: ANGEL_V2, reason: '补充详情', ticketId: updateClaim.ticketId })

  const sectionClaim = await claimTicket(ctx, plugin, ws, { sid, op: 'section', fields: ['简介'], baseRev: 2, summary: '改写简介' })
  ctx.token(sectionClaim.ticketId, 'TICKET_SECTION')
  const sectioned = await call('wb_write', { action: 'section', sid, baseRev: 2, anchor: '简介', markdown: '有翼的天使，守望天界。', reason: '改写简介', ticketId: sectionClaim.ticketId })

  const appendClaim = await claimTicket(ctx, plugin, ws, { sid, op: 'append', fields: ['详情'], baseRev: 3, summary: '追加详情' })
  ctx.token(appendClaim.ticketId, 'TICKET_APPEND')
  const appended = await call('wb_write', { action: 'append', sid, baseRev: 3, markdown: '追加一小段。', reason: '追加详情片段', ticketId: appendClaim.ticketId })

  const variantClaim = await claimTicket(ctx, plugin, ws, { sid, op: 'update', summary: '记录变体' })
  const variant = await call('wb_write', { action: 'variant', sid, variant: { label: '堕落天使', rationale: '另一种可能' }, reason: '记录并行想法', ticketId: variantClaim.ticketId })
  const variantStatusClaim = await claimTicket(ctx, plugin, ws, { sid, op: 'update', summary: '推进变体状态' })
  const variantRejected = await call('wb_write', { action: 'variant', sid, variantId: variant?.data?.variantId, variant: { status: 'rejected' }, reason: '否决该变体候选', ticketId: variantStatusClaim.ticketId })

  const readBeforeSet = await call('wb_read', { detail: 'full', sid })
  const writeSetClaim = await claimTicket(ctx, plugin, ws, { sid, op: 'update', baseRev: readBeforeSet?.data?.rev, summary: '同文件写集' })
  const writeSet = await call('wb_write', {
    action: 'write-set',
    target: { sid },
    baseRev: readBeforeSet?.data?.rev,
    reason: '同文件两次字段修改合并提交',
    ticketId: writeSetClaim.ticketId,
    operations: [
      { action: 'section', anchor: '简介', markdown: '写集后的简介。' },
      { action: 'section', anchor: '详情', markdown: '写集后的详情。' },
    ],
  })
  const finalRead = await call('wb_read', { detail: 'full', sid })
  const statusEnd = await call('wb_ticket', { action: 'status' })
  const docs = listIn(ws, '大肥鱼工作室/未分组/设定')

  const view = (receipt, keys) => receiptView(receipt, keys)
  return {
    status0: ticketView(status0),
    badClaim: view(badClaim, []),
    createClaim: ticketView(createClaim.receipt),
    noTicket: view(noTicket, []),
    created: view(created, ['sid', 'displayId', 'rev', 'file', 'lines', 'created']),
    stale: view(stale, []),
    renewed: ticketView(renewed),
    adjusted: ticketView(adjusted),
    released: ticketView(released),
    updated: view(updated, ['sid', 'displayId', 'rev', 'file', 'lines', 'created']),
    sectioned: view(sectioned, ['sid', 'displayId', 'rev', 'file', 'lines', 'created']),
    appended: view(appended, ['sid', 'displayId', 'rev', 'file', 'lines', 'created', 'appendedAt', 'anchor']),
    variant: view(variant, ['variantId', 'status', 'label', 'rev', 'updated']),
    variantRejected: view(variantRejected, ['variantId', 'status', 'rev', 'updated']),
    writeSet: view(writeSet, ['sid', 'displayId', 'rev', 'file', 'lines', 'created']),
    finalRead: view(finalRead, ['markdown', 'rev', 'ref']),
    statusEnd: ticketView(statusEnd),
    docs,
    checks: {
      noTicketBlocked: noTicket.ok === false && noTicket.code === 'TICKET_REQUIRED' && !docs.includes('种族与生命｜无票条目.txt'),
      noTicketFileAbsent: !docs.includes('种族与生命｜无票条目.txt'),
      staleTicketRejected: stale.ok === false && stale.code === 'TICKET_EXPIRED',
      ticketReleasedAfterWrites: (statusEnd.data?.holders ?? []).length === 0,
      finalRev: finalRead?.data?.rev === 5,
    },
  }
}