// r109：严格票据模式下，面板人工写/删仍可工作（owner 动作不是 agent 写，不要求 ticketId；内部仍自动领票加锁）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r109/严格票据模式下面板 owner 写入/删除豁免',
  layer: 'panel',
  kind: 'new',
  batch: 'R109',
  async run(t) {
    const ws = await makeWorkspace({ name: 'strict-panel-owner' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, write: true, delete: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir, withConnection: true, config: { layout: ws.config.layout, strictTickets: true }, sessions: ws.sessions })
      const route = plugin.panelRoutes[0]
      if (!route) { t.ok(false, '面板路由未注册'); return }
      const post = async (body) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId: ws.sessionId, ...body }, headers: {} })
        const json = await response.json()
        return { status: response.status, body: json, data: json?.result ?? json }
      }
      const created = await post({ action: 'write', mode: 'create', target: { category: 'species', name: '人工条目' }, markdown: docText({ title: '人工条目', detail: '面板人工写入。' }), reason: '面板新建' })
      t.eq(created.body.ok, true, 'strictTickets=true 时面板 write(create) 仍成功')
      const read = await post({ action: 'read', sid: created.data?.sid, detail: 'full' })
      t.eq(read.body.ok, true, '面板读回新建条目')
      t.includes(read.data?.markdown ?? '', '面板人工写入。', '面板写入正文已落盘')
      const updated = await post({ action: 'write', mode: 'update', sid: created.data.sid, baseRev: read.data.rev, markdown: docText({ title: '人工条目', detail: '面板人工更新。' }), reason: '面板更新' })
      t.eq(updated.body.ok, true, 'strictTickets=true 时面板 write(update) 仍成功')
      const deleted = await post({ action: 'delete', sid: created.data.sid, baseRev: updated.data?.rev ?? read.data.rev, reason: '面板删除' })
      t.eq(deleted.body.ok, true, 'strictTickets=true 时面板 delete 仍成功')
      // 同一环境下 agent 工具调用仍必须带票
      const agentWrite = await plugin.call('wb_write', { action: 'create', target: { category: 'species', name: 'agent条目' }, markdown: docText({ title: 'agent条目', detail: '无票。' }), reason: '无票' }, { cwd: ws.cwd, sessionId: ws.sessionId })
      t.eq(agentWrite.code, 'TICKET_REQUIRED', '同一严格环境里 agent 无票写入仍被拒')
    } finally { ws.cleanup() }
  },
}
