// r55：专家 P0.5 契约（sourceIssues 候选闭环 · 设定使用手册 finalize 门）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  buildManifestSnapshot,
  curatorReportDigest,
  readOptimizerWorkbook,
  writeCuratorReport,
  writeHandoff,
} from '../../src/application/experts/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const suite = {
  name: 'r55/专家 P0.5 契约（sourceIssues 候选 · 使用手册 finalize 门）',
  layer: 'panel',
  kind: 'new',
  batch: 'R55',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-expert-p05-'))
    try {
      const cwd = tmp
      const groupArea = '大肥鱼工作室/未分组/工作区'
      const docsDir = '大肥鱼工作室/未分组/设定'
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      const manifestPath = '大肥鱼工作室/.wb/logs/来源清单.json'
      const taskPath = `${groupArea}/任务书-00-未分组.md`
      const runId = 'run-p05-contracts'
      fs.mkdirSync(path.dirname(path.join(cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, sourcePath), '天使有翼\n天使守护人类\n', 'utf8')
      fs.mkdirSync(path.dirname(path.join(cwd, manifestPath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, manifestPath), JSON.stringify({
        sources: [{ path: sourcePath, role: 'user-material', confirmed: true, group: '00', kind: 'file' }],
      }, null, 2), 'utf8')
      fs.mkdirSync(path.join(cwd, docsDir), { recursive: true })
      fs.writeFileSync(path.join(cwd, docsDir, '世界观｜规则｜天使.txt'), `# 天使\n\n简介：有翼并守护人类。\n\n详情：天使有翼，守护人类。\n\n用户原文：\n${sourcePath}#1-2\n\n> 天使有翼\n`, 'utf8')
      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      const handoff = writeHandoff({
        cwd,
        taskPath,
        runId,
        group: { gid: '00', name: '未分组' },
        docsDir,
        manifestPath,
        manifestSha256: snapshot.manifestSha256,
        manifestDigest: snapshot.manifestDigest,
        sources: snapshot.sources,
        contract: { twoPhase: false, strictValidate: true, citeEnabled: true },
      })
      const h = handoff.data
      const finalizedAt = new Date().toISOString()
      const sourceIssues = [
        { id: 's001', source: sourcePath, from: 1, to: 2, kind: 'ambiguous', note: '翼与守护关系待优化阶段判断' },
      ]
      const reportBase = {
        runId,
        finalizedAt,
        summary: '整理完成',
        entriesCreated: null,
        entriesUpdated: null,
        flags: [],
        sourceIssues,
        coverageSummary: { sources: 1, records: 1 },
        draftAudit: null,
      }
      writeCuratorReport({
        cwd,
        reportPath: h.curatorReportPath,
        runId,
        taskPath,
        summary: '整理完成',
        extras: {
          finalized: true,
          finalizedAt,
          finalizeDigest: curatorReportDigest(reportBase),
          flags: [],
          sourceIssues,
          coverageSummary: reportBase.coverageSummary,
          draftAudit: reportBase.draftAudit,
        },
      })

      const registered = new Map()
      const mod = await load('presets/optimizer.mjs')
      mod.apply({
        systemPrompt: { section: () => {} },
        tools: { register: (tool) => registered.set(tool.name, tool) },
      })
      const fakeExec = { agent: { session: { header: { cwd } } } }
      const call = (name, args) => registered.get(name).execute(args, fakeExec)

      const prep = await call('wb_opt_prepare', { handoffPath: handoff.relPath })
      t.eq(prep.ok, true, 'prepare 成功')
      t.eq(prep.sourceIssues, 1, 'prepare 计入 1 条 sourceIssues')
      t.eq(prep.scope, 1, 'scope 含 1 条顶层条目')
      const work = readOptimizerWorkbook(cwd, h).data
      const issue = work.candidates.find((candidate) => candidate.kind === 'source-issue' && candidate.sourceId === 's001')
      t.ok(Boolean(issue), 'sourceIssues 进入候选队列')

      const dis = await call('wb_opt_disposition', { handoffPath: handoff.relPath, candidateId: issue.id, status: 'needs-user', reason: '源级异常交用户确认' })
      t.eq(dis.ok, true, 'sourceIssue 候选可处置')
      const cov = await call('wb_opt_coverage', { handoffPath: handoff.relPath, file: '世界观｜规则｜天使.txt', status: 'clean' })
      t.eq(cov.ok, true, '审计范围条目覆盖 clean')

      const sumNoManual = await call('wb_opt_summary', { handoffPath: handoff.relPath, summary: '仅有总结' })
      t.eq(sumNoManual.ok, true, '可先写 summary')
      const audit = await call('wb_opt_audit', {
        handoffPath: handoff.relPath,
        audits: ['fact-conflict', 'condition-difference', 'narrative-tension', 'necessary-gap', 'balance', 'numeric-rule-conflict', 'character-consistency', 'foreshadowing', 'timeline', 'trpg-runnability', 'game-system-dependency', 'protected-blank'].map((category) => ({
          category, status: 'clear', note: `覆盖 ${category}：本轮只需处理 sourceIssues 闭环`,
        })),
      })
      t.eq(audit.ok, true, 'P0.5 契约下可登记全部优化语义审计')
      const blocked = await call('wb_opt_finalize', { handoffPath: handoff.relPath })
      t.eq(blocked.ok, false, '缺使用手册三字段时 finalize 阻塞')
      t.ok(blocked.errors?.some((e) => e.includes('workFilter')), '错误指出缺 workFilter')
      t.ok(blocked.errors?.some((e) => e.includes('emotionalTemperature')), '错误指出缺 emotionalTemperature')
      t.ok(blocked.errors?.some((e) => e.includes('guides')), '错误指出缺 guides')

      const sumFull = await call('wb_opt_summary', {
        handoffPath: handoff.relPath,
        summary: '本轮完成结构审计',
        workFilter: '保留设定底色，用承担而非抹平处理',
        emotionalTemperature: '带重量的温暖，不做廉价治愈',
        guides: ['不解释受保护留白', '下游不得自行从底色推导温度'],
      })
      t.eq(sumFull.ok, true, '完整手册字段写入成功')
      const fin = await call('wb_opt_finalize', { handoffPath: handoff.relPath })
      t.eq(fin.ok, true, 'sourceIssues 闭环 + 手册完整 + 范围覆盖后 finalize 成功')
      t.eq(fin.finalized, true, 'finalized=true')
      t.eq(fin.sourceIssues, 1, '回执统计 sourceIssues')
      t.eq(fin.manualStatus, 'proposed', '手册状态保持 proposed（专家不能 confirmed）')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
