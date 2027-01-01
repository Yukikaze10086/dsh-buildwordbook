// r103：手动轨道 Host 监控（生成并复制指令 → 待命 → 带标记的 user/message 才激活 mask → turn/end 释放）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'

export const suite = {
  name: 'r103/手动轨道 Host 监控（轨道标记 · 粘贴触发 mask · turn/end 释放）',
  layer: 'panel',
  kind: 'new',
  batch: 'R103',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-manual-track-'))
    try {
      const cwd = path.join(tmp, '工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true }); fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-manual-track'
      const agent = {
        id: sessionId,
        session: { id: sessionId, header: { id: sessionId, cwd } },
        followup() {},
      }
      const agents = { get(id) { return id === sessionId ? agent : null } }
      const plugin = await bootPlugin({
        dataDir,
        withConnection: true,
        config: { layout: 'v2' },
        sessions: { async get(id) { return { header: { id, cwd } } } },
        agents,
      })
      const route = plugin.panelRoutes[0]
      if (!route) { t.ok(false, '面板路由未注册'); return }
      const post = async (body) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId, ...body }, headers: {} })
        const json = await response.json()
        return { status: response.status, body: json, data: json?.result ?? json }
      }
      const inbox = path.join(cwd, '大肥鱼仓库', '未分组', '投递')
      fs.mkdirSync(inbox, { recursive: true })
      fs.writeFileSync(path.join(inbox, '稿.txt'), '一\n二\n三\n', 'utf8')
      const scan = await post({ action: 'scan' })
      const entries = scan.data.inventory?.entries ?? []
      const confirm = await post({ action: 'confirm', selected: entries.filter((e) => e.selectable !== false).map((e) => e.id) })
      t.eq(confirm.body.ok, true, '来源确认成功')

      /* ① 生成并复制指令：任务书/指令带轨道标记，并进入待命（尚未限制当前会话） */
      const task = await post({ action: 'task', mode: 'full' })
      t.eq(task.body.ok, true, '手动轨道任务书生成成功')
      const marker = task.data.manualRunId
      t.ok(typeof marker === 'string' && marker.startsWith('manual-'), '返回 manualRunId')
      t.ok(task.data.instruction.includes(marker), '可复制指令包含轨道标记')
      t.eq(task.data.manualArm?.marker, marker, '任务生成后 Host 监控进入待命并回执 manualArm')
      const taskText = fs.readFileSync(path.join(cwd, task.data.taskPath), 'utf8')
      t.ok(taskText.includes(marker), '任务书里也记录轨道标记')
      const st0 = await post({ action: 'status' })
      t.ok(st0.data.hostMonitor?.manualPending?.some((row) => row.sessionId === sessionId && row.marker === marker), 'status.hostMonitor.manualPending 列出待命记录')
      t.eq(plugin.guard({ agent, name: 'pwsh', arguments: {} }) === undefined, true, '待命期间尚未粘贴，不限制当前会话的 pwsh')

      /* ② 无关用户消息不触发；带标记的用户消息才激活保障档 mask */
      plugin.emit('session/event', { id: sessionId }, { type: 'user/message', data: { id: 'user-unrelated', content: [{ type: 'text', text: '先聊点别的' }] } })
      t.eq(plugin.guard({ agent, name: 'pwsh', arguments: {} }) === undefined, true, '无关消息不激活手动轨道')
      plugin.emit('session/event', { id: sessionId }, { type: 'user/message', data: { id: 'user-manual', content: [{ type: 'text', text: task.data.instruction }] } })
      const st1 = await post({ action: 'status' })
      const active = st1.data.hostMonitor?.active?.find((row) => row.sessionId === sessionId)
      t.ok(Boolean(active), '带标记的消息触发 Host 监控激活')
      t.eq(active?.tier, 'guarantee', '手动全量无专家 → 保障档')
      t.eq(active?.mode, 'full', '手动轨道保留 mode=full')
      t.eq(active?.messageId, 'user-manual', '记录触发这次激活的 user/message id')
      t.ok(typeof plugin.guard({ agent, name: 'pwsh', arguments: {} }) === 'string', '激活后 guard 拒绝原生 shell')
      t.ok(typeof plugin.guard({ agent, name: 'write', arguments: {} }) === 'string', '保障档拒绝原生 write')
      t.eq(plugin.guard({ agent, name: 'wb_write', arguments: {} }), undefined, '保障档放行 wb_write')
      t.eq(st1.data.hostMonitor?.manualPending?.some((row) => row.marker === marker), false, '激活后待命记录被消费')

      /* ③ turn/end 自动释放 */
      plugin.emit('session/event', { id: sessionId }, { type: 'turn/end', data: {} })
      t.eq(plugin.guard({ agent, name: 'pwsh', arguments: {} }) === undefined, true, 'turn/end 后手动轨道限制释放')
      const st2 = await post({ action: 'status' })
      t.eq(st2.data.hostMonitor?.active?.some((row) => row.sessionId === sessionId), false, '释放后 active 为空')
      t.ok(st2.data.hostMonitor?.history?.some((row) => row.sessionId === sessionId && row.releaseReason === 'turn-end'), 'history 记录 turn-end 释放')

      /* ④ 快速手动轨道同样安装 mask：允许原生写，禁 wb_write/导出 */
      const quickTask = await post({ action: 'task', mode: 'light' })
      const qMarker = quickTask.data.manualRunId
      plugin.emit('session/event', { id: sessionId }, { type: 'user/message', data: { id: 'user-manual-quick', content: [{ type: 'text', text: quickTask.data.instruction }] } })
      const st3 = await post({ action: 'status' })
      const qActive = st3.data.hostMonitor?.active?.find((row) => row.sessionId === sessionId)
      t.eq(qActive?.tier, 'quick', '手动快速轨道激活为快速档')
      t.eq(plugin.guard({ agent, name: 'write', arguments: {} }), undefined, '快速档放行原生 write')
      t.ok(typeof plugin.guard({ agent, name: 'wb_write', arguments: {} }) === 'string', '快速档拒绝 wb_write')
      t.ok(typeof plugin.guard({ agent, name: 'web_search', arguments: {} }) === 'string', '快速档拒绝 web_*')
      t.ok(plugin.emit && quickTask.data.manualArm?.marker === qMarker, '第二次手动任务重新待命并记录新标记')
      plugin.emit('session/event', { id: sessionId }, { type: 'turn/end', data: {} })
      t.eq(plugin.guard({ agent, name: 'pwsh', arguments: {} }) === undefined, true, '快速手动轨道结束后恢复')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
