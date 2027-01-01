// r133：MOD-03 专项候选（numeric-claims：数值声明抽取供优化复核，不自动判定冲突）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildManifestSnapshot, prepareOptimizerWorkbook, readOptimizerWorkbook, writeHandoff } from '../../src/application/experts/index.mjs'
import { docText } from '../support/workspace.mjs'

export const suite = {
  name: 'r133/MOD-03 数值/规则候选（numeric-claims · 抽取数值声明 · 不自动判冲突）',
  layer: 'panel',
  kind: 'new',
  batch: 'R133',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-opt-numeric-'))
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
      fs.writeFileSync(path.join(cwd, docsDir, '种族与生命｜数值条目.txt'), docText({ title: '数值条目', detail: '该族寿命为 200 年，成年年龄是 30 岁。', sources: [sourcePath] }), 'utf8')
      fs.writeFileSync(path.join(cwd, docsDir, '种族与生命｜无数值条目.txt'), docText({ title: '无数值条目', detail: '天使生活在天界，守护人类。', sources: [sourcePath] }), 'utf8')
      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      const handoff = writeHandoff({ cwd, taskPath, runId: 'run-opt-numeric', sessionId: 'session-opt-numeric', group: { gid: '00', name: '未分组' }, mode: 'full', tier: 'optimize', tierLabel: '优化任务', experts: { curator: false, optimizer: true }, expertsLabel: '设定优化专家', manifestPath, manifestSha256: snapshot.manifestSha256, manifestDigest: snapshot.manifestDigest, docsDir, draftDir, sources: snapshot.sources, contract: { twoPhase: true, strictValidate: true, citeEnabled: true } }).data
      const prepared = prepareOptimizerWorkbook({ cwd, handoff })
      t.eq(prepared.ok, true, '优化 prepare 成功')
      const wb = readOptimizerWorkbook(cwd, handoff).data
      const numeric = (wb.candidates ?? []).filter((c) => c.kind === 'numeric-claims')
      t.eq(numeric.length, 1, '只对含数值声明的条目生成 numeric-claims 候选')
      t.includes(numeric[0]?.title ?? '', '数值条目', '候选标题指向数值条目')
      t.ok((numeric[0]?.detail ?? '').includes('200') && (numeric[0]?.detail ?? '').includes('30'), '候选 detail 抽取 200 与 30 数值')
      t.includes(numeric[0]?.detail ?? '', '不代表已判定冲突', '候选说明不自动判定冲突')
      t.ok((numeric[0]?.files ?? []).some((f) => f.includes('数值条目')), '候选 files 指向数值条目文件')
      t.eq(numeric.some((c) => (c.files ?? []).some((f) => f.includes('无数值条目'))), false, '无数值条目不误报 numeric-claims')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
