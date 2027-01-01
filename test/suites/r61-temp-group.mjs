// r61：跨组确认清单 → Host 创建临时组；任务书标临时组；任务完成后可 promote 转正。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'

export const suite = {
  name: 'r61/跨组清单（临时组创建 · 独立产物组 · 转正）',
  layer: 'panel',
  kind: 'new',
  batch: 'R61',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-temp-group-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-temp-group'
      const agent = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd } } }
      const plugin = await bootPlugin({ dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd } } } }, agents: { get() { return agent } } })
      const route = plugin.panelRoutes[0]
      const post = async (body) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId, ...body }, headers: {} })
        const json = await response.json()
        return { body: json, data: json?.result ?? json }
      }
      fs.mkdirSync(path.join(cwd, '大肥鱼仓库', '未分组', '投递'), { recursive: true })
      fs.writeFileSync(path.join(cwd, '大肥鱼仓库', '未分组', '投递', '默认组稿.txt'), '默认组文本\n', 'utf8')
      const made = await post({ action: 'groups', create: '第二组' })
      const gid2 = made.data?.created?.gid
      t.ok(Boolean(gid2), '建立第二组')
      fs.mkdirSync(path.join(cwd, '大肥鱼仓库', '第二组', '投递'), { recursive: true })
      fs.writeFileSync(path.join(cwd, '大肥鱼仓库', '第二组', '投递', '第二组稿.txt'), '第二组文本\n', 'utf8')
      const scan = await post({ action: 'scan' })
      const entries = scan.data.inventory?.entries ?? []
      const selectable = entries.filter((e) => e.selectable !== false)
      t.eq(selectable.length, 2, '扫描到两个组的来源')
      t.eq(selectable.map((e) => e.gid).sort(), ['00', gid2].sort(), '两个来源分别归到各自组')
      const confirmed = await post({ action: 'confirm', selected: selectable.map((e) => e.id) })
      t.eq(confirmed.body.ok, true, '确认跨组来源')
      const task = await post({ action: 'task', mode: 'full' })
      t.eq(task.body.ok, true, '跨组任务书生成成功')
      const temp = task.data?.temporaryGroup
      t.ok(temp && temp.gid && temp.temporary !== false, 'Host 自动创建临时组')
      t.includes(fs.readFileSync(path.join(cwd, task.data.taskPath), 'utf8'), '临时组', '任务书写明临时组')
      t.eq(String(task.data.group?.gid), String(temp.gid), '任务目标组为临时组')
      const status = await post({ action: 'status' })
      t.eq(status.data.groups?.some((g) => g.gid === temp.gid && g.temporary === true), true, 'status 分组带 temporary 标记')
      const promoted = await plugin.call('wb_groups', { action: 'promote', gid: temp.gid }, { cwd, sessionId })
      t.eq(promoted.ok, true, '临时组可转正')
      const status2 = await post({ action: 'status' })
      t.eq(status2.data.groups?.some((g) => g.gid === temp.gid && !g.temporary), true, '转正后 temporary 标记清除')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
