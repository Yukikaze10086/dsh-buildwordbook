// 专家 preset 子插件共用的工具定义辅助。
import {
  OPTIMIZER_SINGLE_EVIDENCE_KINDS,
  appendOptimizerConflict,
  appendOptimizerEvolutionAudit,
  appendOptimizerGapAudit,
  disposeOptimizerCandidate,
  finalizeCurator,
  finalizeOptimizer,
  loadHandoffFile,
  prepareOptimizerWorkbook,
  recordCuratorCoverage,
  recordCuratorFlag,
  recordCuratorSemanticAudit,
  recordOptimizerCoverage,
  recordOptimizerSemanticAudit,
  validateEvidenceRefs,
  writeCuratorReport,
  writeOptimizerSummary,
} from '../src/application/experts/index.mjs'
import {
  SEMANTIC_AUDIT_STATUSES,
  SEMANTIC_AUDIT_SEVERITIES,
  SEMANTIC_AUDIT_CERTAINTIES,
  CURATOR_SEMANTIC_AUDIT_CATEGORIES,
  OPTIMIZER_SEMANTIC_AUDIT_CATEGORIES,
} from '../src/kernel/contracts/index.mjs'
import {
  proposeClaim,
  proposeFramework,
  proposeFrameworkBinding,
  proposeFrameworkRelation,
  proposeGraphTag,
  readOptimizerGraph,
} from '../src/application/experts/index.mjs'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { nodeFilePort, nodeHashPort } from '../src/infrastructure/fs/index.mjs'
import { openStoreCached as openSettingGraphStore, ensureSettingGraph, readSettingGraph, writeSettingGraph, settingGraphSummary } from '../src/infrastructure/sqlite/index.mjs'
import { openStore, closeStore } from '../src/infrastructure/sqlite/index.mjs'
import { pluginDataDir, pluginRuntime } from '../src/domain/runtime/index.mjs'
import { recordExpertFinalized, recordOptimizerSignal, recordPageFinalized, planPageTask } from '../src/application/workflows/index.mjs'
import { buildApplyPlan } from '../src/application/apply/index.mjs'
import { finalizePageDraft, readPageDraft, validatePageDraft, auditEnhancementPages } from '../src/application/pages/index.mjs'

const PERMISSIVE = { type: 'object', additionalProperties: true }
const graphPorts = { fs: nodeFilePort, hash: nodeHashPort, db: { openStoreCached: openSettingGraphStore, ensureSettingGraph, readSettingGraph, writeSettingGraph, settingGraphSummary } }

function renderValue(value) {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function cwdOf(exec) {
  return (
    exec?.agent?.session?.header?.cwd ??
    exec?.agent?.session?.cwd ??
    process.cwd()
  )
}

export function makePresetTool({ tool, description, parameters, handler }) {
  return {
    name: tool,
    description,
    parameters,
    output: {
      schema: PERMISSIVE,
      render: (_args, value) => [{ type: 'text', text: renderValue(value) }],
    },
    async execute(args = {}, exec = {}) {
      try {
        return await handler(args ?? {}, exec)
      } catch (error) {
        return { ok: false, tool, error: error?.message ?? String(error) }
      }
    },
  }
}

export function curatorReportTool() {
  return makePresetTool({
    tool: 'wb_curate_report',
    description:
      '设定整理专家专用：把本轮清洗/整理结果摘要写入交接目录的固定 JSON 报告（不写 canon）；供优化专家、面板和审计读取。reportPath 必须指向 <工作区>/交接/整理结果-<runId>.json。',
    parameters: {
      type: 'object',
      properties: {
        reportPath: { type: 'string', description: '交接目录下的报告相对路径（例如 大肥鱼工作室/未分组/工作区/交接/整理结果-run-xxx.json）' },
        runId: { type: 'string' },
        taskPath: { type: 'string' },
        summary: { type: 'string', description: '清洗/整理结果摘要（做了什么、覆盖了哪些来源）' },
        entriesCreated: { type: 'integer' },
        entriesUpdated: { type: 'integer' },
        unresolved: { type: 'array', items: { type: 'string' }, description: '尚未解决的冲突/疑点（不在整理阶段自行裁决）' },
        notes: { type: 'string' },
      },
      required: ['reportPath', 'summary'],
    },
    handler: (args, exec) =>
      writeCuratorReport({
        cwd: cwdOf(exec),
        reportPath: args.reportPath,
        runId: args.runId ?? null,
        taskPath: args.taskPath ?? null,
        summary: args.summary,
        curationMode: args.curationMode ?? 'conservative',
        entriesCreated: args.entriesCreated,
        entriesUpdated: args.entriesUpdated,
        unresolved: args.unresolved ?? [],
        notes: args.notes ?? '',
      })
  })
}

export function curatorCoverageTool() {
  return makePresetTool({
    tool: 'wb_curate_coverage',
    description:
      '设定整理专家专用：登记一个已确认来源的覆盖区间/去向（extracted / non-setting / process-omitted / duplicate / pending / blocked）。文件来源必须给 from/to 行号；非 extracted 状态必须写 note。finalize 要求所有来源 1..N 行全部被已处理区间覆盖，且无 pending/blocked。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string', description: '本轮交接包路径（交接/交接-<runId>.json）' },
        source: { type: 'string', description: '来源相对路径或 URL（必须在本次已确认来源中）' },
        from: { type: 'integer', description: '文件来源的起始行（1 起）' },
        to: { type: 'integer', description: '文件来源的结束行（含）' },
        status: {
          type: 'string',
          enum: ['extracted', 'non-setting', 'process-omitted', 'duplicate', 'pending', 'blocked'],
        },
        note: { type: 'string', description: '非 extracted 时说明原因；process-omitted 写清略过内容' },
        entries: { type: 'array', items: { type: 'string' }, description: 'E03：该区间整理到的条目（sid/标题/文件名，可选；finalize 还会按来源区间自动反向关联）' },
      },
      required: ['handoffPath', 'source', 'status'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      recordCuratorCoverage({
        cwd,
        handoff,
        source: args.source,
        from: args.from,
        to: args.to,
        status: args.status,
        note: args.note ?? '',
        entries: args.entries ?? [],
      })
      return { ok: true, handoffPath: args.handoffPath, source: args.source, status: args.status }
    },
  })
}

