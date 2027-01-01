// r99：只勾选其他组来源时，确认自动绑定目标组并写入该组工作区；随后任务书目标组随之切换。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'

export const suite = {
  name: 'r99/确认他组来源自动切换目标组（灰灰组问题回归）',
  layer: 'panel',
  kind: 'new',
  batch: 'R99',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-confirm-group-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true }); fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-confirm-group'
      const agent = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd } } }
      const plugin = await bootPlugin({ dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd } } } }, agents: { get() { return agent } } })
      const route = plugin.panelRoutes[0]
      const post = async (body) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId, ...body }, headers: {} })
        const json = await response.json()
        return { body: json, data: json?.result ?? json }
      }
      const made = await post({ action: 'groups', create: '灰灰组' })
      const gid2 = made.data?.created?.gid
      t.ok(Boolean(gid2), '建立灰灰组')
      fs.mkdirSync(path.join(cwd, '大肥鱼仓库', '灰灰组', '投递'), { recursive: true })
      fs.writeFileSync(path.join(cwd, '大肥鱼仓库', '灰灰组', '投递', '灰灰稿.txt'), '灰灰组的设定文本。\n'.repeat(10), 'utf8')
      const scan = await post({ action: 'scan' })
      const entries = scan.data.inventory?.entries ?? []
      const item = entries.find((e) => e.gid === gid2 && e.selectable !== false)
      t.ok(Boolean(item), '扫描清单把灰灰组来源归到灰灰组 gid')
      const before = await post({ action: 'status' })
      t.eq(before.data.group?.gid, '00', '确认前会话仍绑定默认组 00')
      const confirmed = await post({ action: 'confirm', selected: [item.id] })
      t.eq(confirmed.body.ok, true, '只确认灰灰组来源成功（不再被 foreign 拒绝）')
      t.eq(confirmed.data?.group?.gid, String(gid2), '确认回执标明已切到灰灰组')
      const status = await post({ action: 'status' })
      t.eq(status.data.group?.gid, String(gid2), '确认后会话绑定自动切到灰灰组')
      const grayManifest = path.join(cwd, '大肥鱼工作室', '灰灰组', '工作区', '来源清单.json')
      const defaultManifest = path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '来源清单.json')
      t.eq(fs.existsSync(grayManifest), true, '来源清单写入灰灰组自己的 工作区/来源清单.json')
      t.eq(fs.existsSync(defaultManifest), false, '默认组 00 没有被写入错误清单')
      const manifest = JSON.parse(fs.readFileSync(grayManifest, 'utf8'))
      t.eq(manifest.sources?.[0]?.group, String(gid2), '清单里的来源 group 为灰灰组')
      t.includes(String(manifest.sources?.[0]?.path ?? ''), '灰灰组', '清单来源路径属于灰灰组')
      const task = await post({ action: 'task', mode: 'full' })
      t.eq(task.body.ok, true, '确认后能生成任务书')
      t.eq(task.data?.group?.gid, String(gid2), '任务书目标组是灰灰组，不再是默认组 00')
      t.includes(String(task.data?.taskPath ?? ''), '灰灰组', '任务书路径位于灰灰组工作区')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore */ }
    }
  },
}