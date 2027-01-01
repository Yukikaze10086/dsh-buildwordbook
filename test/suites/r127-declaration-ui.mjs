// r127：EX-01 面板 UI 控件（status.declarations + client.js 声明卡片/确认/驳回按钮）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r127/EX-01 声明面板 UI（status 暴露声明 · 客户端声明卡片/确认/驳回）',
  layer: 'panel',
  kind: 'new',
  batch: 'R127',
  async run(t) {
    const ws = await makeWorkspace({ name: 'declaration-ui' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.mkdirSync(path.join(ws.cwd, '大肥鱼仓库', '未分组', '投递'), { recursive: true })
      fs.writeFileSync(path.join(ws.cwd, '大肥鱼仓库', '未分组', '投递', '稿子.txt'), '第一行。\n第二行。\n', 'utf8')
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, write: true }), 'utf8')
      fs.writeFileSync(path.join(logs, '来源清单.json'), JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), cwd: ws.cwd, sources: [{ path: '大肥鱼仓库/未分组/投递/稿子.txt', role: 'user-material', confirmed: true, group: '00', kind: 'file', fingerprint: 'sha256:0000', label: '稿子.txt', url: null }] }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir, withConnection: true, sessions: ws.sessions })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const declared = await plugin.call('wb_sources', { action: 'declare', path: '大肥鱼仓库/未分组/投递/稿子.txt', origin: 'author', intent: 'proposal', authority: 'provisional', note: 'UI 测试声明' }, at)
      t.eq(declared.ok, true, '先由 agent 记录一条声明')
      const route = plugin.panelRoutes[0]
      if (!route) { t.ok(false, '面板路由未注册'); return }
      const post = async (body) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId: ws.sessionId, ...body }, headers: {} })
        const json = await response.json()
        return { body: json, data: json?.result ?? json }
      }
      const st = await post({ action: 'status' })
      t.eq(st.body.ok, true, 'status 成功')
      t.ok(Boolean(st.data?.declarations), 'status 返回 declarations')
      t.eq(st.data?.declarations?.total, 1, 'status 声明台账含 1 条')
      t.eq(st.data?.declarations?.items?.[0]?.note, 'UI 测试声明', 'status 暴露声明 note')
      const client = fs.readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
      t.includes(client, '声明意图（EX-01）', 'client.js 包含声明意图卡片标题')
      t.includes(client, "send('declarations', { id, decision", 'client.js 声明按钮发送 declarations 动作')
      t.includes(client, "'确认'", 'client.js 有确认按钮')
      t.includes(client, "'驳回'", 'client.js 有驳回按钮')
      t.includes(client, "decision === 'confirm' ? '面板按钮确认' : '面板按钮驳回'", 'client.js 按钮携带用户确认/驳回依据')
      t.includes(client, '2027-01-01.16', 'client.js 构建号已升到 .12')
      const clientBuilt = JSON.parse(fs.readFileSync(new URL('../../.client-build.json', import.meta.url), 'utf8'))
      t.eq(clientBuilt.build, '2027-01-01.16', '.client-build.json 指纹记录的构建号 .12')
      const viewSource = fs.readFileSync(new URL('../../src/interface/client/sections/worldbook-view.js', import.meta.url), 'utf8')
      t.ok(/summary: `世界书提示词与增强[^`]*`,\s*defaultOpen: false,/.test(viewSource), '提示词卡片默认折叠（避免首屏占用空间，2.2.2 保留增强摘要）')
    } finally { ws.cleanup() }
  },
}