export function curatorFlagTool() {
  return makePresetTool({
    tool: 'wb_curate_flag',
    description:
      '设定整理专家专用（仅源材料级疑点）：记录来源缺失/歧义/无法核实等源级未决问题；跨条目冲突分类、框架归属/框架关系、结构张力/三层/留白归优化专家，不在这里写。每条必须有 title、question 与可核验 evidence：{path,from,to,excerpt}（path 是已确认来源或条目文档相对路径；区间在行数内；excerpt 逐字存在）。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        kind: { type: 'string', description: 'conflict / ambiguity / gap / question / 其他类别；conflict 需两侧证据' },
        title: { type: 'string' },
        question: { type: 'string', description: '需要优化专家/用户确认的问题' },
        entities: { type: 'array', items: { type: 'string' } },
        evidence: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              from: { type: 'integer' },
              to: { type: 'integer' },
              excerpt: { type: 'string' },
            },
            required: ['path', 'from', 'to', 'excerpt'],
          },
        },
      },
      required: ['handoffPath', 'title', 'question', 'evidence'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      const flag = recordCuratorFlag({
        cwd,
        handoff,
        kind: args.kind ?? 'ambiguity',
        title: args.title,
        question: args.question,
        entities: args.entities ?? [],
        evidence: args.evidence ?? [],
      })
      return { ok: true, flag }
    },
  })
}

export function curatorFinalizeTool() {
  return makePresetTool({
    tool: 'wb_curate_finalize',
    description:
      '设定整理专家收尾门：只有通过全部硬闸门才写 finalized 报告并被 Host 接受。检查：来源/清单快照未变、全来源覆盖账本完整、无 pending/blocked、严格文档 Lint（结构/来源/引文逐字/分类/空字段/重复名）、草稿覆盖与孤儿草稿对账、sourceIssues 结构（仅源级 missing/ambiguous/unreadable/unusable）。失败返回 blocked+errors 且不写完成态；修正后再调用。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        summary: { type: 'string' },
        curationMode: { type: 'string', enum: ['conservative', 'summarize'], description: '保守整理（默认，限制扩写/推理）或允许摘要归纳' },
        entriesCreated: { type: 'integer' },
        entriesUpdated: { type: 'integer' },
        notes: { type: 'string' },
        discardedDrafts: {
          type: 'array',
          description: '本次新写下但未被任何条目消费的草稿（需要 name 与 reason）',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, reason: { type: 'string' } },
            required: ['name', 'reason'],
          },
        },
        declarationReview: {
          type: 'array',
          description: 'EX-01：对未确认声明（proposal/question/rejection/supersession/protected_blank）逐个申报已核对的声明 id，避免被静默当作已确认事实',
          items: { type: 'string' },
        },
        sourceIssues: {
          type: 'array',
          description: '源材料级异常（不是跨条目结构冲突）：source / kind / note 必填，可选 from/to',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              source: { type: 'string' },
              from: { type: 'integer' },
              to: { type: 'integer' },
              kind: { type: 'string', enum: ['missing', 'ambiguous', 'unreadable', 'unusable'] },
              note: { type: 'string' },
            },
            required: ['source', 'kind', 'note'],
          },
        },
      },
      required: ['handoffPath', 'summary'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      const result = finalizeCurator({
        cwd,
        handoff,
        summary: args.summary,
        entriesCreated: args.entriesCreated,
        entriesUpdated: args.entriesUpdated,
        notes: args.notes ?? '',
        discardedDrafts: args.discardedDrafts ?? [],
        sourceIssues: args.sourceIssues ?? [],
        declarationReview: args.declarationReview ?? [],
      })
      if (result?.finalized === true) {
        try {
          recordExpertFinalized({
            cwd,
            runId: handoff.runId,
            role: 'curator',
            validator: 'curator.finalize',
            artifactPaths: [result.reportPath].filter(Boolean),
            digest: result.finalizeDigest ?? null,
          })
        } catch {
          /* 控制面状态记录失败不改变 finalize 结果 */
        }
        try {
          const ledgerAbs = handoff.ledgerPath ? path.resolve(cwd, handoff.ledgerPath) : null
          let ledgerSha256 = null
          let itemCount = 0
          let pendingCount = 0
          if (ledgerAbs && fs.existsSync(ledgerAbs)) {
            const raw = fs.readFileSync(ledgerAbs)
            ledgerSha256 = crypto.createHash('sha256').update(raw).digest('hex')
            const ledger = JSON.parse(raw.toString('utf8'))
            const items = Array.isArray(ledger?.items) ? ledger.items : []
            itemCount = items.length
            pendingCount = items.filter((item) => !item?.decision?.option).length
          }
          recordOptimizerSignal({
            cwd,
            runId: handoff.runId,
            sessionId: exec?.agent?.session?.header?.id ?? null,
            handoffPath: args.handoffPath,
            ledgerPath: handoff.ledgerPath ?? null,
            ledgerSha256,
            finalizeDigest: result.finalizeDigest ?? null,
            itemCount,
            pendingCount,
          })
        } catch {
          /* 信号记录失败不改变 finalize 结果 */
        }
      }
      return result
    },
  })
}

const SEMANTIC_AUDIT_FINDING_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: '发现短标题' },
    detail: { type: 'string', description: '发现内容、条件、影响与理由' },
    severity: { type: 'string', enum: [...SEMANTIC_AUDIT_SEVERITIES] },
    certainty: { type: 'string', enum: [...SEMANTIC_AUDIT_CERTAINTIES] },
    evidenceRefs: {
      type: 'array',
      items: {
        type: 'object',
        properties: { path: { type: 'string' }, from: { type: 'integer' }, to: { type: 'integer' }, excerpt: { type: 'string' } },
        required: ['path', 'from', 'to', 'excerpt'],
      },
    },
    ledgerId: { type: 'string', description: '优化专家：本轮已写入台账的条目 id（如 c001）' },
    candidateId: { type: 'string', description: '优化专家：本轮候选 id（如 q003）' },
    suggestion: { type: 'string', description: '可选：建议交用户/优化专家如何处理' },
  },
  required: ['title', 'detail', 'evidenceRefs'],
}

