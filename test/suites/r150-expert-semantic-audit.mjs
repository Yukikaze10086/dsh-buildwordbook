// r150：两位专家的语义审计（MOD-03 第四层）——强制类别覆盖、证据核验、发现闭环与报告落盘。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildManifestSnapshot, writeHandoff, readCuratorFinalization, readOptimizerWorkbook } from '../../src/application/experts/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const suite = {
  name: 'r150/专家语义审计（整理与优化两类强制覆盖 · 证据与落点闭环）',
  layer: 'panel', kind: 'new', batch: 'R150',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-semantic-audit-'))
    try {
      const cwd = tmp
      const groupArea = '大肥鱼工作室/未分组/工作区'
      const docsDir = '大肥鱼工作室/未分组/设定'
      const draftDir = `${groupArea}/草稿/拆解`
      const manifestPath = '大肥鱼工作室/.wb/logs/来源清单.json'
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      const taskPath = `${groupArea}/任务书-00-未分组.md`
      const runId = 'run-semantic-audit'
      fs.mkdirSync(path.dirname(path.join(cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, sourcePath), '天使有翼\n天使守护人类\n', 'utf8')
      fs.mkdirSync(path.dirname(path.join(cwd, manifestPath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, manifestPath), JSON.stringify({ sources: [{ path: sourcePath, role: 'user-material', confirmed: true, group: '00', kind: 'file' }] }, null, 2), 'utf8')
      fs.mkdirSync(path.join(cwd, docsDir), { recursive: true })
      fs.mkdirSync(path.join(cwd, draftDir), { recursive: true })
      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      const handoff = writeHandoff({ cwd, taskPath, runId, sessionId: 'session-semantic-audit', group: { gid: '00', name: '未分组' }, mode: 'full', tier: 'full-power', tierLabel: '全力模式', experts: { curator: true, optimizer: true }, expertsLabel: '设定整理专家 + 设定优化专家', manifestPath, manifestSha256: snapshot.manifestSha256, manifestDigest: snapshot.manifestDigest, docsDir, draftDir, sources: snapshot.sources, contract: { twoPhase: true, strictValidate: true, citeEnabled: true } })
      const handoffPath = handoff.relPath; const h = handoff.data
      const docFile = '世界观｜规则｜天使.txt'
      fs.writeFileSync(path.join(cwd, docsDir, docFile), `# 天使\n\n简介：有翼并守护人类的存在。\n\n详情：天使有翼，守护人类。\n\n用户原文：\n${sourcePath}#1-2\n\n> 天使有翼\n`, 'utf8')
      fs.writeFileSync(path.join(cwd, draftDir, '拆解-稿.md'), `### 天使\n来源：${sourcePath}#1-2\n天使有翼；守护人类。\n`, 'utf8')
      const cmd = await load('presets/curator.mjs')
      const curatorTools = new Map()
      cmd.apply({ systemPrompt: { section: () => {} }, tools: { register: (tool) => curatorTools.set(tool.name, tool) } })
      const curExec = { agent: { session: { header: { cwd } } } }
      const cur = (name, args) => curatorTools.get(name).execute(args, curExec)
      t.eq(curatorTools.has('wb_curate_audit'), true, '整理 preset 注册 wb_curate_audit')
      const badCur = await cur('wb_curate_audit', { handoffPath, audits: [{ category: 'terminology-disambiguation', status: 'clear', note: 'x', findings: [{ title: 't', detail: 'd', evidenceRefs: [{ path: sourcePath, from: 1, to: 1, excerpt: '天使有翼' }] }] }] })
      t.eq(badCur.ok, false, 'clear 携带 findings 被拒')
      await cur('wb_curate_coverage', { handoffPath, source: sourcePath, from: 1, to: 2, status: 'extracted' })
      const curAudit = await cur('wb_curate_audit', {
        handoffPath,
        audits: [
          { category: 'terminology-disambiguation', status: 'findings', note: '天使/天界称谓在来源中未给出正式实体定义，交优化专家复核', findings: [{ title: '称谓边界待确认', detail: '来源只出现「天使」，未说明是否为正式种族名；不擅自补完。', severity: 'low', certainty: 'inferred', evidenceRefs: [{ path: sourcePath, from: 1, to: 1, excerpt: '天使有翼' }] }] },
          { category: 'intent-authority', status: 'clear', note: '来源为作者陈述，未发现待定/废弃声明' },
          { category: 'fidelity-risk', status: 'clear', note: '未发现条件/限定被删改' },
          { category: 'protected-blank', status: 'clear', note: '没有有意留白声明' },
        ],
      })
      t.eq(curAudit.ok, true, '整理语义审计全部类别写入成功')
      t.eq(curAudit.count, 4, '整理语义审计写入 4 类')
      const finCur = await cur('wb_curate_finalize', { handoffPath, summary: '整理完成，语义审计 1 条发现', entriesCreated: 1, entriesUpdated: 0, discardedDrafts: [] })
      t.eq(finCur.ok, true, '整理语义审计完成后 finalize 通过')
      const report = readCuratorFinalization(cwd, h.curatorReportPath)
      t.eq(report?.semanticAudit?.categories?.['terminology-disambiguation']?.status, 'findings', '整理报告保存语义审计类别结论')
      t.eq(report?.semanticAudit?.findingCount, 1, '整理报告保存 1 条语义发现')
      t.eq(report?.completion?.semanticAudit, 'completed', '整理 completion 标记语义审计完成')
      t.eq(report?.completion?.contentAudit, 'expert-reviewed', '整理 completion 标记专家复核')
      t.ok((report?.unresolved ?? []).some((line) => String(line).includes('语义审计 terminology-disambiguation')), '整理报告 unresolved 列出语义审计发现')
      const omod = await load('presets/optimizer.mjs')
      const optimizerTools = new Map()
      omod.apply({ systemPrompt: { section: () => {} }, tools: { register: (tool) => optimizerTools.set(tool.name, tool) } })
      const optExec = { agent: { session: { header: { cwd } } } }
      const opt = (name, args) => optimizerTools.get(name).execute(args, optExec)
      t.eq(optimizerTools.has('wb_opt_audit'), true, '优化 preset 注册 wb_opt_audit')
      const prep = await opt('wb_opt_prepare', { handoffPath })
      t.eq(prep.ok, true, '优化 prepare 成功')
      const wb1 = readOptimizerWorkbook(cwd, h).data
      const curAuditCandidate = wb1.candidates.find((e) => e.kind === 'curator-semantic-audit')
      t.ok(Boolean(curAuditCandidate), '整理语义审计发现进入优化候选队列')
      const badOpt = await opt('wb_opt_audit', { handoffPath, audits: [{ category: 'fact-conflict', status: 'findings', note: 'x', findings: [{ title: '无落点', detail: '不应写入', evidenceRefs: [{ path: sourcePath, from: 1, to: 1, excerpt: '天使有翼' }] }] }] })
      t.eq(badOpt.ok, false, '优化语义发现无 ledgerId/candidateId 被拒')
      t.ok(String(badOpt.error ?? '').includes('ledgerId 或 candidateId'), '拒绝原因说明缺少关闭落点')
      const optCategories = ['fact-conflict', 'condition-difference', 'narrative-tension', 'necessary-gap', 'balance', 'numeric-rule-conflict', 'character-consistency', 'foreshadowing', 'timeline', 'trpg-runnability', 'game-system-dependency', 'protected-blank']
      const optAudit = await opt('wb_opt_audit', {
        handoffPath,
        audits: optCategories.map((category) => category === 'condition-difference'
          ? { category, status: 'findings', note: '称谓边界候选由优化专家复核关闭', findings: [{ title: '称谓边界待确认', detail: '只作为候选关闭，不修改 canon。', severity: 'low', certainty: 'inferred', evidenceRefs: [{ path: sourcePath, from: 1, to: 1, excerpt: '天使有翼' }], candidateId: curAuditCandidate.id }] }
          : { category, status: 'clear', note: `覆盖 ${category}：本轮无额外发现` }),
      })
      t.eq(optAudit.ok, true, '优化语义审计 12 类全部写入成功')
      t.eq(optAudit.count, 12, '优化语义审计写入 12 类')
      // 先缺 summary/手册时 finalize 必阻塞；补全候选处置/覆盖/手册后，审计闭环才通过。
      if (curAuditCandidate) await opt('wb_opt_disposition', { handoffPath, candidateId: curAuditCandidate.id, status: 'dismissed', reason: '称谓边界仅属候选，保留现状' })
      await opt('wb_opt_coverage', { handoffPath, file: docFile, status: 'clean' })
      await opt('wb_opt_summary', { handoffPath, summary: '优化语义审计完成', workFilter: '保留天使规则', emotionalTemperature: '克制', guides: ['不擅自补完'] })
      const finOpt = await opt('wb_opt_finalize', { handoffPath })
      t.eq(finOpt.ok, true, '优化语义审计闭环后 finalize 通过')
      t.eq(finOpt.semanticAudit?.findingCount, 1, '优化回执汇总 1 条语义发现')
      t.eq(finOpt.completion?.semanticAudit, 'completed', '优化 completion 标记语义审计完成')
      t.eq(finOpt.completion?.contentAudit, 'expert-reviewed', '优化 completion 标记专家复核')
      t.eq(readOptimizerWorkbook(cwd, h).data.semanticAudit?.categories?.['condition-difference']?.findings?.[0]?.candidateId, curAuditCandidate?.id, '优化语义发现保留 candidateId 落点')
    } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) }
  },
}
