// r122：EX-01 用户确认路径（面板 declarations 动作 · confirm/reject · agent 工具仍不能自报 confirmed）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r122/EX-01 声明用户确认（面板 declarations · confirm/reject · 台账落盘）',
  layer: 'panel',
  kind: 'new',
  batch: 'R122',
  async run(t) {
    const ws = await makeWorkspace({ name: 'declaration-confirm' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.mkdirSync(path.join(ws.cwd, '大肥鱼仓库', '未分组', '投递'), { recursive: true })
      fs.writeFileSync(path.join(ws.cwd, '大肥鱼仓库', '未分组', '投递', '稿子.txt'), '第一行。\n第二行。\n', 'utf8')
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, write: true }), 'utf8')
      fs.writeFileSync(path.join(logs, '来源清单.json'), JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), cwd: ws.cwd, sources: [{ path: '大肥鱼仓库/未分组/投递/稿子.txt', role: 'user-material', confirmed: true, group: '00', kind: 'file', fingerprint: 'sha256:0000', label: '稿子.txt', url: null }] }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir, withConnection: true, sessions: ws.sessions })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const agentCall = (tool, args) => plugin.call(tool, args, at)
      const route = plugin.panelRoutes[0]
      if (!route) { t.ok(false, '面板路由未注册'); return }
      const panel = async (body) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId: ws.sessionId, ...body }, headers: {} })
        const json = await response.json()
        return { status: response.status, body: json, data: json?.result ?? json }
      }

      const d1 = await agentCall('wb_sources', { action: 'declare', path: '大肥鱼仓库/未分组/投递/稿子.txt', from: 1, to: 2, origin: 'author', intent: 'assertion', authority: 'provisional', note: '作者正文主张' })
      const d2 = await agentCall('wb_sources', { action: 'declare', path: '大肥鱼仓库/未分组/投递/稿子.txt', origin: 'ai', intent: 'proposal', authority: 'provisional', note: 'AI 提议' })
      t.eq(d1.ok && d2.ok, true, 'agent 先记两条 provisional 声明')
      const id1 = d1.data?.declared?.id
      const id2 = d2.data?.declared?.id

      const listed = await panel({ action: 'declarations' })
      t.eq(listed.body.ok, true, '面板 declarations 列清单成功')
      t.eq(listed.data?.total, 2, '面板看到 2 条声明')
      t.eq(listed.data?.items?.length, 2, 'items 长度 2')
      t.eq(listed.data?.items?.every((x) => x.confirmation === null), true, '列出时均未确认')

      const confirmed = await panel({ action: 'declarations', id: id1, decision: 'confirm', basis: '用户查阅原文后确认' })
      t.eq(confirmed.body.ok, true, '面板 confirm 成功')
      t.eq(confirmed.data?.decided?.authority, 'confirmed', '确认后 authority=confirmed')
      t.eq(confirmed.data?.decided?.confirmation?.by, 'user', '确认者 by=user')
      t.eq(confirmed.data?.decided?.confirmation?.decision, 'confirmed', 'confirmation.decision=confirmed')
      t.eq(confirmed.data?.decided?.confirmation?.source, 'panel', '确认来源 source=panel')
      t.eq(confirmed.data?.decided?.confirmation?.basis, '用户查阅原文后确认', '确认依据保留')
      t.ok(Boolean(confirmed.data?.decided?.confirmation?.at), '确认带时间')

      const rejected = await panel({ action: 'declarations', id: id2, decision: 'reject', basis: '用户不采纳该 AI 提议' })
      t.eq(rejected.body.ok, true, '面板 reject 成功')
      t.eq(rejected.data?.decided?.status, 'rejected', '驳回后 status=rejected')
      t.eq(rejected.data?.decided?.authority, 'provisional', '驳回不改 authority 为 confirmed')
      t.eq(rejected.data?.decided?.confirmation?.decision, 'rejected', 'confirmation.decision=rejected')
      t.eq(rejected.data?.decided?.confirmation?.by, 'user', '驳回者 by=user')

      const after = await agentCall('wb_sources', { action: 'declarations' })
      const a1 = after.data?.items?.find((x) => x.id === id1)
      const a2 = after.data?.items?.find((x) => x.id === id2)
      t.eq(a1?.authority, 'confirmed', 'agent 查询也能看到用户确认后的 confirmed')
      t.eq(a2?.status, 'rejected', 'agent 查询能看到驳回状态')
      const ledger = JSON.parse(fs.readFileSync(path.join(logs, '声明意图.json'), 'utf8'))
      t.eq(ledger.items.find((x) => x.id === id1)?.confirmation?.by, 'user', '确认信息已落盘 声明意图.json')

      /* agent 工具仍不能自报 confirmed，也不能覆盖用户决定 */
      const agentConfirm = await agentCall('wb_sources', { action: 'declare', path: '大肥鱼仓库/未分组/投递/稿子.txt', origin: 'ai', intent: 'assertion', authority: 'confirmed' })
      t.eq(agentConfirm.code, 'INVALID_CONTENT', 'agent 仍不能通过 wb_sources 自报 confirmed')
      const badDecision = await panel({ action: 'declarations', id: id1, decision: 'maybe', basis: 'x' })
      t.eq(badDecision.body.ok, false, '面板非法 decision 被拒')
      t.eq(badDecision.body.code ?? badDecision.data?.code, 'INVALID_CONTENT', '非法 decision 返回 INVALID_CONTENT')
      const unknownId = await panel({ action: 'declarations', id: 'decl-missing', decision: 'confirm' })
      t.eq(unknownId.body.ok, false, '面板未知 id 被拒')
    } finally { ws.cleanup() }
  },
}