function semanticAuditTool({ tool, description, categories, requireReference, run }) {
  return makePresetTool({
    tool,
    description,
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string', description: '本轮交接包路径（交接/交接-<runId>.json）' },
        audits: {
          type: 'array',
          description: '按类别登记语义审计结论；可一次传多个类别，每个类别必须给 category/status/note（findings 状态下必须给 findings）',
          items: {
            type: 'object',
            properties: {
              category: { type: 'string', enum: [...categories] },
              status: { type: 'string', enum: [...SEMANTIC_AUDIT_STATUSES] },
              note: { type: 'string', description: '审计范围、依据；not-applicable/uncertain 必须说明原因' },
              findings: { type: 'array', items: SEMANTIC_AUDIT_FINDING_SCHEMA },
            },
            required: ['category', 'status', 'note'],
          },
        },
      },
      required: ['handoffPath', 'audits'],
    },
    handler: async (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      const results = []
      for (const audit of Array.isArray(args.audits) ? args.audits : []) {
        results.push(await run({ cwd, handoff, category: audit?.category, status: audit?.status, note: audit?.note, findings: audit?.findings ?? [] }))
      }
      return { ok: true, count: results.length, results }
    },
  })
}

export function curatorSemanticAuditTool() {
  return semanticAuditTool({
    tool: 'wb_curate_audit',
    description:
      '设定整理专家专用语义审计（MOD-03）：按类别登记 clear / findings / uncertain / not-applicable；finalize 要求全部类别都有记录。整理职责内的类别：terminology-disambiguation（术语与实体消歧）、intent-authority（声明意图/权威/否定与废弃）、fidelity-risk（整理保真、条件与限定风险）、protected-blank（有意留白保护）。findings 必须带可逐字核验的 evidenceRefs；只写审计记录，不改 canon。',
    categories: CURATOR_SEMANTIC_AUDIT_CATEGORIES,
    requireReference: false,
    run: recordCuratorSemanticAudit,
  })
}

export function optimizerSemanticAuditTool() {
  return semanticAuditTool({
    tool: 'wb_opt_audit',
    description:
      '设定优化专家专用语义审计（MOD-03 第四层）：按类别登记 clear / findings / uncertain / not-applicable；finalize 要求全部类别都有记录。类别：fact-conflict / condition-difference / narrative-tension / necessary-gap / balance / numeric-rule-conflict / character-consistency / foreshadowing / timeline / trpg-runnability / game-system-dependency / protected-blank。findings 必须带可核验 evidenceRefs，并且每条发现必须有本轮 ledgerId 或 candidateId 作为关闭落点；只写审计，不改 canon。',
    categories: OPTIMIZER_SEMANTIC_AUDIT_CATEGORIES,
    requireReference: true,
    run: recordOptimizerSemanticAudit,
  })
}

export function optimizerConflictTool() {
  return makePresetTool({
    tool: 'wb_opt_conflict',
    description:
      '设定优化专家专用（严格档）：向固定台账追加一条冲突/叙事推演提案。必须给 handoffPath、evidenceRefs（每条 {path,from,to,excerpt}，路径为已确认来源或条目文档，区间在行数内，excerpt 必须逐字存在于区间）；kind=conflict 等冲突类至少 2 条互不重复证据，ambiguity/gap/missing/question 可 1 条。必须给 A（正向处理与推导）、B（负向处理与推导）、C（可省，默认孤立叙事层设定）、D（可空，留给用户）。不修改 canon。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string', description: '本轮交接包路径（用于核验来源快照与证据）' },
        ledgerPath: { type: 'string', description: '可省：默认交接包的 ledgerPath（固定名 设定优化工作台账.json）' },
        runId: { type: 'string' },
        title: { type: 'string', description: '问题/冲突的短标题' },
        kind: { type: 'string', description: 'conflict / framework / narrative-filter / temperature / gap 等' },
        issueType: { type: 'string', enum: ['conflict', 'numeric-conflict', 'version-change', 'setting-conflict', 'narrative-tension', 'necessary-gap', 'character-cognition', 'ambiguity', 'page-local', 'gap', 'evolution'], description: 'EX-02 问题类型；决定选项标签与语义 option id' },
        certainty: { type: 'string', enum: ['confirmed', 'inferred', 'uncertain'], description: '发现确定性（与严重程度独立）' },
        scope: { type: 'string', description: '适用范围（global 或具体对象/页面/条件）' },
        optionImpacts: { type: 'array', items: { type: 'string' }, description: '可选：A/B/C/D 各选项的代价或影响说明' },
        severity: { type: 'string', enum: ['low', 'medium', 'high'] },
        entities: { type: 'array', items: { type: 'string' } },
        summary: { type: 'string', description: '冲突/推演的问题与语境（附原文引用更好）' },
        evidence: { type: 'string', description: '引用原文/出处（写清路径#起止或条目 sid）' },
        evidenceRefs: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              from: { type: 'integer' },
              to: { type: 'integer' },
              excerpt: { type: 'string' },
            },
            required: ['path', 'from', 'to', 'excerpt'],
          },
        },
        optionA: { type: 'string', description: 'A：对整个设定的正向/理想化处理与推导' },
        optionB: { type: 'string', description: 'B：对设定框架的负向/黑化处理与推导' },
        optionC: { type: 'string', description: 'C（可省）：孤立叙事层设定，默认不解释原理、不强求与其他设定通约' },
        optionD: { type: 'string', description: 'D（可空）：留给用户自定义解释的占位' },
        source: { type: 'string' },
      },
      required: ['handoffPath', 'title', 'summary', 'optionA', 'optionB', 'evidenceRefs'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      const kind = args.kind ?? 'conflict'
      const min = OPTIMIZER_SINGLE_EVIDENCE_KINDS.has(String(kind).toLowerCase()) ? 1 : 2
      const checked = validateEvidenceRefs({
        cwd,
        handoff,
        refs: args.evidenceRefs ?? [],
        min,
        label: 'evidenceRefs',
      })
      if (!checked.ok) {
        return { ok: false, code: 'EVIDENCE_INVALID', errors: checked.errors }
      }
      return appendOptimizerConflict({
        cwd,
        ledgerPath: args.ledgerPath ?? handoff.ledgerPath,
        runId: args.runId ?? handoff.runId ?? null,
        title: args.title,
        kind,
        issueType: args.issueType ?? null,
        certainty: args.certainty ?? 'inferred',
        scope: args.scope ?? 'global',
        optionImpacts: args.optionImpacts ?? null,
        severity: args.severity ?? 'medium',
        entities: args.entities ?? [],
        summary: args.summary,
        evidence: args.evidence ?? checked.refs.map((ref) => `${ref.path}#${ref.from}-${ref.to}`).join('；'),
        evidenceRefs: checked.refs,
        optionA: args.optionA,
        optionB: args.optionB,
        optionC: args.optionC ?? '',
        optionD: args.optionD ?? '',
        source: args.source ?? 'optimizer-expert',
      })
    },
  })
}

