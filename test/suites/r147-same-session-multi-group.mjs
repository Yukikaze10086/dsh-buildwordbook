// r147：同会话内多组来源合法（多个其他组 → 确认 → 任务书自动建临时组）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'

export const suite = {
  name: 'r147/同会话多组来源合法（两个其他组 → 临时组）',
  layer: 'panel', kind: 'new', batch: 'R147',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-same-session-multi-group-'))
    try {
      const cwd = path.join(tmp, '会话工作区'); const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true }); fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-multi-group'
      const agent = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd } } }
      const plugin = await bootPlugin({ dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd } } } }, agents: { get() { return agent } } })
      const route = plugin.panelRoutes[0]
      const post = async (body) => { const res = await route.fetch({ method: 'POST', body: { sessionId, ...body }, headers: {} }); const json = await res.json(); return { body: json, data: json?.result ?? json } }
      for (const name of ['第二组', '第三组']) {
        const made = await post({ action: 'groups', create: name })
        t.ok(Boolean(made.data?.created?.gid), `建立 ${name}`)
        const dir = path.join(cwd, '大肥鱼仓库', name, '投递'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `${name}.txt`), `${name} 文本\n`, 'utf8')
      }
      const scan = await post({ action: 'scan' })
      const entries = (scan.data.inventory?.entries ?? []).filter((e) => e.selectable !== false && e.gid !== '00')
      t.eq(entries.length, 2, '扫描到两个其他组来源')
      const confirmed = await post({ action: 'confirm', selected: entries.map((e) => e.id) })
      t.eq(confirmed.body.ok, true, '同会话勾选两个其他组可直接确认')
      const task = await post({ action: 'task', mode: 'full' })
      t.eq(task.body.ok, true, '跨组任务书生成成功')
      t.ok(task.data?.temporaryGroup?.gid, '任务书自动创建临时组')
      t.eq(String(task.data.group?.gid), String(task.data.temporaryGroup.gid), '任务目标组为临时组')
      t.includes(fs.readFileSync(path.join(cwd, task.data.taskPath), 'utf8'), '临时组', '任务书写明临时组')
    } finally { try { closeAllStores() } catch {} ; try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch {} }
  },
}
