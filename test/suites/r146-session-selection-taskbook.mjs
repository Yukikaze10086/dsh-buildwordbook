// r146：勾选按会话隔离 · 任务书落盘记录指纹 · 跨会话不共享勾选。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { checkedKeyOf } from '../../src/application/workflows/index.mjs'

export const suite = {
  name: 'r146/会话勾选隔离与任务书指纹（同工作区两会话互不可见 · 任务书 SHA-256 入库）',
  layer: 'panel',
  kind: 'new',
  batch: 'R146',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-session-selection-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true }); fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      fs.mkdirSync(path.join(cwd, '大肥鱼仓库', '未分组', '投递'), { recursive: true })
      fs.writeFileSync(path.join(cwd, '大肥鱼仓库', '未分组', '投递', '甲.txt'), '甲文本\n', 'utf8')
      fs.writeFileSync(path.join(cwd, '大肥鱼仓库', '未分组', '投递', '乙.txt'), '乙文本\n', 'utf8')
      const sidA = 'session-sel-a'; const sidB = 'session-sel-b'
      const plugin = await bootPlugin({ dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd } } } }, agents: { get() { return null } } })
      const route = plugin.panelRoutes[0]
      const post = async (sessionId, body) => { const res = await route.fetch({ method: 'POST', body: { sessionId, ...body }, headers: {} }); const json = await res.json(); return { body: json, data: json?.result ?? json } }
      const scan = await post(sidA, { action: 'scan' })
      const entry = (scan.data.inventory?.entries ?? []).find((e) => e.kind === 'file')
      t.ok(Boolean(entry), '扫描得到文件来源')
      const key = checkedKeyOf(entry)
      const checked = await post(sidA, { action: 'check', checked: [key] })
      t.eq(checked.body.ok, true, '会话 A 勾选保存成功')
      const pipeA = await post(sidA, { action: 'pipeline' })
      const pipeB = await post(sidB, { action: 'pipeline' })
      const rowA = (pipeA.data.inventory?.entries ?? []).find((e) => e.id === entry.id)
      const rowB = (pipeB.data.inventory?.entries ?? []).find((e) => e.id === entry.id)
      t.eq(rowA?.checked, true, '会话 A 看到自己勾选')
      t.eq(rowB?.checked, false, '同一工作区的会话 B 看不到 A 的勾选')
      const cleared = await post(sidA, { action: 'check', checked: [] })
      t.eq(cleared.body.ok, true, '清空会话 A 勾选成功')
      const pipeA2 = await post(sidA, { action: 'pipeline' })
      t.eq((pipeA2.data.inventory?.entries ?? []).find((e) => e.id === entry.id)?.checked, false, '清空后会话 A 勾选为 false')
      const confirmed = await post(sidA, { action: 'confirm', selected: [entry.id] })
      t.eq(confirmed.body.ok, true, '确认来源成功')
      const task = await post(sidA, { action: 'task', mode: 'full' })
      t.eq(task.body.ok, true, '生成任务书成功')
      t.ok(typeof task.data.taskbookSha256 === 'string' && task.data.taskbookSha256.length === 64, '任务书回执带 SHA-256')
      const taskAbs = path.join(cwd, task.data.taskPath)
      const digest = crypto.createHash('sha256').update(fs.readFileSync(taskAbs)).digest('hex')
      t.eq(task.data.taskbookSha256, digest, '任务书指纹与本地文件一致')
      const st = await post(sidA, { action: 'status' })
      t.eq(st.data.sessionState?.taskbookSha256, digest, '控制面会话状态记录任务书指纹')
      t.eq(st.data.sessionState?.taskbookPath, task.data.taskPath, '控制面会话状态记录任务书路径')
      t.eq(st.data.sessionState?.groupId, task.data.group?.gid, '控制面会话状态记录目标组')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore */ }
    }
  },
}