export function optimizerGapTool() {
  return makePresetTool({
    tool: 'wb_opt_gap',
    description:
      '设定优化专家专用（阶段 2 可选缺口审计）：把一条 A→C 缺口候选写入固定优化台账，保存四层检验、反误判、结论状态、用户裁决项与可核验 evidenceRefs。只提案，不写 canon，不自动补完；证据不足可返回 EVIDENCE_INVALID。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        ledgerPath: { type: 'string', description: '可省：默认交接包 ledgerPath' },
        runId: { type: 'string' },
        title: { type: 'string' },
        summary: { type: 'string' },
        severity: { type: 'string', enum: ['low', 'medium', 'high'] },
        entities: { type: 'array', items: { type: 'string' } },
        conclusionStatus: { type: 'string', enum: ['required-gap', 'optional-gap', 'intentional-gap-suspected', 'uncertain'] },
        dimensionLabels: { type: 'array', items: { type: 'string' } },
        confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        a: { type: 'string', description: 'A 前提摘要/证据定位' },
        c: { type: 'string', description: 'C 结论/行为/规则摘要' },
        suspectedB: { type: 'string', description: '疑似 B 的功能；不是已确定设定' },
        finding: { type: 'string' },
        suggestion: { type: 'string', description: '候选方向；不得当作已确定设定' },
        checks: {
          type: 'object',
          properties: {
            deletionTest: { type: 'object', properties: { result: { type: 'string' }, rationale: { type: 'string' } }, required: ['result', 'rationale'] },
            axiomaticTraceability: { type: 'object', properties: { result: { type: 'string' }, rationale: { type: 'string' } }, required: ['result', 'rationale'] },
            narrativeNecessity: { type: 'object', properties: { result: { type: 'string' }, rationale: { type: 'string' } }, required: ['result', 'rationale'] },
            substitutability: { type: 'object', properties: { result: { type: 'string' }, alternatives: { type: 'array', items: { type: 'string' } } }, required: ['result', 'alternatives'] },
          },
          required: ['deletionTest', 'axiomaticTraceability', 'narrativeNecessity', 'substitutability'],
        },
        antiMisjudgment: {
          type: 'object',
          properties: {
            intentionalBlankPossible: { type: 'string', enum: ['yes', 'no', 'uncertain'] },
            readerInferencePossible: { type: 'string', enum: ['yes', 'no', 'uncertain'] },
            ruleConflictPossible: { type: 'string', enum: ['yes', 'no', 'uncertain'] },
            curatorOmissionPossible: { type: 'string', enum: ['yes', 'no', 'uncertain'] },
            notes: { type: 'string' },
          },
          required: ['intentionalBlankPossible', 'readerInferencePossible', 'ruleConflictPossible', 'curatorOmissionPossible'],
        },
        userDecisionRequired: { type: 'boolean' },
        decisionQuestion: { type: 'string' },
        decisionOptions: { type: 'array', items: { type: 'string' } },
        evidenceRefs: {
          type: 'array',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, from: { type: 'integer' }, to: { type: 'integer' }, excerpt: { type: 'string' } },
            required: ['path', 'from', 'to', 'excerpt'],
          },
        },
        evidence: { type: 'string' },
      },
      required: ['handoffPath', 'title', 'summary', 'conclusionStatus', 'confidence', 'a', 'c', 'suspectedB', 'finding', 'suggestion', 'checks', 'antiMisjudgment', 'userDecisionRequired', 'evidenceRefs'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      const checked = validateEvidenceRefs({ cwd, handoff, refs: args.evidenceRefs ?? [], min: 1, label: 'evidenceRefs' })
      if (!checked.ok) return { ok: false, code: 'EVIDENCE_INVALID', errors: checked.errors }
      const gapAudit = {
        conclusionStatus: args.conclusionStatus,
        dimensionLabels: args.dimensionLabels ?? [],
        confidence: args.confidence,
        a: args.a,
        c: args.c,
        suspectedB: args.suspectedB,
        finding: args.finding,
        suggestion: args.suggestion,
        checks: args.checks,
        antiMisjudgment: args.antiMisjudgment,
        userDecisionRequired: args.userDecisionRequired === true,
        decisionQuestion: args.decisionQuestion ?? '',
        decisionOptions: args.decisionOptions ?? [],
      }
      try {
        return appendOptimizerGapAudit({
          cwd,
          ledgerPath: args.ledgerPath ?? handoff.ledgerPath,
          runId: args.runId ?? handoff.runId ?? null,
          title: args.title,
          summary: args.summary ?? args.finding,
          severity: args.severity ?? 'medium',
          entities: args.entities ?? [],
          evidence: args.evidence ?? checked.refs.map((ref) => `${ref.path}#${ref.from}-${ref.to}`).join('；'),
          evidenceRefs: checked.refs,
          gapAudit,
        })
      } catch (error) {
        return { ok: false, code: 'GAP_AUDIT_INVALID', errors: [String(error?.message ?? error)] }
      }
    },
  })
}

