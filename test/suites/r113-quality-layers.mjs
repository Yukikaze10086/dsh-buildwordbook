// r113：MOD-03 质量门分层（数据合同/真实性权威/结构完整性/语义审计）——语义审计明确 not-evaluated。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { qualityLayersOf } from '../../src/application/entries/index.mjs'

export const suite = {
  name: 'r113/MOD-03 校验分层（四层质量门 · 语义审计不伪造结论）',
  layer: 'tools',
  kind: 'new',
  batch: 'R113',
  async run(t) {
    const ws = await makeWorkspace({ name: 'quality-layers' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, validate: true }), 'utf8')
      fs.mkdirSync(path.join(ws.cwd, '大肥鱼仓库', '未分组', '投递'), { recursive: true })
      fs.writeFileSync(path.join(ws.cwd, '大肥鱼仓库', '未分组', '投递', '稿子.txt'), '稿子正文。\n', 'utf8')
      fs.writeFileSync(path.join(logs, '来源清单.json'), JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), cwd: ws.cwd, sources: [{ path: '大肥鱼仓库/未分组/投递/稿子.txt', role: 'user-material', confirmed: true, group: '00', kind: 'file', fingerprint: 'sha256:0000', label: '稿子.txt', url: null }] }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const created = await call('wb_write', { action: 'create', target: { category: 'species', name: '分层校验样本' }, markdown: docText({ title: '分层校验样本', detail: '一条正常设定。' }), reason: '建样本' })
      t.eq(created.ok, true, '建样本成功')

      /* ① 干净条目：前三层 passed，第四层 not-evaluated */
      const clean = await call('wb_validate', { scope: 'entry', sid: created.data.sid })
      t.eq(clean.ok, true, 'wb_validate 正常返回')
      t.ok(Boolean(clean.data?.layers), '回执带 layers')
      t.eq(clean.data.layers.dataContract?.status, 'passed', '干净条目：数据合同 passed')
      t.eq(clean.data.layers.authenticity?.status, 'passed', '干净条目：真实性/权威 passed')
      t.eq(clean.data.layers.structure?.status, 'passed', '干净条目：结构完整性 passed')
      t.eq(clean.data.layers.semanticAudit?.status, 'not-evaluated', '语义审计始终 not-evaluated（由专家负责）')
      t.ok(String(clean.data.layers.semanticAudit?.note ?? '').includes('专家'), '语义审计说明由专家判断')
      t.eq(clean.data.qualitySummary?.passed, true, 'clean qualitySummary.passed=true')
      t.ok((clean.data.qualitySummary?.notEvaluated ?? []).includes('semanticAudit'), 'qualitySummary 明确标出未评估的语义层')

      /* ② 坏候选正文：CANDIDATE_TEXT 归入数据合同层 */
      const bad = await call('wb_validate', { scope: 'entry', sid: created.data.sid, text: '没有首行标题的一段坏候选正文' })
      t.eq(bad.data?.candidate?.ok, false, '坏候选正文判为不合格')
      t.ok((bad.data.layers.dataContract?.findings ?? []).some((f) => f.code === 'CANDIDATE_TEXT'), '数据合同层包含 CANDIDATE_TEXT')
      t.eq(bad.data.layers.dataContract?.status, 'blocked', 'CANDIDATE_TEXT 为确定性阻断')
      t.eq(bad.data.layers.authenticity?.status, 'passed', '坏候选不误记到真实性层')
      t.eq(bad.data.layers.structure?.status, 'passed', '坏候选不误记到结构层')
      t.eq(bad.data.layers.semanticAudit?.status, 'not-evaluated', '坏候选下语义审计仍不伪造结论')
      t.eq(bad.data.qualitySummary?.passed, false, '有确定性发现时 qualitySummary.passed=false')

      /* ③ 整组校验也带分层 */
      const chapter = await call('wb_validate', { scope: 'chapter' })
      t.eq(chapter.ok, true, 'chapter 校验正常返回')
      t.ok(Boolean(chapter.data?.layers), 'chapter 回执带 layers')
      t.ok(['passed', 'warning'].includes(chapter.data.layers.dataContract?.status), 'chapter 数据合同层为 passed/warning')
      t.eq(chapter.data.layers.semanticAudit?.status, 'not-evaluated', 'chapter 语义审计 not-evaluated')

      /* ④ 分层纯函数：结构码与真实性码归对层 */
      const mapped = qualityLayersOf([
        { code: 'FIDELITY_GAP', name: '甲' },
        { code: 'RELATION_DANGLING', name: '乙' },
        { code: 'SCAN_ERROR', name: '丙' },
      ])
      t.eq(mapped.layers.authenticity.status, 'warning', 'FIDELITY_GAP 归真实性层')
      t.eq(mapped.layers.structure.status, 'blocked', 'RELATION_DANGLING 归结构层并标 blocked')
      t.eq(mapped.layers.dataContract.status, 'blocked', 'SCAN_ERROR 归数据合同层并标 blocked')
      t.eq(mapped.qualitySummary.warning, 1, 'qualitySummary 分别统计 warning（FIDELITY_GAP）')
      t.eq(mapped.qualitySummary.blocked, 2, 'qualitySummary 分别统计确定性 blocking（RELATION_DANGLING/SCAN_ERROR）')
      t.eq(mapped.layers.semanticAudit.status, 'not-evaluated', '语义层仍未评估，不混入确定性 blocked')
    } finally { ws.cleanup() }
  },
}
