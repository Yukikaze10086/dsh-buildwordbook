// r60：释放内容组（仓库来源迁默认组 · 哈希冲突规则 · 工作室产物 ZIP + 重建清单 · 注册表移除/审计）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { pendingCleanupWarnings, markCleanupNoticesDelivered } from '../../src/application/workspace/index.mjs'

export const suite = {
  name: 'r60/释放分组（仓库来源迁移 · ZIP 备份 · 重建清单 · 审计）',
  layer: 'panel',
  kind: 'new',
  batch: 'R60',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-group-release-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-group-release'
      const agent = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd } } }
      const plugin = await bootPlugin({ dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd } } } }, agents: { get() { return agent } } })
      const route = plugin.panelRoutes[0]
      const post = async (body) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId, ...body }, headers: {} })
        const json = await response.json()
        return { body: json, data: json?.result ?? json }
      }
      const created = await post({ action: 'groups', create: '第二组' })
      const gid = created.data?.created?.gid ?? created.data?.created?.gid
      t.ok(Boolean(gid), '新建测试组成功')
      if (!gid) return
      const repoGroup = path.join(cwd, '大肥鱼仓库', '第二组')
      const repoDefault = path.join(cwd, '大肥鱼仓库', '未分组')
      const studioGroup = path.join(cwd, '大肥鱼工作室', '第二组')
      fs.mkdirSync(path.join(repoGroup, '投递'), { recursive: true })
      fs.mkdirSync(path.join(repoGroup, '分享链接'), { recursive: true })
      fs.mkdirSync(path.join(repoDefault, '投递'), { recursive: true })
      fs.mkdirSync(path.join(repoDefault, '分享链接'), { recursive: true })
      fs.writeFileSync(path.join(repoDefault, '投递', '同名不同.txt'), '默认内容\n', 'utf8')
      fs.writeFileSync(path.join(repoGroup, '投递', '同名不同.txt'), '组内内容\n', 'utf8')
      fs.writeFileSync(path.join(repoDefault, '投递', '同名相同.txt'), '相同\n', 'utf8')
      fs.writeFileSync(path.join(repoGroup, '投递', '同名相同.txt'), '相同\n', 'utf8')
      fs.writeFileSync(path.join(repoDefault, '分享链接', '链接清单.txt'), '# 世界全书助手 · 网页链接\n# 说明\nhttps://example.com/a\n', 'utf8')
      fs.writeFileSync(path.join(repoGroup, '分享链接', '链接清单.txt'), '# 世界全书助手 · 网页链接\nhttps://example.com/a\nhttps://example.com/b\n', 'utf8')
      fs.mkdirSync(path.join(studioGroup, '设定'), { recursive: true })
      fs.mkdirSync(path.join(studioGroup, '成品'), { recursive: true })
      fs.writeFileSync(path.join(studioGroup, '设定', '设定条目.txt'), '# 条目\n正文\n', 'utf8')
      fs.writeFileSync(path.join(studioGroup, '成品', '世界书.html'), '<html>book</html>', 'utf8')
      const work = path.join(studioGroup, '工作区')
      fs.mkdirSync(work, { recursive: true })
      fs.writeFileSync(path.join(work, '来源清单.json'), JSON.stringify({ sources: [{ path: `大肥鱼仓库/第二组/投递/同名不同.txt`, role: 'user-material', group: gid }] }), 'utf8')
      fs.writeFileSync(path.join(work, '来源分组.json'), JSON.stringify({ groups: { [gid]: { name: '第二组', files: [`大肥鱼仓库/第二组/投递/同名不同.txt`], urls: [] }, '00': { name: '未分组', files: [], urls: [] } } }), 'utf8')

      const released = await post({ action: 'groups', release: gid, reason: '测试释放' })
      t.eq(released.body.ok, true, '释放组动作成功')
      t.eq(released.data?.released?.gid, gid, '回执记录被释放组')
      t.eq(fs.existsSync(path.join(repoDefault, '投递', '同名相同.txt')), true, '相同哈希的仓库文件覆盖到默认组')
      t.eq(fs.existsSync(path.join(repoGroup, '投递', '同名相同.txt')), false, '原组同名相同文件已移动')
      t.eq(fs.existsSync(path.join(repoDefault, '投递', '同名不同 (来源组 ' + gid + ').txt')), true, '不同哈希文件加来源组后缀')
      t.eq(fs.readFileSync(path.join(repoDefault, '投递', '同名不同.txt'), 'utf8'), '默认内容\n', '默认组原不同哈希文件保留')
      t.eq(fs.existsSync(path.join(repoDefault, '投递', '同名不同.txt')), true, '默认组原不同哈希文件仍在')
      const links = fs.readFileSync(path.join(repoDefault, '分享链接', '链接清单.txt'), 'utf8')
      t.ok(links.includes('https://example.com/a') && links.includes('https://example.com/b'), '链接清单合并去重')
      t.eq(fs.existsSync(path.join(studioGroup, '设定', '设定条目.txt')), true, '工作室产物保留原地')
      t.eq(fs.existsSync(path.join(studioGroup, '成品', '世界书.html')), true, '工作室成品保留原地')
      t.ok(released.data?.backup && fs.existsSync(path.join(cwd, released.data.backup)), '产物包.zip 已生成')
      t.ok(released.data?.rebuildManifest && fs.existsSync(path.join(cwd, released.data.rebuildManifest)), '重建清单.json 已生成')
      const rebuild = JSON.parse(fs.readFileSync(path.join(cwd, released.data.rebuildManifest), 'utf8'))
      t.eq(rebuild.group?.gid, gid, '重建清单记录组')
      t.ok(Array.isArray(rebuild.originalCorpus) && rebuild.originalCorpus.length > 0, '重建清单记录原语料及 role/哈希')
      t.ok(Array.isArray(rebuild.studioProducts) && rebuild.studioProducts.length > 0, '重建清单记录工作室产物')
      t.ok(String(rebuild.backup?.file ?? '').endsWith('产物包.zip'), '重建清单记录备份路径')
      const manifest = JSON.parse(fs.readFileSync(path.join(work, '来源清单.json'), 'utf8'))
      t.eq(manifest.sources[0].group, '00', '来源清单的 group 标签改为 00')
      t.ok(String(manifest.sources[0].path).startsWith('大肥鱼仓库/未分组/'), '来源清单路径更新为默认组')
      const groupMap = JSON.parse(fs.readFileSync(path.join(work, '来源分组.json'), 'utf8'))
      t.eq(groupMap.groups[gid] ?? null, null, '来源分组.json 移除旧组桶')
      t.ok(Array.isArray(groupMap.groups['00']?.files) && groupMap.groups['00'].files.length > 0, '来源归并到 00 桶')
      const statusAfter = await post({ action: 'status' })
      t.eq(statusAfter.data?.releasedGroups?.some((g) => g.gid === gid), true, 'status 暴露已释放组审计')
      t.eq(statusAfter.data?.groups?.some((g) => g.gid === gid), false, '活跃分组列表已移除被释放组')
      const pendingWarn = pendingCleanupWarnings(cwd, { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      t.eq(pendingWarn.some((g) => g.gid === gid), true, '已释放组进入轮末待清理警告队列')
      markCleanupNoticesDelivered(cwd, { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', gids: [gid] })
      t.eq(pendingCleanupWarnings(cwd, { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' }).some((g) => g.gid === gid), false, '轮末提示送达后不再重复入队')
      const releasedFile = path.join(cwd, '大肥鱼工作室', '.wb', 'released-groups.json')
      t.eq(fs.existsSync(releasedFile), true, '写已释放审计文件')
      const cannot = await post({ action: 'groups', release: '00' })
      t.eq(cannot.body.ok, false, '默认组 00 拒绝释放')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