export function optimizerEvolutionTool() {
  return makePresetTool({
    tool: 'wb_opt_evolution',
    description:
      '设定优化专家专用（阶段 3 可选演变审计）：比较明确基线→当前版本的变更与影响，写入固定优化台账；保存 changes/impact/结论/用户裁决项与可核验 evidenceRefs。只读审计，不写 canon，不回滚，不自动 apply。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        ledgerPath: { type: 'string' },
        runId: { type: 'string' },
        title: { type: 'string' },
        summary: { type: 'string' },
        severity: { type: 'string', enum: ['low', 'medium', 'high'] },
        entities: { type: 'array', items: { type: 'string' } },
        baseline: { type: 'string', description: '明确的比较基线（版本/修订/交接快照或引用）' },
        changes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['added', 'modified', 'removed', 'moved', 'merged', 'other'] },
              entry: { type: 'string' },
              before: { type: 'string' },
              after: { type: 'string' },
              summary: { type: 'string' },
            },
            required: ['kind', 'entry', 'summary'],
          },
        },
        impact: { type: 'object', additionalProperties: true },
        conclusionStatus: { type: 'string', enum: ['evolution-observed', 'impact-risk', 'intentional-change', 'uncertain'] },
        confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        finding: { type: 'string' },
        suggestion: { type: 'string' },
        userDecisionRequired: { type: 'boolean' },
        decisionQuestion: { type: 'string' },
        decisionOptions: { type: 'array', items: { type: 'string' } },
        evidenceRefs: {
          type: 'array',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, from: { type: 'integer' }, to: { type: 'integer' }, excerpt: { type: 'string' } },
            required: ['path', 'from', 'to', 'excerpt'],
          },
        },
        evidence: { type: 'string' },
      },
      required: ['handoffPath', 'title', 'summary', 'baseline', 'changes', 'impact', 'conclusionStatus', 'confidence', 'finding', 'suggestion', 'userDecisionRequired', 'evidenceRefs'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      const checked = validateEvidenceRefs({ cwd, handoff, refs: args.evidenceRefs ?? [], min: 1, label: 'evidenceRefs' })
      if (!checked.ok) return { ok: false, code: 'EVIDENCE_INVALID', errors: checked.errors }
      const evolutionAudit = {
        baseline: args.baseline,
        changes: args.changes,
        impact: args.impact,
        conclusionStatus: args.conclusionStatus,
        confidence: args.confidence,
        finding: args.finding,
        suggestion: args.suggestion,
        userDecisionRequired: args.userDecisionRequired === true,
        decisionQuestion: args.decisionQuestion ?? '',
        decisionOptions: args.decisionOptions ?? [],
      }
      try {
        return appendOptimizerEvolutionAudit({
          cwd,
          ledgerPath: args.ledgerPath ?? handoff.ledgerPath,
          runId: args.runId ?? handoff.runId ?? null,
          title: args.title,
          summary: args.summary ?? args.finding,
          severity: args.severity ?? 'medium',
          entities: args.entities ?? [],
          evidence: args.evidence ?? checked.refs.map((ref) => `${ref.path}#${ref.from}-${ref.to}`).join('；'),
          evidenceRefs: checked.refs,
          evolutionAudit,
        })
      } catch (error) {
        return { ok: false, code: 'EVOLUTION_AUDIT_INVALID', errors: [String(error?.message ?? error)] }
      }
    },
  })
}

export function optimizerPrepareTool() {
  return makePresetTool({
    tool: 'wb_opt_prepare',
    description:
      '设定优化专家第一步：生成确定性候选队列（canon 结构/重复/未分类/子分类过深/空字段 + 整理报告 sourceIssues + 旧版兼容 flag）与审计范围（当前所有顶层条目）；本命令不改 canon。之后必须对每个候选 disposition、对范围内每个条目 coverage，写齐使用手册三字段，最后 wb_opt_finalize。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        impactFiles: { type: 'array', items: { type: 'string' }, description: 'EX-03 可选：只对 wb_validate{scope:"impact"} 给出的受影响文件/标题做增量审计；省略=全量审计' },
      },
      required: ['handoffPath'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      return prepareOptimizerWorkbook({ cwd, handoff, impactFiles: args.impactFiles ?? [] })
    },
  })
}

export function optimizerDispositionTool() {
  return makePresetTool({
    tool: 'wb_opt_disposition',
    description:
      '处置一个候选（来自 wb_opt_prepare 的 qNNN）：confirmed 必须给本轮台账条目 ledgerId；dismissed / needs-user 必须写 reason。每个候选都必须处置，否则 wb_opt_finalize 不通过。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        candidateId: { type: 'string' },
        status: { type: 'string', enum: ['confirmed', 'dismissed', 'needs-user'] },
        reason: { type: 'string' },
        ledgerId: { type: 'string' },
      },
      required: ['handoffPath', 'candidateId', 'status'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      return disposeOptimizerCandidate({
        cwd,
        handoff,
        candidateId: args.candidateId,
        status: args.status,
        reason: args.reason ?? '',
        ledgerId: args.ledgerId ?? null,
      })
    },
  })
}

export function optimizerCoverageTool() {
  return makePresetTool({
    tool: 'wb_opt_coverage',
    description:
      '登记审计范围内一个条目的处置：clean（无问题）/ flagged（必须 ledgerId）/ deferred（必须 reason）/ out-of-scope（必须 reason）。wb_opt_prepare 的范围是当前所有顶层条目；未覆盖条目会让 wb_opt_finalize 失败。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        file: { type: 'string', description: '条目文档文件名（wb_opt_prepare scope 里的 file）' },
        status: { type: 'string', enum: ['clean', 'flagged', 'deferred', 'out-of-scope'] },
        reason: { type: 'string' },
        ledgerId: { type: 'string' },
      },
      required: ['handoffPath', 'file', 'status'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      return recordOptimizerCoverage({
        cwd,
        handoff,
        file: args.file,
        status: args.status,
        reason: args.reason ?? '',
        ledgerId: args.ledgerId ?? null,
      })
    },
  })
}

