// r52：优化专家 P0 严格档（候选队列 / 结构化处置 / 审计覆盖 / 证据核验 / 整理 flag 闭环 / finalize 门）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  buildManifestSnapshot,
  readCuratorFinalization,
  readOptimizerWorkbook,
  recordCuratorFlag,
  writeHandoff,
} from '../../src/application/experts/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const suite = {
  name: 'r52/优化专家严格档（候选队列 · 处置 · 审计覆盖 · 证据核验 · 跨专家闭环 · finalize）',
  layer: 'panel',
  kind: 'new',
  batch: 'R52',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-optimizer-strict-'))
    try {
      const cwd = tmp
      const groupArea = '大肥鱼工作室/未分组/工作区'
      const docsDir = '大肥鱼工作室/未分组/设定'
      const draftDir = `${groupArea}/草稿/拆解`
      const manifestPath = '大肥鱼工作室/.wb/logs/来源清单.json'
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      const taskPath = `${groupArea}/任务书-00-未分组.md`
      const runId = 'run-optimizer-strict'

      fs.mkdirSync(path.dirname(path.join(cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, sourcePath), '天使有翼\n天使守护人类\n杂物\n杂物堆\n另一个设定\n另一个设定二\n', 'utf8')
      fs.mkdirSync(path.dirname(path.join(cwd, manifestPath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, manifestPath), JSON.stringify({
        sources: [{ path: sourcePath, role: 'user-material', confirmed: true, group: '00', kind: 'file' }],
      }, null, 2), 'utf8')
      fs.mkdirSync(path.join(cwd, docsDir), { recursive: true })
      fs.mkdirSync(path.join(cwd, draftDir), { recursive: true })
      fs.writeFileSync(path.join(cwd, docsDir, '世界观｜规则｜天使.txt'), `# 天使\n\n简介：有翼并守护人类的存在。\n\n详情：天使有翼，守护人类。\n\n用户原文：\n${sourcePath}#1-2\n\n> 天使有翼\n`, 'utf8')
      fs.writeFileSync(path.join(cwd, docsDir, '其他｜未归类｜杂物.txt'), `# 杂物\n\n简介：暂且归入其他类的杂物。\n\n详情：来源描述了杂物与杂物堆。\n\n用户原文：\n${sourcePath}#3-4\n`, 'utf8')

      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      const handoff = writeHandoff({
        cwd,
        taskPath,
        runId,
        sessionId: 'session-optimizer-strict',
        group: { gid: '00', name: '未分组' },
        mode: 'full',
        tier: 'optimize',
        tierLabel: '优化任务',
        experts: { curator: false, optimizer: true },
        expertsLabel: '设定优化专家',
        manifestPath,
        manifestSha256: snapshot.manifestSha256,
        manifestDigest: snapshot.manifestDigest,
        docsDir,
        draftDir,
        sources: snapshot.sources,
        contract: { twoPhase: false, strictValidate: true, citeEnabled: true },
      })
      const h = handoff.data
      const handoffPath = handoff.relPath
      const flag = recordCuratorFlag({
        cwd,
        handoff: h,
        kind: 'ambiguity',
        title: '天使与换羽关系待确认',
        question: '换羽是否应解释为天使的固定机制？',
        evidence: [{ path: sourcePath, from: 1, to: 2, excerpt: '天使有翼' }],
      })
      t.eq(flag.id, 'f001', '准备一个整理专家未决 flag 供闭环')

      const mod = await load('presets/optimizer.mjs')
      const registered = new Map()
      mod.apply({
        systemPrompt: { section: () => {} },
        tools: { register: (tool) => registered.set(tool.name, tool) },
      })
      const fakeExec = { agent: { session: { header: { cwd } } } }
      const call = (name, args) => registered.get(name).execute(args, fakeExec)

      // 1) prepare：确定性候选 + 全顶层条目审计范围 + 整理 flag 候选。
      const prep = await call('wb_opt_prepare', { handoffPath })
      t.eq(prep.ok, true, 'wb_opt_prepare 成功')
      t.eq(prep.scope, 2, '审计范围计入 2 个顶层条目')
      t.eq(prep.candidates, 2, '候选队列包含未分类条目 + 整理 flag')
      const work = readOptimizerWorkbook(cwd, h).data
      const unclassified = work.candidates.find((c) => c.kind === 'unclassified')
      const flagCandidate = work.candidates.find((c) => c.kind === 'curator-flag' && c.sourceId === 'f001')
      t.ok(Boolean(unclassified) && Boolean(flagCandidate), '候选包含 unclassified 与 curator-flag')
      t.eq(work.scope.length, 2, '优化工作簿保存 scope 2 项')

      // 2) 证据不成立的 conflict 被拒，不写台账。
      const badEvidence = await call('wb_opt_conflict', {
        handoffPath,
        title: '伪造证据测试',
        summary: 'excerpt 与原文不一致',
        optionA: 'A',
        optionB: 'B',
        kind: 'conflict',
        evidenceRefs: [
          { path: sourcePath, from: 1, to: 2, excerpt: '不存在的引文' },
          { path: sourcePath, from: 3, to: 4, excerpt: '杂物' },
        ],
      })
      t.eq(badEvidence.ok, false, '不可核验 excerpt 的冲突被拒')
      t.eq(badEvidence.code, 'EVIDENCE_INVALID', '返回 EVIDENCE_INVALID')
      t.eq(fs.existsSync(path.join(cwd, h.ledgerPath)), false, '证据失败不写台账')
      const singleEvidence = await call('wb_opt_conflict', {
        handoffPath,
        title: '单侧证据冲突测试',
        summary: 'conflict 至少需要两侧证据',
        optionA: 'A',
        optionB: 'B',
        kind: 'conflict',
        evidenceRefs: [{ path: sourcePath, from: 1, to: 2, excerpt: '天使有翼' }],
      })
      t.eq(singleEvidence.ok, false, 'conflict 只有一侧证据被拒')
      t.ok(singleEvidence.errors?.some((e) => e.includes('至少')), '错误说明证据数量不足')

      // 3) 合法冲突台账条目（两条可核验证据）。
      const conflictRes = await call('wb_opt_conflict', {
        handoffPath,
        title: '天使与杂物的跨条目框架张力',
        kind: 'conflict',
        severity: 'medium',
        summary: '有翼守护叙事与杂物分类之间存在待确认的框架张力',
        optionA: '正向保留天使规则',
        optionB: '负向重写相关规则',
        evidenceRefs: [
          { path: sourcePath, from: 1, to: 2, excerpt: '天使有翼' },
          { path: sourcePath, from: 3, to: 4, excerpt: '杂物' },
        ],
      })
      t.eq(conflictRes.ok, true, '合法冲突写入台账')
      t.eq(conflictRes.id, 'c001', '台账条目编号 c001')
      t.eq(conflictRes.item?.evidenceRefs?.length, 2, '台账保存 2 条 evidenceRefs')

      // 4) 未处置/未覆盖时 finalize 被阻塞。
      const blocked1 = await call('wb_opt_finalize', { handoffPath })
      t.eq(blocked1.ok, false, '候选未处置时 finalize 被阻塞')
      t.ok(blocked1.errors?.some((e) => e.includes('候选未处置')), '错误指出候选未处置')
      t.ok(blocked1.errors?.some((e) => e.includes('审计范围未覆盖')), '错误指出审计范围未覆盖')

      // 5) 处置候选：unclassified dismissed（reason），curator-flag confirmed（ledgerId c001）。
      const dis1 = await call('wb_opt_disposition', {
        handoffPath,
        candidateId: unclassified.id,
        status: 'dismissed',
        reason: '杂物是等待归类的认知状态，不是本轮冲突',
      })
      t.eq(dis1.ok, true, 'unclassified 候选 dismissed 处置成功')
      const disBad = await call('wb_opt_disposition', {
        handoffPath,
        candidateId: flagCandidate.id,
        status: 'confirmed',
        ledgerId: 'c999',
      })
      t.eq(disBad.ok, false, 'confirmed 指向不存在的台账条目被拒')
      const dis2 = await call('wb_opt_disposition', {
        handoffPath,
        candidateId: flagCandidate.id,
        status: 'confirmed',
        ledgerId: 'c001',
      })
      t.eq(dis2.ok, true, '整理 flag 候选 confirmed 到台账 c001')

      // 6) 审计覆盖：天使 clean；杂物 flagged 到 c001；缺 ledgerId 被拒。
      const covBad = await call('wb_opt_coverage', { handoffPath, file: '其他｜未归类｜杂物.txt', status: 'flagged' })
      t.eq(covBad.ok, false, 'coverage flagged 缺 ledgerId 被拒')
      const cov1 = await call('wb_opt_coverage', { handoffPath, file: '世界观｜规则｜天使.txt', status: 'clean' })
      t.eq(cov1.ok, true, '天使条目覆盖 clean')
      const cov2 = await call('wb_opt_coverage', { handoffPath, file: '其他｜未归类｜杂物.txt', status: 'flagged', ledgerId: 'c001' })
      t.eq(cov2.ok, true, '杂物条目覆盖 flagged 到 c001')

      // 7) 写 summary 后 finalize 通过；整理 flag、候选、scope、证据全闭环。
      const sum = await call('wb_opt_summary', {
        handoffPath,
        summary: '本轮审计 2 个条目，登记 1 条冲突',
        workFilter: '保留正向设定，同时标注负向张力',
        emotionalTemperature: '克制、留白',
        guides: ['不解释孤立叙事层', '保留有意留白'],
      })
      t.eq(sum.ok, true, 'wb_opt_summary 写入 meta')
      const auditCategories = ['fact-conflict', 'condition-difference', 'narrative-tension', 'necessary-gap', 'balance', 'numeric-rule-conflict', 'character-consistency', 'foreshadowing', 'timeline', 'trpg-runnability', 'game-system-dependency', 'protected-blank']
      const auditRes = await call('wb_opt_audit', {
        handoffPath,
        audits: auditCategories.map((category) => category === 'fact-conflict'
          ? {
              category,
              status: 'findings',
              note: '跨条目框架张力由优化专家复核并登记到本轮台账',
              findings: [{
                title: '天使与杂物之间的框架张力',
                detail: '天使的守护规则与杂物归类存在待用户裁决的框架张力；保留为提案。',
                severity: 'medium',
                certainty: 'inferred',
                evidenceRefs: [
                  { path: sourcePath, from: 1, to: 2, excerpt: '天使有翼' },
                  { path: sourcePath, from: 3, to: 4, excerpt: '杂物' },
                ],
                ledgerId: 'c001',
              }],
            }
          : { category, status: 'clear', note: `覆盖 ${category}：本轮范围内未发现需升级的问题` }),
      })
      t.eq(auditRes.ok, true, 'wb_opt_audit 登记全部优化语义审计类别')
      t.eq(auditRes.count, 12, '优化语义审计写入 12 类')
      t.eq(readOptimizerWorkbook(cwd, h).data.semanticAudit?.categories?.['fact-conflict']?.findings?.[0]?.ledgerId, 'c001', '语义审计发现关联本轮台账条目')
      const fin = await call('wb_opt_finalize', { handoffPath })
      t.eq(fin.ok, true, '全部候选/覆盖/证据/flag 闭环后 finalize 通过')
      t.eq(fin.finalized, true, '回执 finalized=true')
      t.eq(fin.candidates, 2, '回执统计候选 2')
      t.eq(fin.scope, 2, '回执统计 scope 2')
      t.eq(fin.curatorFlags, 1, '回执统计整理 flag 1')
      t.ok(Boolean(fin.finalizeDigest), '回执带 finalizeDigest')
      t.ok(Boolean(readOptimizerWorkbook(cwd, h).data.finalized?.digest), '优化工作簿保存 finalized digest')
      t.eq(fin.completion?.run, 'completed', '优化 finalize 输出四态中的运行完成')
      t.eq(fin.completion?.contentAudit, 'expert-reviewed', '优化 finalize 标明内容经专家复核')
      t.eq(fin.completion?.semanticAudit, 'completed', '优化 finalize 标明语义审计完成')
      t.eq(fin.semanticAudit?.findingCount, 1, '优化回执汇总 1 条语义审计发现')
      t.eq(fin.completion?.applied, false, '优化 finalize 标明未落实')
      t.ok(fin.coverageCounts && fin.dispositionCounts, '优化 finalize 输出处置/覆盖统计')
      const addedDoc = path.join(cwd, docsDir, '新增｜规则｜迟到条目.txt')
      fs.writeFileSync(addedDoc, '# 迟到条目\n\n简介：优化期间新增。\n\n详情：不应被旧 scope 冒充已审计。\n', 'utf8')
      const finCanon = await call('wb_opt_finalize', { handoffPath })
      t.eq(finCanon.ok, false, '优化过程中 canon 文档树变化后 finalize 被拒')
      t.ok((finCanon.errors ?? []).some((message) => String(message).includes('canon 文档在优化期间已变更')), '错误明确指出 canon 指纹变化')
      fs.rmSync(addedDoc, { force: true })

      // 8) 证据可核验模块拒绝不存在条目/越界；finalize 已通过后仍能复核 snapshot false。
      const { validateEvidenceRefs, verifyHandoffSnapshot } = await import(
        pathToFileURL(path.join(ROOT, 'src/application/experts/index.mjs')).href
      )
      const badRange = validateEvidenceRefs({
        cwd,
        handoff: h,
        refs: [{ path: sourcePath, from: 1, to: 99, excerpt: '天使有翼' }],
        min: 1,
      })
      t.eq(badRange.ok, false, '证据区间越界被拒')
      fs.writeFileSync(path.join(cwd, sourcePath), '天使有翼\n天使守护人类\n杂物\n杂物堆\n另一个设定\n另一个设定二\n被改了\n', 'utf8')
      t.eq(verifyHandoffSnapshot(cwd, h).ok, false, '来源快照变更后可被检测')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
