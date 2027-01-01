// r128：EX-01 声明意图接入校验与写入硬门（未确认声明覆盖引用区间 → DECLARATION_UNCONFIRMED；用户确认后消除）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r128/EX-01 声明与校验/写入硬门（未确认声明触发 DECLARATION_UNCONFIRMED · 用户确认后消除）',
  layer: 'tools', kind: 'new', batch: 'R128',
  async run(t) {
    const ws = await makeWorkspace({ name: 'declaration-validate' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.mkdirSync(path.join(ws.cwd, '大肥鱼仓库', '未分组', '投递'), { recursive: true })
      fs.writeFileSync(path.join(ws.cwd, '大肥鱼仓库', '未分组', '投递', '稿子.txt'), '天使有翼\n天使住在天界\n天使守护人类\n', 'utf8')
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, validate: true }), 'utf8')
      fs.writeFileSync(path.join(logs, '来源清单.json'), JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), cwd: ws.cwd, sources: [{ path: '大肥鱼仓库/未分组/投递/稿子.txt', role: 'user-material', confirmed: true, group: '00', kind: 'file' }] }, null, 2), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir, withConnection: true, sessions: ws.sessions })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const markdown = '# 引用提案\n简介：……\n详情：……\n用户原文：\n大肥鱼仓库/未分组/投递/稿子.txt#1-2\n> 天使有翼\n> 天使住在天界\n'
      const created = await call('wb_write', { action: 'create', target: { category: 'species', name: '引用提案' }, markdown, reason: '先建立条目，随后声明覆盖其引用区间' })
      t.eq(created.ok, true, '基础条目先写入成功')
      const sid = created.data?.sid
      const baseRev = created.data?.rev
      const declared = await call('wb_sources', { action: 'declare', path: '大肥鱼仓库/未分组/投递/稿子.txt', from: 1, to: 2, origin: 'author', intent: 'proposal', authority: 'provisional', target: sid, note: '只是试写提议' })
      t.eq(declared.ok, true, '记录未确认 proposal 声明')
      const declId = declared.data?.declared?.id
      t.eq(declared.data?.declared?.target, sid, '声明记录 target 指向条目 sid')
      const blocked = await call('wb_write', { action: 'update', sid, baseRev, markdown, reason: '试图把待定内容写成正式条目' })
      t.eq(blocked.ok, false, '未确认声明覆盖区间时正式写入被硬拦')
      t.eq(blocked.code, 'DECLARATION_UNCONFIRMED', '写入返回 DECLARATION_UNCONFIRMED')
      const v = await call('wb_validate', { scope: 'chapter' })
      t.eq(v.ok, true, 'chapter 校验返回')
      const declConflict = (v.data?.conflicts ?? []).find((c) => c.code === 'DECLARATION_UNCONFIRMED')
      t.ok(Boolean(declConflict), 'chapter 校验出现 DECLARATION_UNCONFIRMED')
      t.eq(declConflict?.declarationId, declId, '冲突指出具体声明 id')
      t.eq(declConflict?.name, '引用提案', '冲突指出条目名')
      t.eq(declConflict?.message?.includes('proposal'), true, '冲突说明 intent=proposal')
      t.eq((v.data?.layers?.authenticity?.findings ?? []).some((f) => f.code === 'DECLARATION_UNCONFIRMED'), true, 'DECLARATION_UNCONFIRMED 归入真实性/权威层')
      t.eq((v.data?.workOrder ?? []).some((w) => w.action === 'confirm-or-revise-declaration'), true, 'workOrder 给出确认或改写动作')
      const ve = await call('wb_validate', { scope: 'entry', sid })
      t.eq((ve.data?.conflicts ?? []).some((c) => c.code === 'DECLARATION_UNCONFIRMED'), true, 'entry 校验也报同一冲突')
      const route = plugin.panelRoutes[0]
      if (!route) { t.ok(false, '面板路由未注册'); return }
      const response = await route.fetch({ method: 'POST', body: { sessionId: ws.sessionId, action: 'declarations', id: declId, decision: 'confirm', basis: '用户确认' }, headers: {} })
      const json = await response.json()
      t.eq(json.ok ?? json.result?.ok, true, '面板确认声明成功')
      const confirmedRow = await call('wb_sources', { action: 'declarations', path: '大肥鱼仓库/未分组/投递/稿子.txt' })
      t.eq(confirmedRow.data?.items?.find((x) => x.id === declId)?.authority, 'confirmed', '声明文件落盘为 confirmed')
      const v2 = await call('wb_validate', { scope: 'chapter' })
      t.eq((v2.data?.conflicts ?? []).some((c) => c.code === 'DECLARATION_UNCONFIRMED'), false, '确认后 DECLARATION_UNCONFIRMED 消失')
      const updated = await call('wb_write', { action: 'update', sid, baseRev, markdown, reason: '确认后更新正式条目' })
      t.eq(updated.ok, true, '用户确认后写入解锁')
      const d2 = await call('wb_sources', { action: 'declare', path: '大肥鱼仓库/未分组/投递/稿子.txt', from: 1, to: 2, origin: 'ai', intent: 'question', authority: 'provisional', note: 'AI 提问' })
      const response2 = await route.fetch({ method: 'POST', body: { sessionId: ws.sessionId, action: 'declarations', id: d2.data?.declared?.id, decision: 'reject', basis: '用户不采纳' }, headers: {} })
      const json2 = await response2.json()
      t.eq(json2.ok ?? json2.result?.ok, true, '面板驳回第二条声明')
      const v3 = await call('wb_validate', { scope: 'chapter' })
      t.eq((v3.data?.conflicts ?? []).some((c) => c.code === 'DECLARATION_UNCONFIRMED'), false, '被驳回的声明也不再触发冲突')
    } finally { ws.cleanup() }
  },
}
