// r59：父代理只读来源 role 修正 + 审计（不增删已确认来源）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'

export const suite = {
  name: 'r59/来源 role 修正（父代理只改标签 · 审计 · 不增删来源）',
  layer: 'panel',
  kind: 'new',
  batch: 'R59',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-source-relabel-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-source-relabel'
      const agent = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd } } }
      const plugin = await bootPlugin({
        dataDir,
        withConnection: true,
        config: { layout: 'v2' },
        sessions: { async get(id) { return { header: { id, cwd } } } },
        agents: { get() { return agent } },
      })
      const route = plugin.panelRoutes[0]
      const post = async (body) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId, ...body }, headers: {} })
        const json = await response.json()
        return { body: json, data: json?.result ?? json }
      }
      const inbox = path.join(cwd, '大肥鱼仓库', '未分组', '投递')
      fs.mkdirSync(inbox, { recursive: true })
      fs.writeFileSync(path.join(inbox, '稿.txt'), '一\n二\n三\n四\n五\n', 'utf8')
      const scan = await post({ action: 'scan' })
      const entries = scan.data.inventory.entries ?? []
      await post({ action: 'confirm', selected: entries.filter((e) => e.selectable !== false).map((e) => e.id) })
      const manifestFile = path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '来源清单.json')
      const before = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
      const sourcePath = before.sources[0].path
      const relabeled = await plugin.call('wb_sources', { action: 'relabel', path: sourcePath, role: 'assistant-restate', reason: '内容其实是 AI 整理稿' }, { cwd, sessionId })
      t.eq(relabeled.ok, true, '父代理可以修正来源 role 标签')
      t.eq(relabeled.data?.changed, true, 'role 发生变更')
      t.eq(relabeled.data?.oldRole, 'user-material', '记录旧 role')
      const after = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
      t.eq(after.sources.length, before.sources.length, '只改标签，不增删来源')
      t.eq(after.sources[0].role, 'assistant-restate', '清单中的 role 已更新')
      const audit = fs.readFileSync(path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '来源角色修正记录.jsonl'), 'utf8')
      t.ok(audit.includes('内容其实是 AI 整理稿') && audit.includes('assistant-restate'), '写入角色修正审计记录')

      const bad = await plugin.call('wb_sources', { action: 'relabel', path: sourcePath, role: 'exclude', reason: '不应允许' }, { cwd, sessionId })
      t.eq(bad.ok, false, '不允许把只读修正写成 exclude/非法 role')
      const afterBad = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
      t.eq(afterBad.sources[0].role, 'assistant-restate', '失败时清单 role 不变')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
