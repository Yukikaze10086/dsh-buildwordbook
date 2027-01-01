// r100：组级清单元数据写入插件控制面 DB（组级权威快照 + 跨组候选索引；文件删除后 status 仍可读；兼容回退）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { openPluginDb, closePluginDb, ensureWorkspace, loadInventorySnapshot } from '../../src/infrastructure/plugin-db/index.mjs'

export const suite = {
  name: 'r100/组级清单元数据入库（候选索引 + 组级权威快照 + 兼容回退）',
  layer: 'panel',
  kind: 'new',
  batch: 'R100',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-inventory-db-'))
    try {
      const cwd = path.join(tmp, '工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true }); fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-inventory-db'
      const agent = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd } } }
      const plugin = await bootPlugin({ dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd } } } }, agents: { get() { return agent } } })
      const route = plugin.panelRoutes[0]
      const post = async (body) => { const res = await route.fetch({ method: 'POST', body: { sessionId, ...body }, headers: {} }); const json = await res.json(); return { body: json, data: json?.result ?? json } }
      const made = await post({ action: 'groups', create: '灰灰组' })
      const gid2 = String(made.data?.created?.gid ?? '')
      t.ok(Boolean(gid2), '建立第二组')
      fs.mkdirSync(path.join(cwd, '大肥鱼仓库', '未分组', '投递'), { recursive: true })
      fs.writeFileSync(path.join(cwd, '大肥鱼仓库', '未分组', '投递', '默认稿.txt'), '默认组文本。\n'.repeat(5), 'utf8')
      fs.mkdirSync(path.join(cwd, '大肥鱼仓库', '灰灰组', '投递'), { recursive: true })
      fs.writeFileSync(path.join(cwd, '大肥鱼仓库', '灰灰组', '投递', '灰灰稿.txt'), '灰灰组文本。\n'.repeat(5), 'utf8')
      const scan = await post({ action: 'scan' })
      t.eq(scan.body.ok, true, '扫描成功')
      const db = openPluginDb({ dataDir, roots: [cwd] })
      const workspaceId = ensureWorkspace(db, { rootPath: cwd })
      const candidates = loadInventorySnapshot(db, { workspaceId, groupId: '*', kind: 'candidates' })
      const group2 = loadInventorySnapshot(db, { workspaceId, groupId: gid2, kind: 'group' })
      const group0 = loadInventorySnapshot(db, { workspaceId, groupId: '00', kind: 'group' })
      closePluginDb(db)
      t.ok(candidates && Array.isArray(candidates.entries) && candidates.entries.length >= 2, '候选索引写入控制面 DB，含全部组')
      t.ok(group2 && Array.isArray(group2.entries) && group2.entries.length === 1 && group2.entries.every((e) => String(e.gid) === gid2), '第二组组级权威快照只含本组来源')
      t.ok(group0 && group0.entries.length === 1 && group0.entries.every((e) => String(e.gid) === '00'), '默认组组级权威快照只含本组来源')
      t.ok(group2 && group2.groups?.length === 1 && String(group2.groups[0].gid) === gid2, '组级快照只保留本组分组元数据')
      const inventoryFile = path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '清单.json')
      if (fs.existsSync(inventoryFile)) fs.rmSync(inventoryFile, { force: true })
      const { pipelineStatus } = await import('../../src/application/workflows/index.mjs')
      const { contextForExec } = await import('../../src/application/workspace/index.mjs')
      const ctx = contextForExec({ agent: { session: { header: { id: sessionId, cwd } } } }, { dataDir, cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', layout: 'v2' }, { mode: 'rw' })
      const status = pipelineStatus(ctx)
      t.ok(Array.isArray(status.inventory?.entries) && status.inventory.entries.length >= 2, '清单文件删除后 pipelineStatus 仍从控制面 DB 读取跨组候选索引')
      const entries = status.inventory.entries
      t.ok(entries.some((e) => String(e.gid) === gid2) && entries.some((e) => String(e.gid) === '00'), 'DB 候选索引同时保留两个组')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore */ }
    }
  },
}