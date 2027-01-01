// r149：跨会话任务书指纹失效检测（被其他会话覆盖/删除 → 释放任务书状态，保留组绑定）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { openPluginDb, closePluginDb, ensureWorkspace, saveSessionTaskbook } from '../../src/infrastructure/plugin-db/index.mjs'
import { bindSession } from '../../src/application/workspace/index.mjs'

export const suite = {
  name: 'r149/任务书指纹跨会话锁定（磁盘不一致释放任务书状态 · 保留组绑定）',
  layer: 'panel', kind: 'new', batch: 'R149',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-taskbook-lock-'))
    try {
      const cwd = path.join(tmp, '会话工作区'); const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true }); fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-taskbook-lock'
      const plugin = await bootPlugin({ dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd } } } }, agents: { get() { return null } } })
      const route = plugin.panelRoutes[0]
      const post = async (body) => { const res = await route.fetch({ method: 'POST', body: { sessionId, ...body }, headers: {} }); const json = await res.json(); return { body: json, data: json?.result ?? json } }
      bindSession(dataDir, sessionId, '00')
      const st0 = await post({ action: 'status' })
      t.eq(st0.data.sessionState?.groupId, '00', '首次状态把旧 JSON 组绑定同步到 DB')
      const taskRel = '大肥鱼工作室/未分组/工作区/任务书.md'
      const taskAbs = path.join(cwd, taskRel)
      fs.mkdirSync(path.dirname(taskAbs), { recursive: true })
      fs.writeFileSync(taskAbs, '# 旧任务书\n', 'utf8')
      const oldSha = crypto.createHash('sha256').update(fs.readFileSync(taskAbs)).digest('hex')
      const db = openPluginDb({ dataDir, roots: [cwd] })
      const wsId = ensureWorkspace(db, { rootPath: cwd })
      saveSessionTaskbook(db, { sessionId, cwd, workspaceId: wsId, taskbookPath: taskRel, taskbookSha256: oldSha, groupId: '00' })
      closePluginDb(db)
      // 模拟另一会话覆盖同一路径的任务书
      fs.writeFileSync(taskAbs, '# 新任务书（另一个会话）\n', 'utf8')
      const newSha = crypto.createHash('sha256').update(fs.readFileSync(taskAbs)).digest('hex')
      const st1 = await post({ action: 'status' })
      t.eq(st1.body.ok, true, '指纹不一致时 status 仍成功')
      const warns = st1.body.warnings ?? st1.data.warnings ?? []
      t.ok(Array.isArray(warns) && warns.some((w) => w?.code === 'TASKBOOK_CHANGED'), '返回 TASKBOOK_CHANGED 警告')
      t.eq(st1.data.sessionState?.groupId, '00', '任务书过期不清除组绑定')
      t.eq(st1.data.sessionState?.taskbookSha256 ?? null, null, '任务书指纹已释放')
      t.eq(st1.data.sessionState?.taskbookStale?.taskbookSha256, oldSha, '返回旧任务书指纹')
      t.eq(st1.data.sessionState?.taskbookStale?.currentSha256, newSha, '返回磁盘当前指纹')
      const view = fs.readFileSync(new URL('../../src/interface/client/sections/worldbook-logic.js', import.meta.url), 'utf8')
      t.includes(view, 'p?.sessionState?.taskbookStale', '客户端识别任务书指纹过期')
      t.includes(view, '检测到任务书已被其他会话改写或删除，旧任务书状态已释放；请重新生成任务书。', '客户端提示重新生成任务书')
    } finally { try { closeAllStores() } catch {} ; try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch {} }
  },
}
