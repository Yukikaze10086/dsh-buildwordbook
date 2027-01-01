// r141：候选队列扩展 —— setting_graph 硬错误/复核警告进入优化候选（只提示，不自动改 canon）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildManifestSnapshot, prepareOptimizerWorkbook, readOptimizerWorkbook, writeHandoff } from '../../src/application/experts/index.mjs'
import { openStore, ensureSettingGraph, readSettingGraph, writeSettingGraph, closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { docText } from '../support/workspace.mjs'

export const suite = {
  name: 'r141/优化候选队列纳入图谱硬错误与复核警告（不改 canon）',
  layer: 'panel',
  kind: 'new',
  batch: 'R141',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-opt-graph-candidates-'))
    try {
      const cwd = tmp
      const groupDir = path.join(cwd, '大肥鱼工作室', '未分组')
      const docsDir = '大肥鱼工作室/未分组/设定'
      const draftDir = '大肥鱼工作室/未分组/工作区/草稿/拆解'
      const manifestPath = '大肥鱼工作室/.wb/logs/来源清单.json'
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      const taskPath = '大肥鱼工作室/未分组/工作区/任务书-00-未分组.md'
      fs.mkdirSync(path.dirname(path.join(cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, sourcePath), '第一行\n第二行\n', 'utf8')
      fs.mkdirSync(path.dirname(path.join(cwd, manifestPath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, manifestPath), JSON.stringify({ sources: [{ path: sourcePath, role: 'user-material', confirmed: true, group: '00', kind: 'file' }] }), 'utf8')
      fs.mkdirSync(path.join(cwd, docsDir), { recursive: true })
      fs.mkdirSync(path.join(cwd, draftDir), { recursive: true })
      fs.writeFileSync(path.join(cwd, docsDir, '世界观｜规则｜测试条目.txt'), docText({ title: '测试条目', detail: '这是一条普通条目。', sources: [sourcePath] }), 'utf8')
      const dbFile = path.join(groupDir, '设定.db')
      const db = openStore({ file: dbFile })
      ensureSettingGraph(db, { actor: 'test', reason: 'r141 graph candidates' })
      const base = readSettingGraph(db).payload
      writeSettingGraph(db, {
        ...base,
        nodes: [
          { id: 'f1', kind: 'framework', name: '框架一', status: 'observed' },
          { id: 'f2', kind: 'framework', name: '框架二', status: 'observed' },
        ],
        edges: [{ id: 'e1', kind: 'framework-relation', from: 'f1', to: 'f2', status: 'observed' }],
        tags: [{ id: 't1', kind: 'structural-tension', target: 'missing-node', status: 'observed' }],
        claims: [],
      }, { actor: 'test', reason: 'r141 seed graph anomalies' })
      const rev = readSettingGraph(db).rev
      closeAllStores()
      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      const handoff = writeHandoff({ cwd, taskPath, runId: 'run-opt-graph-candidates', sessionId: 'session-opt-graph-candidates', group: { gid: '00', name: '未分组' }, mode: 'full', tier: 'optimize', tierLabel: '优化任务', experts: { curator: false, optimizer: true }, expertsLabel: '设定优化专家', manifestPath, manifestSha256: snapshot.manifestSha256, manifestDigest: snapshot.manifestDigest, docsDir, draftDir, sources: snapshot.sources, contract: { twoPhase: true, strictValidate: true, citeEnabled: true } }).data
      const prepared = prepareOptimizerWorkbook({ cwd, handoff })
      t.eq(prepared.ok, true, '优化 prepare 成功')
      const wb = readOptimizerWorkbook(cwd, handoff).data
      const errors = (wb.candidates ?? []).filter((c) => c.kind === 'graph-error')
      const warnings = (wb.candidates ?? []).filter((c) => c.kind === 'graph-warning')
      t.eq(errors.length, 1, '图谱硬错误生成 1 个候选')
      t.includes(errors[0]?.title ?? '', '图谱硬错误', '错误候选标题标明图谱硬错误')
      t.includes(errors[0]?.detail ?? '', 'missing-node', '错误候选指出缺失端点')
      t.includes(errors[0]?.detail ?? '', `setting_graph rev ${rev}`, '候选携带图谱 rev')
      t.ok(warnings.length >= 2, '缺 evidenceRefs 的结构边/标签生成复核警告候选')
      t.ok(warnings.some((c) => (c.detail ?? '').includes('evidenceRefs')), '警告候选指出缺 evidenceRefs')
      t.eq(warnings.every((c) => (c.title ?? '').startsWith('图谱复核提示')), true, '警告候选标题标明复核提示')
      t.eq(warnings.every((c) => (c.detail ?? '').includes('不据此自动改 canon')), true, '警告候选说明不自动改 canon')
      t.eq((wb.candidates ?? []).some((c) => c.kind === 'canon-error'), false, '普通条目不被误报 canon-error')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* Windows 上库文件句柄可能延迟释放 */ }
    }
  },
}
