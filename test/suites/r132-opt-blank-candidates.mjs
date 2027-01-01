// r132：MOD-03 专项候选包（protected-blank：有意留白/未收录不被误判为缺口）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildManifestSnapshot, prepareOptimizerWorkbook, readOptimizerWorkbook, writeHandoff } from '../../src/application/experts/index.mjs'
import { docText } from '../support/workspace.mjs'

export const suite = {
  name: 'r132/MOD-03 留白保护候选（protected-blank · 不自动补完 · 正常条目不误报）',
  layer: 'panel',
  kind: 'new',
  batch: 'R132',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-opt-blank-'))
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
      fs.writeFileSync(path.join(cwd, docsDir, '种族与生命｜留白条目.txt'), docText({ title: '留白条目', detail: '这个神秘机制作者有意留白，暂不解释。', sources: [sourcePath] }), 'utf8')
      fs.writeFileSync(path.join(cwd, docsDir, '种族与生命｜普通条目.txt'), docText({ title: '普通条目', detail: '天使生活在天界。', sources: [sourcePath] }), 'utf8')
      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      const handoff = writeHandoff({ cwd, taskPath, runId: 'run-opt-blank', sessionId: 'session-opt-blank', group: { gid: '00', name: '未分组' }, mode: 'full', tier: 'optimize', tierLabel: '优化任务', experts: { curator: false, optimizer: true }, expertsLabel: '设定优化专家', manifestPath, manifestSha256: snapshot.manifestSha256, manifestDigest: snapshot.manifestDigest, docsDir, draftDir, sources: snapshot.sources, contract: { twoPhase: true, strictValidate: true, citeEnabled: true } }).data
      const prepared = prepareOptimizerWorkbook({ cwd, handoff })
      t.eq(prepared.ok, true, '优化 prepare 成功')
      const wb = readOptimizerWorkbook(cwd, handoff).data
      const blanks = (wb.candidates ?? []).filter((c) => c.kind === 'protected-blank')
      t.eq(blanks.length, 1, '只对含留白标记的条目生成 protected-blank 候选')
      t.includes(blanks[0]?.title ?? '', '留白条目', '候选标题指向留白条目')
      t.includes(blanks[0]?.detail ?? '', '有意留白', '候选 detail 点出留白')
      t.includes(blanks[0]?.detail ?? '', '不得将其误判为必须补完', '候选说明保护留白、不是缺口')
      t.ok((blanks[0]?.files ?? []).some((f) => f.includes('留白条目')), '候选 files 指向该条目文件')
      t.eq(blanks.some((c) => (c.files ?? []).some((f) => f.includes('普通条目'))), false, '普通条目不误报 protected-blank')
      t.eq((wb.candidates ?? []).some((c) => c.kind === 'protected-blank' && (c.files ?? []).some((f) => f.includes('普通条目'))), false, '确定条目不被当作留白')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
