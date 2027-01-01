// r135：MOD-03 专项候选（character-consistency / trpg-runnability 启发式 · 不判定事实）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildManifestSnapshot, prepareOptimizerWorkbook, readOptimizerWorkbook, writeHandoff } from '../../src/application/experts/index.mjs'
import { docText } from '../support/workspace.mjs'

export const suite = {
  name: 'r135/MOD-03 人物一致性与 TRPG 可运行性候选（启发式 · 不判定事实）',
  layer: 'panel',
  kind: 'new',
  batch: 'R135',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-opt-character-trpg-'))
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
      fs.writeFileSync(path.join(cwd, docsDir, '种族与生命｜人物条目.txt'), docText({ title: '人物条目', detail: '角色性格谨慎，阵营守序，动机是寻找家人。', sources: [sourcePath] }), 'utf8')
      fs.writeFileSync(path.join(cwd, docsDir, '种族与生命｜规则条目.txt'), docText({ title: '规则条目', detail: '每回合可进行一次检定，属性为敏捷，DC 15，HP 10。', sources: [sourcePath] }), 'utf8')
      fs.writeFileSync(path.join(cwd, docsDir, '种族与生命｜普通条目.txt'), docText({ title: '普通条目', detail: '天使生活在天界。', sources: [sourcePath] }), 'utf8')
      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      const handoff = writeHandoff({ cwd, taskPath, runId: 'run-opt-char-trpg', sessionId: 'session-opt-char-trpg', group: { gid: '00', name: '未分组' }, mode: 'full', tier: 'optimize', tierLabel: '优化任务', experts: { curator: false, optimizer: true }, expertsLabel: '设定优化专家', manifestPath, manifestSha256: snapshot.manifestSha256, manifestDigest: snapshot.manifestDigest, docsDir, draftDir, sources: snapshot.sources, contract: { twoPhase: true, strictValidate: true, citeEnabled: true } }).data
      const prepared = prepareOptimizerWorkbook({ cwd, handoff })
      t.eq(prepared.ok, true, '优化 prepare 成功')
      const wb = readOptimizerWorkbook(cwd, handoff).data
      const candidates = wb.candidates ?? []
      const chars = candidates.filter((c) => c.kind === 'character-consistency')
      const trpgs = candidates.filter((c) => c.kind === 'trpg-runnability')
      t.eq(chars.length, 1, '只对含人物线索的条目生成 character-consistency 候选')
      t.includes(chars[0]?.title ?? '', '人物条目', '人物候选标题指向人物条目')
      t.ok(['人物','角色','性格'].some((w) => (chars[0]?.detail ?? '').includes(w)), '人物候选 detail 列出命中线索')
      t.includes(chars[0]?.detail ?? '', '不代表已判定冲突', '人物候选说明不判定冲突')
      t.ok((chars[0]?.files ?? []).some((f) => f.includes('人物条目')), '人物候选 files 指向人物条目')
      t.eq(chars.some((c) => (c.files ?? []).some((f) => f.includes('普通条目'))), false, '普通条目不误报 character-consistency')
      t.eq(trpgs.length, 1, '只对含规则/跑团线索的条目生成 trpg-runnability 候选')
      t.includes(trpgs[0]?.title ?? '', '规则条目', 'TRPG 候选标题指向规则条目')
      t.ok(['检定','属性','回合','规则','DC'].some((w) => (trpgs[0]?.detail ?? '').includes(w)), 'TRPG 候选 detail 列出规则线索')
      t.includes(trpgs[0]?.detail ?? '', '不代表已判定冲突', 'TRPG 候选说明不判定冲突')
      t.ok((trpgs[0]?.files ?? []).some((f) => f.includes('规则条目')), 'TRPG 候选 files 指向规则条目')
      t.eq(trpgs.some((c) => (c.files ?? []).some((f) => f.includes('普通条目'))), false, '普通条目不误报 trpg-runnability')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