export function optimizerFinalizeTool() {
  return makePresetTool({
    tool: 'wb_opt_finalize',
    description:
      '设定优化专家收尾门：检查快照未变、所有候选已处置（confirmed 指向本轮台账）、审计范围全覆盖、台账 meta.summary 非空、每条本轮台账证据可逐字核验（conflict 类至少 2 条）、整理 sourceIssues/旧 flag 已闭环、使用手册 workFilter/emotionalTemperature/guides 非空且 manualStatus 不能由专家写 confirmed；通过才标记 finalized。失败返回 blocked+errors。',
    parameters: {
      type: 'object',
      properties: { handoffPath: { type: 'string' } },
      required: ['handoffPath'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      const result = finalizeOptimizer({ cwd, handoff, ports: graphPorts })
      if (result?.finalized === true) {
        try {
          recordExpertFinalized({
            cwd,
            runId: handoff.runId,
            role: 'optimizer',
            validator: 'optimizer.finalize',
            artifactPaths: [],
            digest: result.finalizeDigest ?? null,
          })
        } catch {
          /* 控制面状态记录失败不改变 finalize 结果 */
        }
      }
      return result
    },
  })
}

export function optimizerSummaryTool() {
  return makePresetTool({
    tool: 'wb_opt_summary',
    description:
      '设定优化专家专用：把本轮总结与《设定使用指导手册》（workFilter 作品滤镜 / emotionalTemperature 感情温度 / guides 创作指导）写进台账 meta（不改 canon）。优化完成后必须调用；wb_opt_finalize 要求 meta.summary/workFilter/emotionalTemperature/guides 均非空。handoffPath 可替代 ledgerPath/runId。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        ledgerPath: { type: 'string' },
        runId: { type: 'string' },
        summary: { type: 'string' },
        workFilter: { type: 'string' },
        emotionalTemperature: { type: 'string' },
        guides: { type: 'array', items: { type: 'string' } },
        manualVersion: { type: 'string', description: '手册版本号（默认 1）' },
        manualScope: { type: 'string', description: '手册适用范围（如 global / 页面 / 角色 / 创作任务）' },
        manualEvidence: { type: 'array', items: { type: 'string' }, description: '手册依据/证据引用列表' },
      },
      required: ['summary'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      let ledgerPath = args.ledgerPath
      let runId = args.runId
      if (args.handoffPath) {
        const handoff = loadHandoffFile(cwd, args.handoffPath)
        ledgerPath = ledgerPath ?? handoff.ledgerPath
        runId = runId ?? handoff.runId ?? null
      }
      if (!ledgerPath) throw new Error('wb_opt_summary 需要 handoffPath 或 ledgerPath')
      return writeOptimizerSummary({
        cwd: cwdOf(exec),
        ledgerPath,
        runId: runId ?? null,
        summary: args.summary,
        workFilter: args.workFilter ?? '',
        emotionalTemperature: args.emotionalTemperature ?? '',
        guides: args.guides ?? [],
        manualVersion: args.manualVersion ?? null,
        manualScope: args.manualScope ?? null,
        manualEvidence: args.manualEvidence ?? [],
      })
    },
  })
}

const GRAPH_STATUS = {
  type: 'string',
  enum: ['observed', 'proposed'],
  description: '只能是 observed / proposed；优化专家不能写 confirmed（confirmed 要用户/主理人确认后由 apply 落地）',
}

const GRAPH_SCOPE = {
  oneOf: [
    { type: 'string' },
    { type: 'object', additionalProperties: true },
  ],
}

export function optimizerGraphTool() {
  return makePresetTool({
    tool: 'wb_opt_graph',
    description:
      '设定优化专家专用（只读）：读取 setting_graph 载荷。action=summary 返回当前 rev/digest、节点/边/标签/claims 与框架计数；action=read 返回完整 payload（nodes/edges/tags/claims）；action=health 返回图谱硬错误与警告（悬空引用、重复 id、缺证据、contested/needsReview、孤立框架等）。不写 canon。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string', description: '本轮交接包路径' },
        action: { type: 'string', enum: ['summary', 'read', 'health'] },
      },
      required: ['handoffPath'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      return readOptimizerGraph({ cwd, handoff, action: args.action ?? 'summary', ports: graphPorts })
    },
  })
}

export function optimizerClaimTool() {
  return makePresetTool({
    tool: 'wb_opt_claim',
    description:
      '设定优化专家专用（图谱提案）：在 setting_graph 新建/更新可选静态 claim（subject / 开放 predicate / value / 可选 scope/perspective / evidenceRefs / sourceKeys）。状态只能 observed/proposed；不能写 canon，不能写 confirmed。属于属性/条件/事实级一致性检查层；不要求把全部文本一次性转成 claim。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        claimId: { type: 'string', description: '已有 claim id；新建可省，自动生成 claim:<hash>' },
        subject: { type: 'string', description: 'setting/framework 节点 id，或条目 sid' },
        predicate: { type: 'string', description: '开放谓词，如 power-cost / direction / role / condition' },
        value: { description: '值、条件或描述', oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }, { type: 'object', additionalProperties: true }] },
        scope: GRAPH_SCOPE,
        perspective: { type: 'string' },
        evidenceRefs: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' }, from: { type: 'integer' }, to: { type: 'integer' }, excerpt: { type: 'string' },
            },
            required: ['path', 'from', 'to', 'excerpt'],
          },
        },
        sourceKeys: { type: 'array', items: { type: 'string' } },
        note: { type: 'string' },
        contested: { type: 'boolean' },
        needsReview: { type: 'boolean' },
        status: GRAPH_STATUS,
      },
      required: ['handoffPath', 'subject', 'predicate', 'value'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      const checked = validateEvidenceRefs({
        cwd,
        handoff,
        refs: args.evidenceRefs ?? [],
        min: 1,
        label: 'claim evidenceRefs',
      })
      if (!checked.ok) return { ok: false, code: 'EVIDENCE_INVALID', errors: checked.errors }
      return proposeClaim({
      ports: graphPorts,
        cwd,
        handoff,
        claimId: args.claimId ?? null,
        subject: args.subject,
        predicate: args.predicate,
        value: args.value,
        scope: args.scope,
        perspective: args.perspective,
        evidenceRefs: checked.refs,
        sourceKeys: args.sourceKeys ?? [],
        note: args.note ?? '',
        status: args.status ?? 'proposed',
        contested: args.contested ?? false,
        needsReview: args.needsReview ?? false,
      })
    },
  })
}

export function optimizerFrameworkTool() {
  return makePresetTool({
    tool: 'wb_opt_framework',
    description:
      '设定优化专家专用（图谱提案）：在 setting_graph 新建/更新一个 framework 节点（状态只能是 observed/proposed）。框架是开放的理解范围：name + 可选 open facets + scope + note；不设固定类型枚举，不写固定“主角方/反派方”枚举。不写 canon。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        frameworkId: { type: 'string', description: '已有 framework 节点 id；新建可省，自动生成 f-<hash>' },
        name: { type: 'string', description: '框架名（新建必填；更新可省）' },
        facets: { type: 'object', additionalProperties: true, description: '开放 facets 对象，例如 perspective/layer/modality/domain/任意自定义维度' },
        scope: GRAPH_SCOPE,
        note: { type: 'string' },
        status: GRAPH_STATUS,
      },
      required: ['handoffPath'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      return proposeFramework({
      ports: graphPorts,
        cwd,
        handoff,
        frameworkId: args.frameworkId ?? null,
        name: args.name ?? '',
        facets: args.facets,
        scope: args.scope,
        note: args.note,
        status: args.status ?? 'proposed',
      })
    },
  })
}

