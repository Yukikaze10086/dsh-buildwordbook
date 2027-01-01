// r123：EX-01 整理 finalize 声明申报守卫（未确认 proposal/question 等必须逐个申报，不静默当事实）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildManifestSnapshot, finalizeCurator, writeHandoff } from '../../src/application/experts/index.mjs'

export const suite = {
  name: 'r123/EX-01 finalize 声明守卫（未确认声明必须在 declarationReview 申报）',
  layer: 'panel',
  kind: 'new',
  batch: 'R123',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-decl-guard-'))
    try {
      const cwd = tmp
      const groupArea = '大肥鱼工作室/未分组/工作区'
      const docsDir = '大肥鱼工作室/未分组/设定'
      const draftDir = `${groupArea}/草稿/拆解`
      const manifestPath = '大肥鱼工作室/.wb/logs/来源清单.json'
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      const taskPath = `${groupArea}/任务书-00-未分组.md`
      fs.mkdirSync(path.dirname(path.join(cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, sourcePath), '第一行\n第二行\n', 'utf8')
      fs.mkdirSync(path.dirname(path.join(cwd, manifestPath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, manifestPath), JSON.stringify({ sources: [{ path: sourcePath, role: 'user-material', confirmed: true, group: '00', kind: 'file' }] }), 'utf8')
      fs.mkdirSync(path.join(cwd, docsDir), { recursive: true })
      fs.mkdirSync(path.join(cwd, draftDir), { recursive: true })
      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      const handoff = writeHandoff({ cwd, taskPath, runId: 'run-decl-guard', sessionId: 'session-decl-guard', group: { gid: '00', name: '未分组' }, mode: 'full', tier: 'full-power', tierLabel: '全力模式', experts: { curator: true, optimizer: false }, expertsLabel: '设定整理专家', manifestPath, manifestSha256: snapshot.manifestSha256, manifestDigest: snapshot.manifestDigest, docsDir, draftDir, sources: snapshot.sources, contract: { twoPhase: true, strictValidate: true, citeEnabled: true } }).data
      const ledgerFile = path.join(cwd, groupArea, '声明意图.json')
      const baseItems = [
        { id: 'decl-1', path: sourcePath, intent: 'proposal', authority: 'provisional', confirmation: null },
        { id: 'decl-2', path: sourcePath, intent: 'question', authority: 'provisional', confirmation: null },
        { id: 'decl-3', path: sourcePath, intent: 'proposal', authority: 'provisional', status: 'rejected', confirmation: { by: 'user', decision: 'rejected' } },
        { id: 'decl-4', path: sourcePath, intent: 'assertion', authority: 'confirmed', confirmation: { by: 'user', decision: 'confirmed' } },
      ]
      fs.writeFileSync(ledgerFile, JSON.stringify({ version: 1, items: baseItems }, null, 2), 'utf8')

      const r1 = finalizeCurator({ cwd, handoff, summary: '整理测试' })
      t.eq(r1.finalized === true, false, '有未申报声明时不能 finalized')
      t.eq(r1.blocked, true, '返回 blocked')
      const e1 = r1.errors ?? []
      t.ok(e1.some((x) => x.includes('未确认声明 decl-1')), '未申报的 proposal 声明被点名')
      t.ok(e1.some((x) => x.includes('未确认声明 decl-2')), '未申报的 question 声明被点名')
      t.eq(e1.some((x) => x.includes('decl-3')), false, '已驳回声明不要求申报')
      t.eq(e1.some((x) => x.includes('decl-4')), false, '已确认 assertion 不要求申报')

      const r2 = finalizeCurator({ cwd, handoff, summary: '整理测试', declarationReview: [{ id: 'decl-1', isolated: true, note: '待定内容未写入正式字段' }, { id: 'decl-2', isolated: true, note: '提问未当作确认事实' }] })
      const e2 = r2.errors ?? []
      t.eq(e2.some((x) => x.includes('未确认声明')), false, '全部申报后不再有声明守卫错误（其他 finalize 门仍照常）')

      const updatedItems = baseItems.map((x) => x.id === 'decl-2' ? { ...x, authority: 'confirmed', confirmation: { by: 'user', decision: 'confirmed' } } : x)
      fs.writeFileSync(ledgerFile, JSON.stringify({ version: 1, items: updatedItems }, null, 2), 'utf8')
      const r3 = finalizeCurator({ cwd, handoff, summary: '整理测试' })
      const e3 = r3.errors ?? []
      t.ok(e3.some((x) => x.includes('未确认声明 decl-1')), '用户确认 decl-2 后只剩 decl-1')
      t.eq(e3.some((x) => x.includes('decl-2')), false, '已确认的 decl-2 不再被守卫拦住')

      /* 没有声明台账：不新增错误 */
      fs.unlinkSync(ledgerFile)
      const r4 = finalizeCurator({ cwd, handoff, summary: '整理测试' })
      t.eq((r4.errors ?? []).some((x) => x.includes('未确认声明')), false, '无声明台账时不产生声明守卫错误')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
