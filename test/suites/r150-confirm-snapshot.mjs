// r150：清单确认快照稳定性（同内容重复确认不改 generatedAt · 专家运行冻结来源清单）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'

export const suite = {
  name: 'r150/清单确认快照稳定（重复确认不刷新 generatedAt · 专家运行冻结来源清单）',
  layer: 'panel',
  kind: 'new',
  batch: 'R150',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-confirm-snapshot-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-confirm-snapshot'
      const agent = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd } }, followup() {} }
      const plugin = await bootPlugin({ dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd } } } }, agents: { get() { return agent } } })
      const route = plugin.panelRoutes[0]
      const post = async (body) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId, ...body }, headers: {} })
        const json = await response.json()
        return { body: json, data: json?.result ?? json }
      }
      const inbox = path.join(cwd, '大肥鱼仓库', '未分组', '投递')
      fs.mkdirSync(inbox, { recursive: true })
      fs.writeFileSync(path.join(inbox, '稿.txt'), '一\n二\n三\n', 'utf8')
      const manifestPath = path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '来源清单.json')
      const hashOf = () => crypto.createHash('sha256').update(fs.readFileSync(manifestPath)).digest('hex')

      const scan1 = await post({ action: 'scan' })
      const ids1 = scan1.data.inventory.entries.filter((e) => e.selectable !== false).map((e) => e.id)
      const confirm1 = await post({ action: 'confirm', selected: ids1 })
      t.eq(confirm1.body.ok, true, '首次确认成功')
      const before = fs.readFileSync(manifestPath, 'utf8')
      const generatedAt = JSON.parse(before).generatedAt
      const hashBefore = hashOf()

      await new Promise((resolve) => setTimeout(resolve, 30))
      const confirm2 = await post({ action: 'confirm', selected: ids1 })
      t.eq(confirm2.body.ok, true, '同一份清单重复确认成功')
      t.eq(JSON.parse(fs.readFileSync(manifestPath, 'utf8')).generatedAt, generatedAt, '同内容重复确认不刷新 generatedAt')
      t.eq(hashOf(), hashBefore, '同内容重复确认不改变来源清单字节/hash')

      fs.writeFileSync(path.join(inbox, '稿2.txt'), '四\n五\n', 'utf8')
      const scan2 = await post({ action: 'scan' })
      const ids2 = scan2.data.inventory.entries.filter((e) => e.selectable !== false).map((e) => e.id)
      const frozen = await post({ action: 'confirm', selected: ids2, freezeManifest: true })
      t.eq(frozen.body.ok, false, '专家运行中确认修改后的清单被拒绝')
      t.ok(JSON.stringify(frozen.body).includes('冻结'), '拒绝提示说明来源清单已冻结')
      t.eq(hashOf(), hashBefore, '拒绝时不改写来源清单')

      const allowed = await post({ action: 'confirm', selected: ids2 })
      t.eq(allowed.body.ok, true, '非运行状态允许确认修改后的清单')
      t.eq(JSON.parse(fs.readFileSync(manifestPath, 'utf8')).confirmed === undefined, true, '来源清单仍为原结构')
      t.ok(hashOf() !== hashBefore, '内容确实变化时才改写来源清单')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