export function optimizerBindTool() {
  return makePresetTool({
    tool: 'wb_opt_bind',
    description:
      '设定优化专家专用（图谱提案）：给 setting 节点与 framework 节点建立/更新 framework-binding 边（状态 observed/proposed）。多对多、可空、可带 mode/scope/perspective/confidence；不修改设定文档。entrySid 为条目的稳定 sid。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        entrySid: { type: 'string', description: 'setting 节点的 sid（可带 sid: 前缀）' },
        frameworkId: { type: 'string', description: 'framework id 或框架名' },
        framework: { type: 'string', description: 'frameworkId 的别名（id 或名称）' },
        mode: { type: 'string', description: '绑定方式，开放字符串，例如 applies / known-in / variant-of / exception-to / governs' },
        scope: GRAPH_SCOPE,
        perspective: { type: 'string' },
        confidence: { type: 'string', description: 'high / medium / low / tentative 或自定义' },
        note: { type: 'string' },
        status: GRAPH_STATUS,
      },
      required: ['handoffPath', 'entrySid'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      return proposeFrameworkBinding({
      ports: graphPorts,
        cwd,
        handoff,
        entrySid: args.entrySid,
        frameworkId: args.frameworkId ?? null,
        framework: args.framework ?? null,
        mode: args.mode ?? 'applies',
        scope: args.scope,
        perspective: args.perspective,
        confidence: args.confidence,
        note: args.note ?? '',
        status: args.status ?? 'proposed',
      })
    },
  })
}

export function optimizerRelationTool() {
  return makePresetTool({
    tool: 'wb_opt_relation',
    description:
      '设定优化专家专用（图谱提案）：建立/更新 framework→framework 关系边（状态 observed/proposed）。kind 开放（例如 opposes / influences / borrows / isolates / incommensurable / overlaps / 自定义），带 direction/scope/perspective/confidence/evidence/note；不写 canon，不替用户确认。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        from: { type: 'string', description: '起点 framework id 或名称' },
        to: { type: 'string', description: '终点 framework id 或名称' },
        kind: { type: 'string', description: '开放关系词；不要默认为固定枚举' },
        relation: { type: 'string', description: 'kind 的别名（可省）' },
        direction: { type: 'string', description: 'bidirectional / from-to / to-from 或自定义' },
        scope: GRAPH_SCOPE,
        perspective: { type: 'string', description: '客观层 / 某框架视角 / 某角色所知等' },
        confidence: { type: 'string' },
        evidence: { type: 'array', items: {}, description: '证据引用/说明（可选）' },
        note: { type: 'string' },
        status: GRAPH_STATUS,
      },
      required: ['handoffPath', 'from', 'to', 'kind'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      return proposeFrameworkRelation({
      ports: graphPorts,
        cwd,
        handoff,
        from: args.from,
        to: args.to,
        kind: args.kind,
        relation: args.relation,
        direction: args.direction ?? 'bidirectional',
        scope: args.scope,
        perspective: args.perspective,
        confidence: args.confidence,
        evidence: args.evidence ?? [],
        note: args.note ?? '',
        status: args.status ?? 'proposed',
      })
    },
  })
}

export function optimizerTagTool() {
  return makePresetTool({
    tool: 'wb_opt_tag',
    description:
      '设定优化专家专用（图谱标注提案）：给 setting/framework 节点、边或条目挂结构标签（状态 observed/proposed），例如 conflict / structural-tension / framework-uncertain / protected-blank / 自定义；不修改文档正文，不写 confirmed。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        target: { type: 'string', description: '目标节点/边 id，或条目 sid，或框架 id/名称' },
        kind: { type: 'string', description: '开放标签词' },
        note: { type: 'string' },
        evidence: { type: 'array', items: {}, description: '证据引用/说明（可选）' },
        status: GRAPH_STATUS,
      },
      required: ['handoffPath', 'target', 'kind'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      return proposeGraphTag({
      ports: graphPorts,
        cwd,
        handoff,
        target: args.target,
        kind: args.kind,
        status: args.status ?? 'proposed',
        note: args.note ?? '',
        evidence: args.evidence ?? [],
      })
    },
  })
}

export function optimizerApplyPlanTool() {
  return makePresetTool({
    tool: 'wb_opt_apply_plan',
    description: '设定优化专家专用（只读）：读取已裁决台账，列出可进入受控 apply 的条目与未裁决条目；不写 canon、不改台账。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string' },
        ledgerPath: { type: 'string' },
      },
      required: ['handoffPath'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      return buildApplyPlan({ cwd, ledgerPath: args.ledgerPath ?? handoff.ledgerPath, runId: handoff.runId ?? null })
    },
  })
}

