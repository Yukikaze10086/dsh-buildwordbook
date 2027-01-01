// r120：EX-01 声明级意图/权威元数据（wb_sources declare/declarations · 工具不能自报 confirmed · 不写 canon）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r120/EX-01 声明意图与权威（declare/declarations · confirmed 仅用户 · 不改 canon）',
  layer: 'tools',
  kind: 'new',
  batch: 'R120',
  async run(t) {
    const ws = await makeWorkspace({ name: 'declaration-intent' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.mkdirSync(path.join(ws.cwd, '大肥鱼仓库', '未分组', '投递'), { recursive: true })
      fs.writeFileSync(path.join(ws.cwd, '大肥鱼仓库', '未分组', '投递', '稿子.txt'), '第一行。\n第二行。\n第三行。\n', 'utf8')
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, write: true }), 'utf8')
      fs.writeFileSync(path.join(logs, '来源清单.json'), JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), cwd: ws.cwd, sources: [{ path: '大肥鱼仓库/未分组/投递/稿子.txt', role: 'user-material', confirmed: true, group: '00', kind: 'file', fingerprint: 'sha256:0000', label: '稿子.txt', url: null }] }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const empty = await call('wb_sources', { action: 'declarations' })
      t.eq(empty.ok, true, 'declarations 初始可查')
      t.eq(empty.data?.total, 0, '初始没有声明记录')
      const declared = await call('wb_sources', { action: 'declare', path: '大肥鱼仓库/未分组/投递/稿子.txt', from: 1, to: 3, origin: 'author', intent: 'proposal', authority: 'provisional', scope: 'global', note: '作者说“也许可以”', reason: '记录待定提议' })
      t.eq(declared.ok, true, 'declare 成功')
      const item = declared.data?.declared
      t.ok(Boolean(item?.id), '声明有 id')
      t.eq(item?.origin, 'author', 'origin=author')
      t.eq(item?.intent, 'proposal', 'intent=proposal（不是 assertion）')
      t.eq(item?.authority, 'provisional', 'authority=provisional（未确认）')
      t.eq(item?.scope, 'global', 'scope 记录 global')
      t.eq(item?.confirmation, null, 'confirmation 为 null（工具不能自报确认）')
      t.eq(item?.from, 1, 'from 行号')
      t.eq(item?.to, 3, 'to 行号')
      t.ok(Boolean(item?.evidence?.manifestDigest), '证据带清单指纹')
      t.includes(declared.data?.note ?? '', 'confirmed 只能由用户确认', '回执说明 confirmed 归用户')
      const listed = await call('wb_sources', { action: 'declarations', path: '大肥鱼仓库/未分组/投递/稿子.txt' })
      t.eq(listed.data?.total, 1, 'declarations 按 path 能查到 1 条')
      t.eq(listed.data?.items?.[0]?.intent, 'proposal', '查回 intent=proposal')
      t.ok(String(listed.data?.file ?? '').endsWith('声明意图.json'), '台账落在 声明意图.json')
      t.eq(fs.existsSync(path.join(logs, '声明意图.json')), true, '声明台账已落盘')

      const confirmed = await call('wb_sources', { action: 'declare', path: '大肥鱼仓库/未分组/投递/稿子.txt', origin: 'author', intent: 'assertion', authority: 'confirmed' })
      t.eq(confirmed.code, 'INVALID_CONTENT', '工具自报 confirmed 被拒')
      t.includes(confirmed.hint ?? '', '用户裁决', '拒绝提示 confirmed 归用户裁决')
      const all = await call('wb_sources', { action: 'declarations' })
      t.eq(all.data?.total, 1, '被拒的 confirmed 没有写入台账')

      const missing = await call('wb_sources', { action: 'declare', path: '大肥鱼仓库/未分组/投递/不存在.txt', origin: 'author', intent: 'proposal', authority: 'provisional' })
      t.eq(missing.code, 'NOT_FOUND', '未确认来源不能声明意图')
      const badOrigin = await call('wb_sources', { action: 'declare', path: '大肥鱼仓库/未分组/投递/稿子.txt', origin: 'nobody', intent: 'proposal', authority: 'provisional' })
      t.eq(badOrigin.code, 'INVALID_CONTENT', '非法 origin 被拒')
      const badIntent = await call('wb_sources', { action: 'declare', path: '大肥鱼仓库/未分组/投递/稿子.txt', origin: 'ai', intent: 'maybe', authority: 'provisional' })
      t.eq(badIntent.code, 'INVALID_CONTENT', '非法 intent 被拒')
      const badRange = await call('wb_sources', { action: 'declare', path: '大肥鱼仓库/未分组/投递/稿子.txt', from: 5, to: 2, origin: 'author', intent: 'proposal', authority: 'provisional' })
      t.eq(badRange.code, 'INVALID_CONTENT', 'to<from 的行区间被拒')

      /* 不写 canon：没有条目文件/库条目被创建 */
      const docsDir = ws.paths.docs
      const docFiles = fs.existsSync(docsDir) ? fs.readdirSync(docsDir, { recursive: true }).filter((n) => String(n).endsWith('.txt')) : []
      t.eq(docFiles.length, 0, '声明元数据不写任何 canon 条目文件')
      const status = await call('wb_status', {})
      t.eq(status.data?.counts?.entries ?? 0, 0, '声明元数据不创建库条目')
    } finally { ws.cleanup() }
  },
}
