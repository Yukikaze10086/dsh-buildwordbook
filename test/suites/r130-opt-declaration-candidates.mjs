// r130：MOD-03/EX-01 优化候选队列纳入未确认声明（declaration-unconfirmed）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildManifestSnapshot, prepareOptimizerWorkbook, readOptimizerWorkbook, writeHandoff } from '../../src/application/experts/index.mjs'

export const suite = {
  name: 'r130/MOD-03 优化候选队列纳入未确认声明（pending proposal/question · 排除 confirmed/rejected）',
  layer: 'panel',
  kind: 'new',
  batch: 'R130',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-opt-decl-candidates-'))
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
      const handoff = writeHandoff({ cwd, taskPath, runId: 'run-opt-decl', sessionId: 'session-opt-decl', group: { gid: '00', name: '未分组' }, mode: 'full', tier: 'optimize', tierLabel: '优化任务', experts: { curator: false, optimizer: true }, expertsLabel: '设定优化专家', manifestPath, manifestSha256: snapshot.manifestSha256, manifestDigest: snapshot.manifestDigest, docsDir, draftDir, sources: snapshot.sources, contract: { twoPhase: true, strictValidate: true, citeEnabled: true } }).data
      const ledgerFile = path.join(cwd, groupArea, '声明意图.json')
      fs.writeFileSync(ledgerFile, JSON.stringify({ version: 1, items: [
        { id: 'decl-1', path: sourcePath, from: 1, to: 2, intent: 'proposal', authority: 'provisional', note: '一个待定提议' },
        { id: 'decl-2', path: sourcePath, intent: 'assertion', authority: 'confirmed', confirmation: { by: 'user', decision: 'confirmed' } },
        { id: 'decl-3', path: sourcePath, intent: 'proposal', authority: 'provisional', status: 'rejected', confirmation: { by: 'user', decision: 'rejected' } },
        { id: 'decl-4', path: sourcePath, intent: 'question', authority: 'provisional', note: '一个待确认问题' },
      ] }, null, 2), 'utf8')
      const prepared = prepareOptimizerWorkbook({ cwd, handoff })
      t.eq(prepared.ok, true, '优化 prepare 成功')
      const wb = readOptimizerWorkbook(cwd, handoff).data
      const declCandidates = (wb.candidates ?? []).filter((c) => c.kind === 'declaration-unconfirmed')
      t.eq(declCandidates.length, 2, '只把未确认 proposal/question 声明纳入候选（2 条）')
      const ids = declCandidates.map((c) => c.sourceId)
      t.ok(ids.includes('decl-1') && ids.includes('decl-4'), '包含 decl-1 与 decl-4')
      t.eq(ids.includes('decl-2') || ids.includes('decl-3'), false, '已确认/已驳回声明不进入候选')
      const c1 = declCandidates.find((c) => c.sourceId === 'decl-1')
      t.includes(c1?.title ?? '', 'proposal', '候选标题写明 intent')
      t.includes(c1?.detail ?? '', '待定提议', '候选 detail 带声明 note')
      t.ok((c1?.files ?? []).includes(sourcePath), '候选 files 指向来源路径')
      t.eq(wb.candidates.every((c) => typeof c.id === 'string'), true, '所有候选有 id')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