function pageContextFor(cwd, pageId) {
  const runtime = pluginRuntime()
  const studioBase = path.join(cwd, runtime.studioDir || '大肥鱼工作室')
  let groupDir = null
  try {
    for (const entry of fs.readdirSync(studioBase, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const draft = path.join(studioBase, entry.name, '增强页', '_draft', String(pageId), 'page.json')
      if (fs.existsSync(draft)) {
        groupDir = entry.name
        break
      }
    }
  } catch {
    groupDir = null
  }
  if (!groupDir) throw new Error(`找不到 page draft 所在组：${pageId}（先由 enhancement-page-builder 创建草稿）`)
  const groupRoot = path.join(studioBase, groupDir)
  const dbFile = path.join(groupRoot, '设定.db')
  if (!fs.existsSync(dbFile)) throw new Error(`找不到组数据库：${dbFile}`)
  const db = openStore({ file: dbFile, readOnly: true })
  try {
    const row = db.prepare('SELECT gid, name, dir FROM groups WHERE dir = ? OR name = ?').get(groupDir, groupDir)
      ?? { gid: '00', name: '未分组', dir: groupDir }
    const context = {
      ports: { fs: nodeFilePort, hash: nodeHashPort },
      cwd,
      groupId: row.gid,
      group: { gid: row.gid, name: row.name, dir: row.dir || groupDir },
      db,
      config: { dataDir: pluginDataDir() },
      dirs: { studioRoot: groupRoot },
      paths: { studio: studioBase },
    }
    return { context, close: () => closeStore(db) }
  } catch (error) {
    closeStore(db)
    throw error
  }
}

export function curatorPageValidateTool() {
  return makePresetTool({
    tool: 'wb_curate_page_validate',
    description: '设定整理专家专用：确定性校验一个 enhancement page draft（profile/entry_role/visibility/base_refs/base snapshot），不写文件。',
    parameters: {
      type: 'object',
      properties: { pageId: { type: 'string' } },
      required: ['pageId'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const { context, close } = pageContextFor(cwd, args.pageId)
      try {
        return validatePageDraft(context, args.pageId, { forFinalize: true })
      } finally {
        close()
      }
    },
  })
}

export function curatorPageFinalizeTool() {
  return makePresetTool({
    tool: 'wb_curate_page_finalize',
    description: '设定整理专家专用：把通过校验的 enhancement page draft 提升为正式页 <组>/增强页/<page_id>/page.json。只由 curator 调用；已有正式页拒绝覆盖；builder 不能调用。',
    parameters: {
      type: 'object',
      properties: {
        pageId: { type: 'string' },
        notes: { type: 'string' },
        allowRevision: { type: 'boolean', description: '已有正式页时显式允许生成新 revision；必须同时提供 notes，旧版会归档到 revisions/' },
      },
      required: ['pageId'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const { context, close } = pageContextFor(cwd, args.pageId)
      try {
        const draft = readPageDraft(context, args.pageId)
        const result = finalizePageDraft(context, args.pageId, { finalizedBy: 'curator', notes: args.notes ?? '', allowRevision: args.allowRevision === true })
        if (result.ok) {
          try {
            const runId = draft.data?.builder_run_id
            if (runId) {
              recordPageFinalized({
                dataDir: pluginDataDir(),
                cwd,
                runId,
                pageId: args.pageId,
                artifactPath: result.pagePath,
                digest: result.data?.base_snapshot_digest ?? null,
              })
            }
          } catch {
            /* 控制面记录失败不改变 finalize 结果 */
          }
        }
        return result
      } finally {
        close()
      }
    },
  })
}

export function curatorPagePlanTool() {
  return makePresetTool({
    tool: 'wb_curate_page_plan',
    description: '设定整理专家专用：在指定 run 下登记一个待构建 enhancement page 任务（pageId/profile/baseRev）；随后可用 wb_expert_start({role:"enhancement-page-builder", runId}) 自动取下一个 page 任务。',
    parameters: {
      type: 'object',
      properties: {
        runId: { type: 'string' },
        pageId: { type: 'string' },
        profile: { type: 'string' },
        baseRev: { type: 'string' },
        templateKey: { type: 'string', description: '可选：该 page 覆盖的模板 key（未填按 profile 对应模板）' },
      },
      required: ['runId', 'pageId'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      return planPageTask({
        dataDir: pluginDataDir(),
        cwd,
        runId: args.runId,
        pageId: args.pageId,
        profile: args.profile ?? null,
        baseRev: args.baseRev ?? null,
        templateKey: args.templateKey ?? null,
      })
    },
  })
}

function groupContextFor(cwd, gid) {
  const runtime = pluginRuntime()
  const studioBase = path.join(cwd, runtime.studioDir || '大肥鱼工作室')
  for (const entry of fs.readdirSync(studioBase, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const groupRoot = path.join(studioBase, entry.name)
    const dbFile = path.join(groupRoot, '设定.db')
    if (!fs.existsSync(dbFile)) continue
    const db = openStore({ file: dbFile, readOnly: true })
    try {
      const row = db.prepare('SELECT gid, name, dir FROM groups WHERE gid = ?').get(String(gid))
      if (!row) {
        closeStore(db)
        continue
      }
      return {
        context: {
          ports: { fs: nodeFilePort, hash: nodeHashPort },
          cwd,
          groupId: row.gid,
          group: { gid: row.gid, name: row.name, dir: row.dir || entry.name },
          db,
          config: { dataDir: pluginDataDir() },
          dirs: { studioRoot: groupRoot },
          paths: { studio: studioBase },
        },
        close: () => closeStore(db),
      }
    } catch (error) {
      closeStore(db)
      throw error
    }
  }
  throw new Error(`找不到组 ${gid} 的数据库`)
}


export function optimizerPageAuditTool() {
  return makePresetTool({
    tool: 'wb_opt_page_audit',
    description: '设定优化专家专用（只读）：扫描正式增强页，返回共享 base_refs、visibility 分布、断链/stale 与合同错误；语义张力仍需 optimizer 自己判断，不写 canon。',
    parameters: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string', description: '当前交接包；用于确定组范围' },
        groupGid: { type: 'string', description: '可选：显式组 gid，优先于 handoff.group.gid' },
        writeLedger: { type: 'boolean', description: '可选：把本次确定性审计快照写入优化台账 meta.pageAudit；不写 canon' },
      },
      required: ['handoffPath'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const handoff = loadHandoffFile(cwd, args.handoffPath)
      const gid = String(args.groupGid ?? handoff?.group?.gid ?? '').trim()
      if (!gid) throw new Error('wb_opt_page_audit 需要组 gid（handoff.group.gid 或 groupGid）')
      const { context, close } = groupContextFor(cwd, gid)
      try {
        const audit = { groupId: context.groupId, ...auditEnhancementPages(context) }
        let ledgerPath = null
        if (args.writeLedger === true) {
          const rel = args.ledgerPath ?? handoff?.ledgerPath
          if (rel) {
            const resolved = path.resolve(cwd, rel)
            if (fs.existsSync(resolved)) {
              const ledger = JSON.parse(fs.readFileSync(resolved, 'utf8'))
              ledger.meta = ledger.meta && typeof ledger.meta === 'object' ? ledger.meta : {}
              ledger.meta.pageAudit = {
                at: new Date().toISOString(),
                runId: handoff?.runId ?? ledger?.runId ?? null,
                groupId: audit.groupId,
                pages: audit.pages,
                sharedBaseRefs: audit.sharedBaseRefs,
                errors: audit.errors,
                warnings: audit.warnings,
              }
              const tmp = `${resolved}.tmp-${process.pid}`
              fs.writeFileSync(tmp, `${JSON.stringify(ledger, null, 2)}\n`, 'utf8')
              fs.renameSync(tmp, resolved)
              ledgerPath = rel.replace(/\\/g, '/')
            }
          }
        }
        return { ...audit, ...(ledgerPath ? { auditLedgerPath: ledgerPath, auditLedgerWritten: true } : {}) }
      } finally {
        close()
      }
    },
  })
}
