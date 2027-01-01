// r155：MOD-01 别名元数据与同名消歧（kind/language/culture/time/source · entityType/resolutionStatus/evidenceRefs/relatedEntities · 同名候选）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r155/MOD-01 别名元数据与同名消歧（别名元数据持久化 · 实体索引候选不自动合并）',
  layer: 'tools', kind: 'new', batch: 'R155',
  async run(t) {
    const ws = await makeWorkspace({ name: 'alias-metadata' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, evolution: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const first = await call('wb_write', {
        action: 'create', target: { category: 'species', name: '白猫', subPath: ['甲'] },
        markdown: docText({ title: '白猫', detail: '甲类白猫。' }), reason: '建第一条同名实体',
        alias: [
          { alias: '晶素', kind: 'old', language: 'zh-CN', culture: '双生族', time: '早期讨论', source: '来源A#1-2', resolutionStatus: 'confirmed', evidenceRefs: ['来源A#1-2'], relatedEntities: ['造主'], entityType: 'substance' },
          { alias: '映心', kind: 'nickname', language: 'zh-CN', culture: '双生族', time: '历史版本', source: '来源B#3' },
        ],
      })
      t.eq(first.ok, true, '带元数据别名写入成功')
      const second = await call('wb_write', {
        action: 'create', target: { category: 'species', name: '白猫', subPath: ['乙'] },
        markdown: docText({ title: '白猫', detail: '乙类白猫。' }), reason: '建第二条同名实体（不同子路径）',
        alias: ['斑猫'],
      })
      t.eq(second.ok, true, '第二条同名实体写入成功（未自动合并）')
      const read = await call('wb_read', { detail: 'full', sid: first.data.sid })
      t.ok((read.data?.aliases ?? []).includes('晶素'), '别名仍可按字符串读取')
      const entities = await call('wb_lineage', { action: 'entities' })
      t.eq(entities.ok, true, 'entities 查询成功')
      const ent = (entities.data?.entities ?? []).find((item) => item.anchorSid === first.data.sid)
      t.eq(ent?.entityId, first.data.sid, 'entityId 使用稳定锚点')
      t.eq(ent?.preferredLabel, '白猫', 'preferredLabel 回主名称')
      t.eq(ent?.entityType, 'substance', 'entityType 持久化')
      t.eq(ent?.resolutionStatus, 'uncertain', '存在同名候选时 resolutionStatus 为 uncertain')
      const jing = (ent?.aliasRecords ?? []).find((row) => row.alias === '晶素')
      t.eq(jing?.kind, 'old', '别名 kind=old')
      t.eq(jing?.language, 'zh-CN', '别名 language 持久化')
      t.eq(jing?.culture, '双生族', '别名 culture 持久化')
      t.eq(jing?.time, '早期讨论', '别名 time/source 持久化')
      t.eq(jing?.source, '来源A#1-2', '别名 source 持久化')
      t.ok((jing?.evidenceRefs ?? []).includes('来源A#1-2'), 'evidenceRefs 持久化')
      t.ok((ent?.evidenceRefs ?? []).includes('来源A#1-2'), '实体 evidenceRefs 聚合别名证据')
      t.ok((ent?.relatedEntities ?? []).includes('造主'), 'relatedEntities 持久化')
      t.ok((ent?.aliases ?? []).includes('斑猫') === false, '第二条实体别名不混入第一条')
      const other = (entities.data?.entities ?? []).find((item) => item.anchorSid === second.data.sid)
      t.ok((ent?.sameNameCandidates ?? []).some((c) => c.entityId === second.data.sid && c.reasons.includes('same-preferred-label')), '同名实体列为消歧候选')
      t.ok((other?.sameNameCandidates ?? []).some((c) => c.entityId === first.data.sid), '反向同样保留候选')
      t.eq((other?.resolutionStatus ?? ''), 'uncertain', '另一条同名实体也标为 uncertain')
      t.eq((ent?.sameNameCandidates ?? [])[0]?.note?.includes('仅候选'), true, '候选明确只读、不自动合并')
      const ambiguous = await call('wb_read', { detail: 'brief', name: '白猫', category: 'species' })
      t.eq(ambiguous.ok, false, '不加 subPath 时同名条目报歧义')
      const candidates = ambiguous.data?.candidates ?? []
      t.eq(candidates.length, 2, '歧义回执给两个候选')
      t.ok(candidates.every((c) => Boolean(c.entityId) && Boolean(c.ambiguityHint)), '歧义候选带 entityId 与消歧说明')
      t.eq(candidates.some((c) => (c.aliases ?? []).includes('晶素') && c.resolutionStatus), true, '歧义候选带别名/裁决元数据')
    } finally { ws.cleanup() }
  },
}
