// r63：wb_repair 数据库体检、备份 .bak-<时间> 与可读旧库重建尝试。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { DatabaseSync } from 'node:sqlite'

export const suite = {
  name: 'r63/数据库修复工具（inspect · 备份 · 重建共同列）',
  layer: 'panel',
  kind: 'new',
  batch: 'R63',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-repair-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-repair'
      const agent = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd } } }
      const plugin = await bootPlugin({
        dataDir,
        withConnection: true,
        config: { layout: 'v2' },
        sessions: { async get(id) { return { header: { id, cwd } } } },
        agents: { get() { return agent } },
        subagents: { async startActivation() { return { childId: 'noop', name: 'noop', result: Promise.resolve({}), dispose: async () => {} } } },
      })
      await new Promise((resolve) => setTimeout(resolve, 20))
      t.ok(plugin.tools.has('wb_repair'), '子代理服务可用时注册 wb_repair')
      // 先让当前组库存在（通过面板 status 的 rw 初始化）
      const route = plugin.panelRoutes[0]
      await route.fetch({ method: 'POST', body: { sessionId, action: 'status' }, headers: {} })
      const inspect = await plugin.call('wb_repair', { action: 'inspect' }, { cwd, sessionId })
      t.eq(inspect.ok, true, 'inspect 成功')
      t.eq(inspect.data?.healthy, true, '新库 integrity_check=ok')
      t.ok(String(inspect.data?.dbFile ?? '').endsWith('设定.db'), '回报数据库路径')
      closeAllStores()
      const beforeDb = new DatabaseSync(path.join(cwd, inspect.data.dbFile))
      beforeDb.prepare("INSERT INTO meta(key,value) VALUES('next_code_file','42') ON CONFLICT(key) DO UPDATE SET value='42'").run()
      beforeDb.prepare("INSERT INTO meta(key,value) VALUES('repair_marker','kept') ON CONFLICT(key) DO UPDATE SET value='kept'").run()
      beforeDb.prepare("INSERT OR IGNORE INTO groups(gid,name,dir,created_at) VALUES('01','第二组','第二组',?)").run(new Date().toISOString())
      beforeDb.close()
      const repaired = await plugin.call('wb_repair', { action: 'repair', force: true }, { cwd, sessionId })
      t.eq(repaired.ok, true, '可读旧库可执行强制重建')
      t.eq(repaired.data?.repaired, true, 'repair 报告已重建')
      t.ok(repaired.data?.backupFile && fs.existsSync(path.join(cwd, repaired.data.backupFile)), '备份文件 .bak-<时间> 存在')
      t.ok(String(repaired.data?.backupFile).includes('.bak-'), '备份命名带 .bak-')
      t.eq(repaired.data?.healthy, true, '重建后体检通过')
      t.eq(Array.isArray(repaired.data?.skipped) ? repaired.data.skipped.length : 0, 0, 'repair 不得有整表被跳过')
      const afterDb = new DatabaseSync(path.join(cwd, inspect.data.dbFile), { readOnly: true })
      t.eq(afterDb.prepare("SELECT value FROM meta WHERE key='next_code_file'").get()?.value, '42', 'repair 保留编号 meta')
      t.eq(afterDb.prepare("SELECT value FROM meta WHERE key='repair_marker'").get()?.value, 'kept', 'repair 保留标记 meta')
      t.ok(afterDb.prepare("SELECT 1 AS ok FROM groups WHERE gid='01'").get(), 'repair 保留非默认组')
      afterDb.close()
      const bad = await plugin.call('wb_repair', { action: 'unknown' }, { cwd, sessionId })
      t.eq(bad.ok, false, '未知 action 被拒绝')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
