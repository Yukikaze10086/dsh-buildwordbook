// r107：剩余写工具的显式票据（draft_write / restore / alias；strictTickets 必填票与过期/基线口径一致）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r107/剩余写工具票据（draft_write · restore · alias 显式 ticketId / strictTickets）',
  layer: 'tools',
  kind: 'new',
  batch: 'R107',
  async run(t) {
    const ws = await makeWorkspace({ name: 'ticket-more-writes' })
    try {
      fs.mkdirSync(path.dirname(ws.paths.features), { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, delete: true, append: true, export: true, mindmap: true, graph: true, evolution: true, validate: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir, config: { layout: ws.config.layout, strictTickets: true } })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const claim = async (target) => {
        const res = await call('wb_ticket', { action: 'claim', targets: [target] })
        return res.data?.granted?.[0]?.ticketId ?? null
      }

      /* ① draft_write：无票拒绝，带票成功并核销 */
      const draftNo = await call('wb_draft_write', { name: '票据草稿', text: '# 拆解\n- 甲', reason: '无票' })
      t.eq(draftNo.code, 'TICKET_REQUIRED', 'strictTickets 下 wb_draft_write 无票 → TICKET_REQUIRED')
      const draftAbs = path.join(ws.paths.tempDocs, '拆解', '票据草稿.md')
      const draftTicket = await claim({ kind: 'draft', name: '票据草稿', op: 'create', summary: '写票据草稿' })
      t.ok(Boolean(draftTicket), '按草稿名领到草稿票')
      const draftOk = await call('wb_draft_write', { name: '票据草稿', text: '# 拆解\n- 甲', reason: '有票', ticketId: draftTicket })
      t.eq(draftOk.ok, true, '带 ticketId 写草稿成功')
      t.eq(fs.existsSync(draftAbs), true, '草稿文件落盘')
      const stDraft = await call('wb_ticket', { action: 'status' })
      t.eq(stDraft.data?.holders?.some((h) => h.ticketId === draftTicket), false, '草稿写成功后票自动核销')

      /* ② 建条目（严格档带票），带别名 */
      const createTicket = await claim({ name: '丙', category: 'species', op: 'create', summary: '建丙' })
      const created = await call('wb_write', { action: 'create', target: { category: 'species', name: '丙' }, markdown: docText({ title: '丙', detail: '丙的正文。' }), reason: '建丙', alias: ['小丙'], ticketId: createTicket })
      t.eq(created.ok, true, '严格档带票建条目成功')
      const sid = created.data.sid
      const rev = created.data.rev

      /* ③ alias 删别名：无票拒绝，带票成功 */
      const aliasNo = await call('wb_move', { action: 'alias', sid, remove: ['小丙'], reason: '无票删别名' })
      t.eq(aliasNo.code, 'TICKET_REQUIRED', 'strictTickets 下删别名无票 → TICKET_REQUIRED')
      const aliasTicket = await claim({ sid, op: 'update', summary: '删别名小丙' })
      const aliasOk = await call('wb_move', { action: 'alias', sid, remove: ['小丙'], reason: '删别名', ticketId: aliasTicket })
      t.eq(aliasOk.ok, true, '带 ticketId 删别名成功')
      t.ok((aliasOk.data?.removed ?? []).includes('小丙'), '返回被删别名')
      const stAlias = await call('wb_ticket', { action: 'status' })
      t.eq(stAlias.data?.holders?.some((h) => h.ticketId === aliasTicket), false, '删别名成功后票自动核销')

      /* ④ delete + restore：无票拒绝，带票成功 */
      const delTicket = await claim({ sid, op: 'delete', summary: '删丙' })
      const deleted = await call('wb_delete', { sid, baseRev: rev, reason: '删丙', ticketId: delTicket })
      t.eq(deleted.ok, true, '带票删除成功')
      const restoreNo = await call('wb_restore', { sid, reason: '无票恢复' })
      t.eq(restoreNo.code, 'TICKET_REQUIRED', 'strictTickets 下恢复无票 → TICKET_REQUIRED')
      const restoreTicket = await claim({ name: '丙', category: 'species', op: 'restore', summary: '恢复丙' })
      t.ok(Boolean(restoreTicket), '已删条目按 name+category 预领到恢复票')
      const restored = await call('wb_restore', { sid, reason: '按票恢复', ticketId: restoreTicket })
      t.eq(restored.ok, true, '带 ticketId 恢复成功')
      t.eq(restored.data?.sid, sid, '恢复后 sid 不变')
      const stRestore = await call('wb_ticket', { action: 'status' })
      t.eq(stRestore.data?.holders?.some((h) => h.ticketId === restoreTicket), false, '恢复成功后票自动核销')
      const read = await call('wb_read', { detail: 'full', sid })
      t.eq(read.ok, true, '恢复后条目可读')
      t.includes(read.data?.markdown ?? '', '丙的正文。', '恢复后正文还在')

      /* ⑤ 旧票/冒用票在草稿上也按同一口径拒绝 */
      const draftStale = await call('wb_draft_write', { name: '票据草稿', mode: 'replace', text: '# 拆解\n- 乙', reason: '旧票', ticketId: draftTicket })
      t.eq(draftStale.code, 'TICKET_EXPIRED', '已核销的草稿旧票 → TICKET_EXPIRED')

      /* ⑥ graph_link：无票拒绝；带票 link/unlink 成功 */
      const createD = await claim({ name: '丁', category: 'species', op: 'create', summary: '建丁' })
      const entryD = await call('wb_write', { action: 'create', target: { category: 'species', name: '丁' }, markdown: docText({ title: '丁', detail: '丁的正文。' }), reason: '建丁', ticketId: createD })
      t.eq(entryD.ok, true, '建第三条丁')
      const linkNo = await call('wb_graph_link', { action: 'link', source: { sid: entryD.data.sid }, target: { sid: sid }, relation: { core: 'aligns', label: '同伴' }, reason: '无票连线' })
      t.eq(linkNo.code, 'TICKET_REQUIRED', 'strictTickets 下 graph_link 无票 → TICKET_REQUIRED')
      const linkTicket = await claim({ sid: entryD.data.sid, op: 'update', summary: '给丁连线' })
      const linked = await call('wb_graph_link', { action: 'link', source: { sid: entryD.data.sid }, target: { sid: sid }, relation: { core: 'aligns', label: '同伴' }, reason: '连线', ticketId: linkTicket })
      t.eq(linked.ok, true, '带 ticketId 建关系成功')
      t.eq(linked.data?.core, 'aligns', '关系 core 正确')
      const unlinkTicket = await claim({ sid: entryD.data.sid, op: 'update', summary: '解除丁的连线' })
      const unlinked = await call('wb_graph_link', { action: 'unlink', source: { sid: entryD.data.sid }, target: { sid: sid }, relation: { core: 'aligns', label: '同伴' }, ticketId: unlinkTicket })
      t.eq(unlinked.ok, true, '带 ticketId 解除关系成功')
      t.eq(unlinked.data?.removed, 1, '关系被移除 1 条')

      /* ⑦ variant：无票拒绝；带票新建与推进状态成功 */
      const variantNo = await call('wb_write', { action: 'variant', sid: entryD.data.sid, variant: { label: '另一个想法', rationale: '备选设定' } })
      t.eq(variantNo.code, 'TICKET_REQUIRED', 'strictTickets 下 variant 无票 → TICKET_REQUIRED')
      const variantTicket = await claim({ sid: entryD.data.sid, op: 'update', summary: '记变体' })
      const variantNew = await call('wb_write', { action: 'variant', sid: entryD.data.sid, variant: { label: '另一个想法', rationale: '备选设定' }, ticketId: variantTicket })
      t.eq(variantNew.ok, true, '带 ticketId 新建变体成功')
      t.ok(Boolean(variantNew.data?.variantId), '变体回执带 variantId')
      t.eq(variantNew.data?.status, 'draft', '新变体默认 draft')
      const variantUpdTicket = await claim({ sid: entryD.data.sid, op: 'update', summary: '推进变体状态' })
      const variantUpd = await call('wb_write', { action: 'variant', variantId: variantNew.data.variantId, variant: { status: 'adopted' }, ticketId: variantUpdTicket })
      t.eq(variantUpd.ok, true, '带 ticketId 推进变体状态成功')
      t.eq(variantUpd.data?.status, 'adopted', '变体状态已采纳')
    } finally {
      ws.cleanup()
    }
  },
}
