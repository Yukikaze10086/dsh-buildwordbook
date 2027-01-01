// r129：MOD-01 实体索引只读视图（wb_lineage action=entities · 锚点/别名/旧SID重定向 · 按旧名旧SID定位）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r129/MOD-01 实体索引（entities · anchorSid/别名/redirectedSids · 旧引用可定位）',
  layer: 'tools',
  kind: 'new',
  batch: 'R129',
  async run(t) {
    const ws = await makeWorkspace({ name: 'entity-index' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, delete: true, evolution: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const target = await call('wb_write', { action: 'create', target: { category: 'species', name: '稳定锚点甲' }, markdown: docText({ title: '稳定锚点甲', detail: '目标。' }), reason: '目标', alias: ['锚点别名'] })
      const source = await call('wb_write', { action: 'create', target: { category: 'species', name: '旧实体乙' }, markdown: docText({ title: '旧实体乙', detail: '来源。' }), reason: '来源', alias: ['旧别称'] })
      t.eq(target.ok && source.ok, true, '建好目标与来源')
      const merged = await call('wb_move', { action: 'merge', target: { sid: target.data.sid }, sources: [{ sid: source.data.sid }], baseRev: target.data.rev, reason: '合并到稳定锚点' })
      t.eq(merged.ok, true, '合并成功')

      const all = await call('wb_lineage', { action: 'entities' })
      t.eq(all.ok, true, 'entities 列表成功')
      t.ok(Array.isArray(all.data?.entities), '返回 entities 数组')
      const ent = (all.data?.entities ?? []).find((e) => e.anchorSid === target.data.sid)
      t.ok(Boolean(ent), '找到目标的实体记录')
      t.eq(ent?.name, '稳定锚点甲', 'anchor 名称是合并目标')
      t.ok((ent?.aliases ?? []).includes('锚点别名'), '用户别名列入实体 aliases')
      t.ok((ent?.aliases ?? []).includes('旧实体乙'), '来源旧名成为实体别名')
      t.ok((ent?.aliases ?? []).includes('旧别称'), '来源旧别称成为实体别名')
      t.eq((ent?.aliases ?? []).some((a) => String(a).includes('@@redirect')), false, '内部 SID 重定向键不混入用户别名列表')
      t.ok((ent?.redirectedSids ?? []).includes(source.data.sid), 'redirectedSids 列出旧来源 SID')
      t.ok(Boolean(ent?.displayId), '实体回执带 displayId')

      const byOldName = await call('wb_lineage', { action: 'entities', name: '旧实体乙' })
      t.eq(byOldName.ok, true, '按旧名查询实体成功')
      t.eq(byOldName.data?.entities?.[0]?.anchorSid, target.data.sid, '旧名定位到稳定锚点')
      t.eq(byOldName.data?.query?.resolvedSid, target.data.sid, 'query.resolvedSid 指向目标')
      const byOldSid = await call('wb_lineage', { action: 'entities', sid: source.data.sid })
      t.eq(byOldSid.ok, true, '按旧 SID 查询实体成功')
      t.eq(byOldSid.data?.entities?.[0]?.anchorSid, target.data.sid, '旧 SID 定位到稳定锚点')
      const byAlias = await call('wb_lineage', { action: 'entities', name: '旧别称' })
      t.eq(byAlias.data?.entities?.[0]?.anchorSid, target.data.sid, '旧别名定位到稳定锚点')
    } finally { ws.cleanup() }
  },
}
