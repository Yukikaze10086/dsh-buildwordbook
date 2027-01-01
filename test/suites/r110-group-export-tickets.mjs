// r110：组/导出/清单写面的工作票（wb_groups · wb_export_* · wb_sources relabel；组级与清单级目标）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r110/组与导出票据（group/manifest 目标 · strictTickets 必填 · 读动作免票）',
  layer: 'tools',
  kind: 'new',
  batch: 'R110',
  async run(t) {
    const ws = await makeWorkspace({ name: 'ticket-group-export' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, delete: true, append: true, export: true, mindmap: true, graph: true, evolution: true, validate: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir, config: { layout: ws.config.layout, strictTickets: true } })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const claim = async (target) => {
        const res = await call('wb_ticket', { action: 'claim', targets: [target] })
        return { ticketId: res.data?.granted?.[0]?.ticketId ?? null, res }
      }

      /* ① wb_groups：无票拒绝；带组级票新建/改名成功 */
      const groupNo = await call('wb_groups', { action: 'create', name: '票据卷第1组' })
      t.eq(groupNo.code, 'TICKET_REQUIRED', 'strictTickets 下 wb_groups create 无票 → TICKET_REQUIRED')
      const groupTicket = await claim({ kind: 'group', gid: '*', op: 'create', summary: '建组' })
      t.ok(Boolean(groupTicket.ticketId), 'kind=group,gid=* 领到建组票')
      t.eq(groupTicket.res.data?.granted?.[0]?.file, '组操作票 *', '组票回执带组操作票标签')
      const created = await call('wb_groups', { action: 'create', name: '票据卷第1组', ticketId: groupTicket.ticketId })
      t.eq(created.ok, true, '带建组票新建组成功')
      const gid = created.data?.created?.gid
      t.ok(Boolean(gid), '建组返回 gid')
      const renameNo = await call('wb_groups', { action: 'rename', gid, name: '票据卷第2组' })
      t.eq(renameNo.code, 'TICKET_REQUIRED', 'wb_groups rename 无票 → TICKET_REQUIRED')
      const renameTicket = await claim({ kind: 'group', gid, op: 'update', summary: '改组名' })
      const renamed = await call('wb_groups', { action: 'rename', gid, name: '票据卷第2组', ticketId: renameTicket.ticketId })
      t.eq(renamed.ok, true, '带组票改名成功')
      t.ok((renamed.data?.groups ?? []).some((g) => g.gid === gid && g.name === '票据卷第2组'), '组名已更新')
      const stGroup = await call('wb_ticket', { action: 'status' })
      t.eq(stGroup.data?.holders?.some((h) => h.ticketId === renameTicket.ticketId), false, '组操作票成功后自动核销')

      /* ② 导出：读动作 stats 不要票；写导出无票拒绝；带当前组票成功 */
      const stats = await call('wb_export_graph', { action: 'stats' })
      t.eq(stats.ok, true, 'wb_export_graph stats 是只读动作，不要求票')
      const entryTicket = await claim({ name: '导出样本', category: 'species', op: 'create', summary: '建导出样本' })
      const entry = await call('wb_write', { action: 'create', target: { category: 'species', name: '导出样本' }, markdown: docText({ title: '导出样本', detail: '导出正文。' }), reason: '建导出样本', ticketId: entryTicket.ticketId })
      t.eq(entry.ok, true, '先建一个可导出条目')
      const exportNo = await call('wb_export_book', { format: 'json', outDir: '大肥鱼工作室/未分组/成品' })
      t.eq(exportNo.code, 'TICKET_REQUIRED', 'strictTickets 下 export_book 无票 → TICKET_REQUIRED')
      const exportTicket = await claim({ kind: 'group', gid: '00', op: 'update', summary: '导出当前组' })
      t.ok(Boolean(exportTicket.ticketId), 'kind=group,gid=00 领到当前组票')
      const exported = await call('wb_export_book', { format: 'json', outDir: '大肥鱼工作室/未分组/成品', ticketId: exportTicket.ticketId })
      t.eq(exported.ok, true, '带组票导出世界书成功')
      t.ok(Boolean(exported.data?.path) && fs.existsSync(path.join(ws.cwd, exported.data.path)), '导出文件落盘')
      const stExport = await call('wb_ticket', { action: 'status' })
      t.eq(stExport.data?.holders?.some((h) => h.ticketId === exportTicket.ticketId), false, '导出票成功后自动核销')
      const mindmapNo = await call('wb_export_mindmap', { format: 'md', out: '大肥鱼工作室/未分组/成品' })
      t.eq(mindmapNo.code, 'TICKET_REQUIRED', 'export_mindmap 无票 → TICKET_REQUIRED')

      /* ③ wb_sources relabel：清单级票；无票拒绝，错组票不匹配 */
      const relabelNo = await call('wb_sources', { action: 'relabel', path: '不存在.txt', role: 'assistant-restate', reason: '无票' })
      t.eq(relabelNo.code, 'TICKET_REQUIRED', 'strictTickets 下 relabel 无票 → TICKET_REQUIRED')
      const manifestTicket = await claim({ kind: 'manifest', op: 'update', summary: '修正来源角色' })
      t.ok(Boolean(manifestTicket.ticketId), 'kind=manifest 领到清单票')
      const wrongTicket = await claim({ kind: 'group', gid: '00', op: 'update', summary: '错误目标票' })
      const relabelWrong = await call('wb_sources', { action: 'relabel', path: '不存在.txt', role: 'assistant-restate', reason: '错票', ticketId: wrongTicket.ticketId })
      t.eq(relabelWrong.code, 'TICKET_MISMATCH', '用组票做 relabel → TICKET_MISMATCH')
      const relabelWith = await call('wb_sources', { action: 'relabel', path: '不存在.txt', role: 'assistant-restate', reason: '有票但来源不存在', ticketId: manifestTicket.ticketId })
      t.ok(relabelWith.code !== 'TICKET_REQUIRED' && relabelWith.code !== 'TICKET_MISMATCH', '带清单票通过票据门（后续按业务校验来源）')
      const stManifest = await call('wb_ticket', { action: 'status' })
      t.eq(stManifest.data?.holders?.some((h) => h.ticketId === manifestTicket.ticketId), false, '清单票失败后也释放')
    } finally { ws.cleanup() }
  },
}
