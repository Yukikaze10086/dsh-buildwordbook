// r131：MOD-03 优化语义候选包（启发式待定/探索性措辞 → tentative-language 候选，不判定权威）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildManifestSnapshot, prepareOptimizerWorkbook, readOptimizerWorkbook, writeHandoff } from '../../src/application/experts/index.mjs'
import { docText } from '../support/workspace.mjs'

export const suite = {
  name: 'r131/MOD-03 语义候选包（tentative-language 启发式 · 不判定权威）',
  layer: 'panel',
  kind: 'new',
  batch: 'R131',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-opt-tentative-'))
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
      fs.writeFileSync(path.join(cwd, docsDir, '种族与生命｜待定条目.txt'), docText({ title: '待定条目', detail: '也许可以开发魔法科技？', sources: [sourcePath] }), 'utf8')
      fs.writeFileSync(path.join(cwd, docsDir, '种族与生命｜确定条目.txt'), docText({ title: '确定条目', detail: '天使有翅膀，这是已写定的事实。', sources: [sourcePath] }), 'utf8')
      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      const handoff = writeHandoff({ cwd, taskPath, runId: 'run-opt-tentative', sessionId: 'session-opt-tentative', group: { gid: '00', name: '未分组' }, mode: 'full', tier: 'optimize', tierLabel: '优化任务', experts: { curator: false, optimizer: true }, expertsLabel: '设定优化专家', manifestPath, manifestSha256: snapshot.manifestSha256, manifestDigest: snapshot.manifestDigest, docsDir, draftDir, sources: snapshot.sources, contract: { twoPhase: true, strictValidate: true, citeEnabled: true } }).data
      const prepared = prepareOptimizerWorkbook({ cwd, handoff })
      t.eq(prepared.ok, true, '优化 prepare 成功')
      const wb = readOptimizerWorkbook(cwd, handoff).data
      const tentative = (wb.candidates ?? []).filter((c) => c.kind === 'tentative-language')
      t.eq(tentative.length, 1, '只对含待定措辞的条目生成 tentative-language 候选')
      t.includes(tentative[0]?.title ?? '', '待定条目', '候选标题指向待定条目')
      t.includes(tentative[0]?.detail ?? '', '也许', '候选 detail 列出命中的措辞')
      t.ok((tentative[0]?.files ?? []).some((f) => f.includes('待定条目')), '候选 files 指向该条目文件')
      t.eq(tentative.some((c) => (c.files ?? []).some((f) => f.includes('确定条目'))), false, '确定条目不被误报 tentative-language')
      t.includes(wb.candidates.find((c) => c.kind === 'tentative-language')?.detail ?? '', '不据此自动判定', '候选说明只是启发式，不判定权威')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
