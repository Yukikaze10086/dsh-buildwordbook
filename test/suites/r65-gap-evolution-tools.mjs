// r65：阶段 2/3 结构化缺口与演变审计工具、台账字段与证据/格式校验。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { writeHandoff, buildManifestSnapshot, validateGapAudit, validateEvolutionAudit } from '../../src/application/experts/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

const gapArgs = {
  title: 'A→C 缺中间规则 B',
  summary: '删除测试显示 A 到 C 不能直接成立',
  conclusionStatus: 'optional-gap',
  dimensionLabels: ['logical_necessity', 'narrative_necessity'],
  confidence: 'medium',
  a: '天使有翼',
  c: '天使可以飞行',
  suspectedB: '翼的飞行机制',
  finding: '当前 canon 有翼但缺少可推导飞行的连接规则',
  suggestion: '可由独立补完角色评估一个规则化 B 方向；不得直接生成',
  checks: {
    deletionTest: { result: 'uncertain', rationale: '规则说明不足，不能声称必然断裂' },
    axiomaticTraceability: { result: 'uncertain', rationale: '现有公理未说明飞行机制' },
    narrativeNecessity: { result: 'optional', rationale: '读者可自行脑补，但也可作为可选深化' },
    substitutability: { result: 'multiple', alternatives: ['魔法', '翅膀结构'] },
  },
  antiMisjudgment: {
    intentionalBlankPossible: 'uncertain',
    readerInferencePossible: 'yes',
    ruleConflictPossible: 'no',
    curatorOmissionPossible: 'uncertain',
    notes: '保留留白优先',
  },
  userDecisionRequired: true,
  decisionQuestion: '是否要把翼的飞行机制记录为后续补完候选？',
  decisionOptions: ['keep-blank', 'confirm-for-later', 'request-source-check', 'uncertain'],
}

const evolutionArgs = {
  title: '天使条目从 v1 到 v2 的变化',
  summary: '检查翼与飞行规则的变化',
  baseline: '天使条目 rev 1',
  changes: [{ kind: 'modified', entry: '世界观｜规则｜天使', before: '有翼', after: '有翼并守夜', summary: '增加守夜职责' }],
  impact: { framework: '规则框架', relations: '无新增关系', claims: '职责变化', rules: '守夜规则待核对', narrative: '未发现冲突' },
  conclusionStatus: 'evolution-observed',
  confidence: 'medium',
  finding: '发现职责扩展，但证据只覆盖当前版本摘要',
  suggestion: '由用户确认职责扩展是否正式化；本步不回滚',
  userDecisionRequired: true,
  decisionQuestion: '确认这次职责扩展是有意演变吗？',
  decisionOptions: ['keep', 'check-baseline', 'request-source', 'uncertain'],
}

export const suite = {
  name: 'r65/缺口与演变审计工具（结构化台账 · 证据核验 · finalize 字段校验）',
  layer: 'panel',
  kind: 'new',
  batch: 'R65',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-gap-evolution-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      fs.mkdirSync(cwd, { recursive: true })
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      const manifestPath = '大肥鱼工作室/未分组/工作区/来源清单.json'
      const docsDir = '大肥鱼工作室/未分组/设定'
      const draftDir = '大肥鱼工作室/未分组/工作区/草稿/拆解'
      const taskPath = '大肥鱼工作室/未分组/工作区/任务书.md'
      fs.mkdirSync(path.dirname(path.join(cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, sourcePath), '天使有翼\n天使守护人类\n', 'utf8')
      fs.mkdirSync(path.dirname(path.join(cwd, manifestPath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, manifestPath), JSON.stringify({ sources: [{ path: sourcePath, role: 'user-material', confirmed: true, group: '00', kind: 'file' }] }, null, 2), 'utf8')
      fs.mkdirSync(path.join(cwd, docsDir), { recursive: true })
      fs.writeFileSync(path.join(cwd, docsDir, '世界观｜规则｜天使.txt'), '# 天使\n\n简介：有翼并守夜。\n\n详情：天使有翼，守护人类。\n\n用户原文：\n' + sourcePath + '#1-2\n', 'utf8')
      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      const handoff = writeHandoff({
        cwd, taskPath, runId: 'run-r65', sessionId: 'session-r65', group: { gid: '00', name: '未分组' }, mode: 'full',
        tier: 'optimize', tierLabel: '优化任务', experts: { curator: false, optimizer: true }, expertsLabel: '设定优化专家',
        manifestPath, manifestSha256: snapshot.manifestSha256, manifestDigest: snapshot.manifestDigest, docsDir, draftDir, sources: snapshot.sources,
        contract: { twoPhase: false, strictValidate: true, citeEnabled: true },
      })
      const mod = await load('presets/optimizer.mjs')
      const registered = new Map()
      mod.apply({ systemPrompt: { section: () => {} }, tools: { register: (tool) => registered.set(tool.name, tool) } })
      const fakeExec = { agent: { session: { header: { cwd } } } }
      const call = (name, args) => registered.get(name).execute(args, fakeExec)
      t.ok(registered.has('wb_opt_gap') && registered.has('wb_opt_evolution'), '优化专家注册缺口/演变审计工具')
      const evidenceRefs = [{ path: sourcePath, from: 1, to: 1, excerpt: '天使有翼' }]
      const badArgs = { ...gapArgs, checks: undefined, evidenceRefs }
      const bad = await call('wb_opt_gap', { handoffPath: handoff.relPath, ...badArgs })
      t.eq(bad.ok, false, '缺少 checks 的缺口审计被拒绝')
      t.eq(validateGapAudit({ ...gapArgs }).ok, true, '完整 gapAudit 通过验证')
      t.eq(validateGapAudit({ ...gapArgs, conclusionStatus: 'bad' }).ok, false, '非法结论状态被拒绝')
      const gap = await call('wb_opt_gap', { handoffPath: handoff.relPath, ...gapArgs, evidenceRefs })
      t.eq(gap.ok, true, 'wb_opt_gap 写入结构化缺口台账')
      t.ok(gap.item?.gapAudit?.checks?.deletionTest, '台账条目包含四层检验')
      t.eq(gap.item?.status, 'open', '缺口条目等待用户裁决')

      const badEvolution = { ...evolutionArgs, baseline: '', evidenceRefs }
      const badEvo = await call('wb_opt_evolution', { handoffPath: handoff.relPath, ...badEvolution })
      t.eq(badEvo.ok, false, '缺少基线的演变审计被拒绝')
      t.eq(validateEvolutionAudit({ ...evolutionArgs }).ok, true, '完整 evolutionAudit 通过验证')
      const evo = await call('wb_opt_evolution', { handoffPath: handoff.relPath, ...evolutionArgs, evidenceRefs })
      t.eq(evo.ok, true, 'wb_opt_evolution 写入结构化演变台账')
      t.ok(evo.item?.evolutionAudit?.baseline && evo.item?.evolutionAudit?.changes?.length, '演变条目保存基线与变更')
      t.eq(evo.item?.status, 'open', '演变条目等待用户裁决')
      const ledger = JSON.parse(fs.readFileSync(path.join(cwd, handoff.data.ledgerPath), 'utf8'))
      t.eq(ledger.items.length, 2, '缺口与演变共用固定优化台账')
      t.ok(ledger.items.some((item) => item.kind === 'gap' && item.gapAudit) && ledger.items.some((item) => item.kind === 'evolution' && item.evolutionAudit), '两种审计条目可共存')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
