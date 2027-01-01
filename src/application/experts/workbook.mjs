// 专家工作簿（2026-12-19）：整理/优化专家之间的交接包、整理报告与设定优化台账。
//
// 约定：
//   · 交接包与整理报告放在任务书同级的 `交接/` 下，只写 JSON；
//   · 优化专家只写固定名 `设定优化工作台账.json`（不写 canon）；
//   · 所有路径都相对 cwd 解析并校验必须留在工作区内，防止专家工具被诱导写到外面；
//   · 台账不做裁决：每条 open 冲突保留 A/B/C/D 四选（C 为默认孤立叙事层，D 留给用户自定义）。
import { portOf } from '../../ports/index.mjs'
import { auditOptimizerGraph } from './graph.mjs'

const fsPort = portOf('fs')
const hashPort = portOf('hash')
const extractionPort = portOf('extraction')
const { MAX_CHILDREN, MAX_SUB_DEPTH, buildRoleResolver, looksLikeLocator, parseBody, parseLocator, scanShortdocs, extractSourceText } = fsPort
const extractSource = (file) => extractionPort.extractSourceText(file)
const extractSpans = (...args) => portOf('sources').extractSpans(...args)
import { checkTrustedHandoffMemory, rememberTrustedHandoff, findTrustedHandoff, listTrustedHandoffs } from './delegation.mjs'
import { pluginDataDir } from '../../domain/runtime/index.mjs'
import { auditWritingStyle } from '../../domain/entries/index.mjs'
import {
  CURATOR_COVERAGE_STATUSES,
  CURATOR_COVERAGE_CLOSED_STATUSES,
  OPTIMIZER_COVERAGE_STATUSES,
  OPTIMIZER_DISPOSITIONS,
  GAP_CONCLUSION_STATUSES,
  EVOLUTION_CONCLUSION_STATUSES,
  EVOLUTION_CHANGE_KINDS,
  SEMANTIC_AUDIT_STATUSES,
  SEMANTIC_AUDIT_SEVERITIES,
  SEMANTIC_AUDIT_CERTAINTIES,
  CURATOR_SEMANTIC_AUDIT_CATEGORIES,
  OPTIMIZER_SEMANTIC_AUDIT_CATEGORIES,
  SEMANTIC_AUDIT_CATEGORY_LABELS,
} from '../../kernel/contracts/index.mjs'

export const OPTIMIZER_LEDGER_FILE = '设定优化工作台账.json'
export const HANDOFF_DIR_NAME = '交接'
export const HANDOFF_KIND = 'worldbook-expert-handoff'
export const CURATOR_REPORT_KIND = 'worldbook-curator-report'
export const OPTIMIZER_LEDGER_KIND = 'worldbook-optimization-ledger'
export const CURATOR_WORKBOOK_KIND = 'worldbook-curator-workbook'
export const OPTIMIZER_WORKBOOK_KIND = 'worldbook-optimizer-workbook'

// 2.2.1 WP-01：状态词表单一来源在 kernel/contracts/statuses.mjs；旧导出保留。
export {
  CURATOR_COVERAGE_STATUSES,
  OPTIMIZER_COVERAGE_STATUSES,
  OPTIMIZER_DISPOSITIONS,
  GAP_CONCLUSION_STATUSES,
  EVOLUTION_CONCLUSION_STATUSES,
  EVOLUTION_CHANGE_KINDS,
}
export const CURATOR_COVERAGE_CLOSED = new Set(CURATOR_COVERAGE_CLOSED_STATUSES)
export const OPTIMIZER_SINGLE_EVIDENCE_KINDS = new Set(['ambiguity', 'gap', 'missing', 'question', 'evolution'])

// 阶段 2/3 结构化审计：缺口必要性 / 设定演变。只做提案与用户裁决，不改 canon。
export const GAP_DIMENSION_LABELS = Object.freeze([
  'logical_necessity',
  'narrative_necessity',
  'derivable_gap',
  'axiomatic_gap',
  'choice_required',
  'optional_bridge',
  'optional_deepening',
  'intentional_gap_suspected',
  'possible_omission',
  'uncertain',
])

export const DEFAULT_OPTION_C =
  '孤立叙事层设定：不与其他设定强行通约，作为叙事层例外保留；不解释原理，不由它推导全局规则（参考《碧蓝档案》大人的卡片式处理）。'

/** 工作区相对路径的安全解析：拒绝绝对路径、盘符、.. 逃逸；允许工作区内的文件不存在（写入时创建父目录）。 */
export function resolveWorkspacePath(cwd, relPath, { label = 'path' } = {}) {
  const cwdAbs = fsPort.resolve(String(cwd ?? '.'))
  const raw = String(relPath ?? '').trim()
  if (!raw) throw new Error(`${label} 不能为空`)
  if (fsPort.isAbsolute(raw) || /^[A-Za-z]:[\\/]/.test(raw)) throw new Error(`${label} 必须是工作区相对路径`)
  const target = fsPort.resolve(cwdAbs, raw)
  const rel = fsPort.relative(cwdAbs, target)
  if (!rel || rel.startsWith('..') || fsPort.isAbsolute(rel)) throw new Error(`${label} 越出工作区：${raw}`)
  return { cwd: cwdAbs, target, rel }
}

function atomicWriteJson(target, data) {
  fsPort.mkdirSync(fsPort.dirname(target), { recursive: true })
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`
  fsPort.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  try {
    fsPort.renameSync(tmp, target)
  } catch {
    try {
      fsPort.writeFileSync(target, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    } finally {
      try { fsPort.unlinkSync(tmp) } catch { /* ignore */ }
    }
  }
}

function readJsonFile(file) {
  return JSON.parse(fsPort.readFileSync(file, 'utf8'))
}

function taskAreaRel(taskPath) {
  const normalized = String(taskPath ?? '').replace(/\\/g, '/').replace(/^\.?\//, '')
  const dir = fsPort.posix.dirname(normalized)
  return dir === '.' || dir === '' ? '.' : dir
}

/** 交接文件相对工作区路径：与任务书同工作区，放在 `交接/` 子目录。 */
export function handoffRelPath(taskPath, runId) {
  const area = taskAreaRel(taskPath)
  const safeRun = String(runId ?? 'run').replace(/[^A-Za-z0-9_.-]/g, '_')
  return fsPort.posix.join(area === '.' ? '' : area, HANDOFF_DIR_NAME, `交接-${safeRun}.json`)
}

export function curatorReportRelPath(taskPath, runId) {
  const area = taskAreaRel(taskPath)
  const safeRun = String(runId ?? 'run').replace(/[^A-Za-z0-9_.-]/g, '_')
  return fsPort.posix.join(area === '.' ? '' : area, HANDOFF_DIR_NAME, `整理结果-${safeRun}.json`)
}

export function optimizerLedgerRelPath(taskPath) {
  const area = taskAreaRel(taskPath)
  return fsPort.posix.join(area === '.' ? '' : area, OPTIMIZER_LEDGER_FILE)
}

export function curatorWorkbookRelPath(taskPath, runId) {
  const area = taskAreaRel(taskPath)
  const safeRun = String(runId ?? 'run').replace(/[^A-Za-z0-9_.-]/g, '_')
  return fsPort.posix.join(area === '.' ? '' : area, HANDOFF_DIR_NAME, `整理工作簿-${safeRun}.json`)
}

export function optimizerWorkbookRelPath(taskPath, runId) {
  const area = taskAreaRel(taskPath)
  const safeRun = String(runId ?? 'run').replace(/[^A-Za-z0-9_.-]/g, '_')
  return fsPort.posix.join(area === '.' ? '' : area, HANDOFF_DIR_NAME, `优化工作簿-${safeRun}.json`)
}

/**
 * 写交接包（Host 委托前调用）。
 * @returns {{relPath: string, absPath: string, data: object}}
 */
export function writeHandoff({
  cwd,
  taskPath,
  runId,
  sessionId = null,
  group = null,
  mode = null,
  tier = null,
  tierLabel = null,
  experts = null,
  expertsLabel = '',
  taskChars = null,
  instruction = '',
  manifestPath = null,
  manifestSha256 = null,
  manifestDigest = null,
  docsDir = null,
  draftDir = null,
  sources = null,
  contract = null,
  createdAt = new Date().toISOString(),
}) {
  const relPath = handoffRelPath(taskPath, runId)
  const { target } = resolveWorkspacePath(cwd, relPath, { label: 'handoffPath' })
  const ledgerPath = optimizerLedgerRelPath(taskPath)
  const curatorReportPath = curatorReportRelPath(taskPath, runId)
  const data = {
    version: 1,
    kind: HANDOFF_KIND,
    runId,
    sessionId,
    group: group ?? null,
    mode: mode ?? null,
    tier: tier ?? null,
    tierLabel: tierLabel ?? null,
    experts: experts ?? { curator: false, optimizer: false },
    expertsLabel: expertsLabel ?? '',
    taskPath,
    taskChars,
    instruction,
    ledgerPath,
    curatorReportPath,
    curatorWorkbookPath: curatorWorkbookRelPath(taskPath, runId),
    optimizerWorkbookPath: optimizerWorkbookRelPath(taskPath, runId),
    manifestPath,
    manifestSha256,
    manifestDigest,
    docsDir,
    draftDir,
    sources: Array.isArray(sources) ? sources : [],
    contract: contract && typeof contract === 'object'
      ? contract
      : { twoPhase: true, strictValidate: false, citeEnabled: true },
    createdAt,
    rules: [
      '只使用已确认来源；不得把 AI 内容写进「用户原文」。',
      '整理专家从原始语料清洗、整理；优化专家在整理完成后基于已产出设定文档工作，不重新清洗原始语料。',
      '优化专家不修改 canon；结构层写入 setting_graph（框架节点/绑定/框架关系/标签，状态仅 observed/proposed），冲突/推演与 A/B/C/D 写固定台账；confirmed 由用户/主理人确认后 apply。',
      'C 默认=孤立叙事层设定（不解释原理、不与其他设定强行通约）；D 留给用户自定义解释。',
    ],
  }
  atomicWriteJson(target, data)
  rememberTrustedHandoff(target, sha256Hex(fsPort.readFileSync(target)))
  return { relPath, absPath: target, data }
}

/** 读回交接包（若不存在返回 null）。 */
export function readHandoff(cwd, relPath) {
  try {
    const { target } = resolveWorkspacePath(cwd, relPath, { label: 'handoffPath' })
    if (!fsPort.existsSync(target)) return null
    return readJsonFile(target)
  } catch {
    return null
  }
}

/** 写整理专家的交接结果（只允许写到交接目录下的 json）。 */
export function writeCuratorReport({
  cwd,
  reportPath,
  runId = null,
  taskPath = null,
  summary = '',
  curationMode = 'conservative',
  entriesCreated = null,
  entriesUpdated = null,
  unresolved = [],
  notes = '',
  completedAt = new Date().toISOString(),
  extras = null,
}) {
  const { target } = resolveWorkspacePath(cwd, reportPath, { label: 'reportPath' })
  const norm = reportPath.replace(/\\/g, '/')
  if (!/^([^/]+\/)*交接\/[^/]+\.json$/.test(norm)) throw new Error('reportPath 必须是 交接/ 下的 .json 文件')
  const data = {
    version: 1,
    kind: CURATOR_REPORT_KIND,
    runId,
    taskPath,
    summary: String(summary ?? ''),
    entriesCreated: entriesCreated == null ? null : Number(entriesCreated),
    entriesUpdated: entriesUpdated == null ? null : Number(entriesUpdated),
    unresolved: Array.isArray(unresolved) ? unresolved : String(unresolved ?? '').split(/\r?\n/).filter(Boolean),
    notes: String(notes ?? ''),
    completedAt,
    source: 'curator-expert',
    ...(extras && typeof extras === 'object' ? extras : {}),
  }
  atomicWriteJson(target, data)
  return { ok: true, reportPath: norm, data }
}

function ensureLedger(cwd, ledgerPath, runId = null) {
  const { target, rel } = resolveWorkspacePath(cwd, ledgerPath, { label: 'ledgerPath' })
  if (fsPort.basename(target) !== OPTIMIZER_LEDGER_FILE) {
    throw new Error(`ledgerPath 必须指向固定文件 ${OPTIMIZER_LEDGER_FILE}（实际：${fsPort.basename(target)}）`)
  }
  let ledger
  if (fsPort.existsSync(target)) {
    ledger = readJsonFile(target)
    if (!ledger || typeof ledger !== 'object') throw new Error('设定优化工作台账结构损坏')
  } else {
    ledger = {
      version: 1,
      kind: OPTIMIZER_LEDGER_KIND,
      createdAt: new Date().toISOString(),
      updatedAt: null,
      runId,
      meta: { summary: '', workFilter: '', emotionalTemperature: '', guides: [] },
      items: [],
    }
  }
  if (!Array.isArray(ledger.items)) ledger.items = []
  if (!ledger.meta || typeof ledger.meta !== 'object') ledger.meta = {}
  if (runId) ledger.runId = runId
  return { target, rel: rel.replace(/\\/g, '/'), ledger }
}

const ISSUE_OPTION_IDS = Object.freeze({
  conflict: { A: 'keep-forward', B: 'keep-negative', C: 'isolate-narrative', D: 'custom' },
  gap: { A: 'mark-gap-candidate', B: 'keep-blank', C: 'defer', D: 'custom' },
  evolution: { A: 'record-evolution', B: 'keep-current', C: 'defer', D: 'custom' },
  'numeric-conflict': { A: 'adopt-old', B: 'adopt-new', C: 'conditional', D: 'defer' },
  'version-change': { A: 'adopt-new-version', B: 'restore-old', C: 'keep-history-timeline', D: 'defer' },
  'setting-conflict': { A: 'revise', B: 'limit-scope', C: 'keep-perspectives', D: 'defer' },
  'narrative-tension': { A: 'preserve', B: 'explain', C: 'strengthen', D: 'weaken' },
  'necessary-gap': { A: 'allow-completion', B: 'keep-blank', C: 'find-existing', D: 'defer' },
  'character-cognition': { A: 'keep-subjective', B: 'check-fact-conflict', C: 'mark-cognition-difference', D: 'defer' },
  ambiguity: { A: 'add-definition', B: 'rephrase', C: 'defer', D: 'custom' },
  'page-local': { A: 'keep-local', B: 'fix-reference', C: 'request-promotion', D: 'defer' },
})
const ISSUE_OPTION_LABELS = Object.freeze({
  conflict: ['正向处理与推导', '负向处理与推导', '默认：孤立叙事层设定', '用户自定义解释'],
  gap: ['允许补完候选', '保留留白', '暂缓', '用户自定义解释'],
  evolution: ['认可演变', '恢复旧版', '保留历史并注明时段', '暂缓/自定义'],
  'numeric-conflict': ['采用旧值', '采用新值', '按条件区分', '暂缓/自定义'],
  'version-change': ['采用新版本', '恢复旧版', '保留历史并注明时段', '暂缓/自定义'],
  'setting-conflict': ['修订设定', '明确适用范围', '保留不同视角', '暂缓/自定义'],
  'narrative-tension': ['保留张力', '解释来由', '强化张力', '弱化/自定义'],
  'necessary-gap': ['允许补完候选', '保留有意留白', '另寻现有解释', '暂缓/自定义'],
  'character-cognition': ['保留主观认知', '判断是否存在事实冲突', '标注认知差异', '暂缓/自定义'],
  ambiguity: ['增补定义', '重新表述', '暂不处理', '用户自定义'],
  'page-local': ['保留局部', '校正引用', '请求升格为全局', '暂缓/自定义'],
})
/** EX-02：按问题类型生成结构化裁决选项（语义 id + 兼容旧字母），不提供任何默认选择。 */
function structuredDecisionOptions(issueType, options) {
  const key = ISSUE_OPTION_IDS[String(issueType)] ? String(issueType) : 'conflict'
  const ids = ISSUE_OPTION_IDS[key]
  const labels = ISSUE_OPTION_LABELS[key] ?? []
  const letters = Object.keys(options ?? {})
  return letters.map((letter, index) => {
    const opt = options[letter] ?? {}
    const fallbackLabel = labels[letters.indexOf(letter)] ?? labels[index] ?? letter
    return {
      id: ids[letter] ?? String(letter).toLowerCase(),
      legacyLetter: letter,
      label: String(opt.label ?? fallbackLabel),
      text: String(opt.text ?? ''),
      cost: opt.cost == null ? null : String(opt.cost),
      userOnly: opt.userOnly === true || ids[letter] === 'custom',
      requiresNote: opt.userOnly === true || ids[letter] === 'custom' || letter === 'D' && typeof opt.label === 'string' && opt.label.includes('自定义'),
      isDefault: false,
    }
  })
}

/** 追加一条冲突/推演提案（优化专家工具调用）。A/B/C/D 全部保留，不自动裁决。 */
export function appendOptimizerConflict({
  cwd,
  ledgerPath,
  runId = null,
  title = '',
  kind = 'conflict',
  issueType = null,
  certainty = 'inferred',
  scope = 'global',
  optionImpacts = null,
  severity = 'medium',
  entities = [],
  summary = '',
  evidence = '',
  evidenceRefs = [],
  optionA = '',
  optionB = '',
  optionC = '',
  optionD = '',
  source = 'optimizer-expert',
}) {
  const { target, rel, ledger } = ensureLedger(cwd, ledgerPath, runId)
  const cleanTitle = String(title ?? summary ?? '').trim().slice(0, 200)
  if (!cleanTitle) throw new Error('冲突/提案必须有 title 或 summary')
  const id = `c${String(ledger.items.length + 1).padStart(3, '0')}`
  const item = {
    id,
    runId: runId ?? null,
    title: cleanTitle,
    kind: String(kind ?? 'conflict'),
    severity: ['low', 'medium', 'high'].includes(String(severity)) ? String(severity) : 'medium',
    entities: Array.isArray(entities) ? entities.map(String) : (String(entities ?? '').trim() ? String(entities).split(/[,，、\n]/).map((x) => x.trim()).filter(Boolean) : []),
    summary: String(summary ?? ''),
    evidence: String(evidence ?? ''),
    evidenceRefs: Array.isArray(evidenceRefs) ? evidenceRefs : [],
    options: (() => {
      const typeKey = ISSUE_OPTION_LABELS[String(issueType ?? kind)] ? String(issueType ?? kind) : 'conflict'
      const labels = ISSUE_OPTION_LABELS[typeKey]
      return {
        A: { label: labels[0], text: String(optionA ?? ''), ...(Array.isArray(optionImpacts) && optionImpacts[0] ? { cost: String(optionImpacts[0]) } : {}) },
        B: { label: labels[1], text: String(optionB ?? ''), ...(Array.isArray(optionImpacts) && optionImpacts[1] ? { cost: String(optionImpacts[1]) } : {}) },
        C: { label: labels[2], text: String(optionC ?? '').trim() || DEFAULT_OPTION_C, ...(Array.isArray(optionImpacts) && optionImpacts[2] ? { cost: String(optionImpacts[2]) } : {}) },
        D: { label: labels[3], text: String(optionD ?? ''), userOnly: true, ...(Array.isArray(optionImpacts) && optionImpacts[3] ? { cost: String(optionImpacts[3]) } : {}) },
      }
    })(),
    issueType: String(issueType ?? kind ?? 'conflict'),
    certainty: ['confirmed', 'inferred', 'uncertain'].includes(String(certainty)) ? String(certainty) : 'inferred',
    scope: String(scope ?? 'global'),
    status: 'open',
    decision: null,
    decisionDefault: null,
    source: String(source ?? 'optimizer-expert'),
    createdAt: new Date().toISOString(),
  }
  item.decisionOptions = structuredDecisionOptions(item.issueType ?? item.kind, item.options)
  ledger.items.push(item)
  ledger.updatedAt = item.createdAt
  atomicWriteJson(target, ledger)
  return { ok: true, id, ledgerPath: rel, count: ledger.items.length, item }
}

function requireText(value, label, errors, { allowObject = false } = {}) {
  if (typeof value === 'string' && value.trim()) return
  if (allowObject && value && typeof value === 'object' && Object.keys(value).length > 0) return
  errors.push(`${label} 不能为空`)
}

export function validateGapAudit(gapAudit) {
  const errors = []
  const data = gapAudit && typeof gapAudit === 'object' && !Array.isArray(gapAudit) ? gapAudit : null
  if (!data) return { ok: false, errors: ['gapAudit 必须是对象'] }
  if (!GAP_CONCLUSION_STATUSES.includes(data.conclusionStatus)) {
    errors.push(`gapAudit.conclusionStatus 必须是 ${GAP_CONCLUSION_STATUSES.join(' / ')}`)
  }
  if (!['high', 'medium', 'low'].includes(data.confidence)) errors.push('gapAudit.confidence 必须是 high / medium / low')
  if (!Array.isArray(data.dimensionLabels)) errors.push('gapAudit.dimensionLabels 必须是数组')
  else {
    const unknown = data.dimensionLabels.filter((label) => !GAP_DIMENSION_LABELS.includes(String(label)))
    if (unknown.length) errors.push(`gapAudit.dimensionLabels 含未知标签：${unknown.join('、')}`)
  }
  requireText(data.a, 'gapAudit.a', errors, { allowObject: true })
  requireText(data.c, 'gapAudit.c', errors, { allowObject: true })
  requireText(data.suspectedB, 'gapAudit.suspectedB', errors, { allowObject: true })
  requireText(data.finding, 'gapAudit.finding', errors)
  requireText(data.suggestion, 'gapAudit.suggestion', errors)
  const checks = data.checks && typeof data.checks === 'object' ? data.checks : null
  if (!checks) errors.push('gapAudit.checks 缺失')
  else {
    const expect = {
      deletionTest: ['yes', 'no', 'uncertain'],
      axiomaticTraceability: ['existing-axiom', 'new-axiom-required', 'uncertain'],
      narrativeNecessity: ['required', 'optional', 'uncertain'],
      substitutability: ['none', 'multiple', 'alternative-path', 'uncertain'],
    }
    for (const [key, allowed] of Object.entries(expect)) {
      const row = checks[key] && typeof checks[key] === 'object' ? checks[key] : {}
      if (!allowed.includes(row.result)) errors.push(`gapAudit.checks.${key}.result 必须是 ${allowed.join(' / ')}`)
      if (key !== 'substitutability') requireText(row.rationale, `gapAudit.checks.${key}.rationale`, errors)
    }
    if (!Array.isArray(checks.substitutability?.alternatives)) errors.push('gapAudit.checks.substitutability.alternatives 必须是数组')
  }
  const anti = data.antiMisjudgment && typeof data.antiMisjudgment === 'object' ? data.antiMisjudgment : null
  if (!anti) errors.push('gapAudit.antiMisjudgment 缺失')
  else {
    for (const key of ['intentionalBlankPossible', 'readerInferencePossible', 'ruleConflictPossible', 'curatorOmissionPossible']) {
      if (!['yes', 'no', 'uncertain'].includes(anti[key])) errors.push(`gapAudit.antiMisjudgment.${key} 必须是 yes / no / uncertain`)
    }
  }
  if (typeof data.userDecisionRequired !== 'boolean') errors.push('gapAudit.userDecisionRequired 必须是 boolean')
  if (data.userDecisionRequired) {
    requireText(data.decisionQuestion, 'gapAudit.decisionQuestion', errors)
    if (!Array.isArray(data.decisionOptions) || data.decisionOptions.length === 0) errors.push('gapAudit.decisionOptions 必须是非空数组')
  }
  return { ok: errors.length === 0, errors, data }
}

function appendStructuredLedgerItem({ cwd, ledgerPath, runId, title, kind, severity, entities, summary, evidence, evidenceRefs, options, source, extra }) {
  const { target, rel, ledger } = ensureLedger(cwd, ledgerPath, runId)
  const cleanTitle = String(title ?? summary ?? '').trim().slice(0, 200)
  if (!cleanTitle) throw new Error('审计条目必须有 title 或 summary')
  const id = `c${String(ledger.items.length + 1).padStart(3, '0')}`
  const item = {
    id,
    runId: runId ?? null,
    title: cleanTitle,
    kind: String(kind),
    severity: ['low', 'medium', 'high'].includes(String(severity)) ? String(severity) : 'medium',
    entities: Array.isArray(entities) ? entities.map(String) : [],
    summary: String(summary ?? ''),
    evidence: String(evidence ?? ''),
    evidenceRefs: Array.isArray(evidenceRefs) ? evidenceRefs : [],
    options,
    issueType: String(kind),
    status: 'open',
    decision: null,
    decisionDefault: null,
    source: String(source ?? 'optimizer-expert'),
    ...extra,
    createdAt: new Date().toISOString(),
  }
  item.decisionOptions = structuredDecisionOptions(item.issueType ?? item.kind, options)
  ledger.items.push(item)
  ledger.updatedAt = item.createdAt
  atomicWriteJson(target, ledger)
  return { ok: true, id, ledgerPath: rel, count: ledger.items.length, item }
}

/** 阶段 2：追加结构化缺口审计条目；不写 canon，不自动补完。 */
export function appendOptimizerGapAudit({
  cwd,
  ledgerPath,
  runId = null,
  title = '',
  summary = '',
  severity = 'medium',
  entities = [],
  evidence = '',
  evidenceRefs = [],
  gapAudit,
  source = 'optimizer-expert',
}) {
  const checked = validateGapAudit(gapAudit)
  if (!checked.ok) throw new Error(`gapAudit 不合法：${checked.errors.join('；')}`)
  const states = {
    'required-gap': { a: '确认候选缺口，保留为后续独立补充的候选方向（本步不生成）', b: '保留为有意留白，不补充', c: '暂存：回查来源或补充证据' },
    'optional-gap': { a: '记录为可选深化/桥接，供用户决定是否后续查看', b: '保留当前留白，不补充', c: '暂存：等待更多上下文' },
    'intentional-gap-suspected': { a: '按有意留白保护，不补充', b: '仍把缺口写入待确认问题', c: '暂存：回查作者表达' },
    uncertain: { a: '暂不补充，等待更多证据', b: '保留留白', c: '回查来源或历史' },
  }
  const opts = states[checked.data.conclusionStatus] ?? states.uncertain
  return appendStructuredLedgerItem({
    cwd,
    ledgerPath,
    runId,
    title: title || checked.data.finding,
    kind: 'gap',
    severity,
    entities,
    summary: summary || checked.data.finding,
    evidence,
    evidenceRefs,
    options: {
      A: { label: opts.a, text: String(checked.data.suggestion ?? '') },
      B: { label: opts.b, text: '保留当前留白；不自动生成 B。' },
      C: { label: opts.c, text: '不在本轮裁决；先回查来源/补充证据。' },
      D: { label: '用户自定义解释', text: '', userOnly: true },
    },
    source,
    extra: { gapAudit: checked.data },
  })
}

export function validateEvolutionAudit(evolutionAudit) {
  const errors = []
  const data = evolutionAudit && typeof evolutionAudit === 'object' && !Array.isArray(evolutionAudit) ? evolutionAudit : null
  if (!data) return { ok: false, errors: ['evolutionAudit 必须是对象'] }
  const baseline = data.baseline
  const baselineText = typeof baseline === 'string' ? baseline.trim() : JSON.stringify(baseline ?? {}).trim()
  if (!baseline || baselineText === '{}' || baselineText === '""') errors.push('evolutionAudit.baseline 不能为空（必须明确比较基线）')
  if (!Array.isArray(data.changes) || data.changes.length === 0) errors.push('evolutionAudit.changes 必须是非空数组')
  else {
    for (const [index, change] of data.changes.entries()) {
      if (!change || typeof change !== 'object') {
        errors.push(`evolutionAudit.changes[${index}] 必须是对象`)
        continue
      }
      if (!EVOLUTION_CHANGE_KINDS.includes(change.kind)) errors.push(`evolutionAudit.changes[${index}].kind 不合法`)
      requireText(change.entry, `evolutionAudit.changes[${index}].entry`, errors)
      requireText(change.summary, `evolutionAudit.changes[${index}].summary`, errors)
    }
  }
  if (!data.impact || typeof data.impact !== 'object' || Array.isArray(data.impact)) errors.push('evolutionAudit.impact 必须是对象')
  if (!EVOLUTION_CONCLUSION_STATUSES.includes(data.conclusionStatus)) errors.push(`evolutionAudit.conclusionStatus 必须是 ${EVOLUTION_CONCLUSION_STATUSES.join(' / ')}`)
  if (!['high', 'medium', 'low'].includes(data.confidence)) errors.push('evolutionAudit.confidence 必须是 high / medium / low')
  requireText(data.finding, 'evolutionAudit.finding', errors)
  requireText(data.suggestion, 'evolutionAudit.suggestion', errors)
  if (typeof data.userDecisionRequired !== 'boolean') errors.push('evolutionAudit.userDecisionRequired 必须是 boolean')
  if (data.userDecisionRequired) {
    requireText(data.decisionQuestion, 'evolutionAudit.decisionQuestion', errors)
    if (!Array.isArray(data.decisionOptions) || data.decisionOptions.length === 0) errors.push('evolutionAudit.decisionOptions 必须是非空数组')
  }
  return { ok: errors.length === 0, errors, data }
}

/** 阶段 3：追加以“基线→当前”为范围的设定演变审计条目；只读 canon。 */
export function appendOptimizerEvolutionAudit({
  cwd,
  ledgerPath,
  runId = null,
  title = '',
  summary = '',
  severity = 'medium',
  entities = [],
  evidence = '',
  evidenceRefs = [],
  evolutionAudit,
  source = 'optimizer-expert',
}) {
  const checked = validateEvolutionAudit(evolutionAudit)
  if (!checked.ok) throw new Error(`evolutionAudit 不合法：${checked.errors.join('；')}`)
  const opts = {
    'evolution-observed': { a: '记录演变审计发现并等待用户裁决', b: '视为有意演变，保留当前状态', c: '暂存：等待更多版本证据' },
    'impact-risk': { a: '记录影响风险并等待用户裁决', b: '保留现状，不自动回滚', c: '暂存：回查基线或相关条目' },
    'intentional-change': { a: '标记为有意演变，保留并记录理由', b: '仍需用户确认后改变', c: '暂存：回查作者表达' },
    uncertain: { a: '暂不下结论，等待更多版本/证据', b: '保留当前状态', c: '暂存并回查基线' },
  }[checked.data.conclusionStatus] ?? { a: '记录并等待用户裁决', b: '保留当前状态', c: '暂存' }
  return appendStructuredLedgerItem({
    cwd,
    ledgerPath,
    runId,
    title: title || checked.data.finding,
    kind: 'evolution',
    severity,
    entities,
    summary: summary || checked.data.finding,
    evidence,
    evidenceRefs,
    options: {
      A: { label: opts.a, text: String(checked.data.suggestion ?? '') },
      B: { label: opts.b, text: '不自动改写 canon。' },
      C: { label: opts.c, text: '暂不裁决；先回查基线、版本或来源。' },
      D: { label: '用户自定义解释', text: '', userOnly: true },
    },
    source,
    extra: { evolutionAudit: checked.data },
  })
}

/** 更新优化台账的总结与叙事维度字段（不改变任何条目正文/canon）。 */
export function writeOptimizerSummary({ cwd, ledgerPath, runId = null, summary = '', workFilter = '', emotionalTemperature = '', guides = [], manualVersion = null, manualScope = null, manualEvidence = [] }) {
  const { target, rel, ledger } = ensureLedger(cwd, ledgerPath, runId)
  if (manualVersion != null) ledger.meta.manualVersion = String(manualVersion)
  else if (ledger.meta.manualVersion == null) ledger.meta.manualVersion = '1'
  if (manualScope != null) ledger.meta.manualScope = String(manualScope)
  if (Array.isArray(manualEvidence)) ledger.meta.manualEvidence = manualEvidence.map(String).filter(Boolean)
  if (summary) ledger.meta.summary = String(summary)
  if (workFilter) ledger.meta.workFilter = String(workFilter)
  if (emotionalTemperature) ledger.meta.emotionalTemperature = String(emotionalTemperature)
  if (Array.isArray(guides)) ledger.meta.guides = guides.map(String)
  else if (typeof guides === 'string' && guides.trim()) ledger.meta.guides = [guides]
  if (summary || workFilter || emotionalTemperature || (Array.isArray(guides) ? guides.length > 0 : String(guides ?? '').trim())) {
    ledger.meta.manualStatus = 'proposed'
    ledger.meta.manualAt = new Date().toISOString()
  }
  ledger.updatedAt = new Date().toISOString()
  atomicWriteJson(target, ledger)
  return { ok: true, ledgerPath: rel, count: ledger.items.length, meta: ledger.meta }
}

/** E02：用户裁决/apply 后同步优化工作簿的 completion（不改变 finalizeDigest 的审计字段）。只按 runId 查找本工作区交接目录下的工作簿。 */
export function syncOptimizerCompletion({ cwd, runId = null, patch = {} } = {}) {
  const updated = []
  if (!cwd || !runId) return updated
  const root = fsPort.join(cwd, '大肥鱼工作室')
  const targetName = `优化工作簿-${String(runId)}.json`
  const walk = (dir) => {
    let entries = []
    try { entries = fsPort.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const abs = fsPort.join(dir, entry.name)
      if (entry.isDirectory()) { walk(abs); continue }
      if (entry.name !== targetName) continue
      try {
        const data = JSON.parse(fsPort.readFileSync(abs, 'utf8'))
        const completion = { ...(data.completion && typeof data.completion === 'object' ? data.completion : {}), ...patch }
        data.completion = completion
        if (data.finalized && typeof data.finalized === 'object') data.finalized = { ...data.finalized, completion }
        atomicWriteJson(abs, data)
        updated.push(fsPort.relative(cwd, abs).replace(/\\/g, '/'))
      } catch { /* 工作簿同步失败不伪造；由调用方回执如实报告 */ }
    }
  }
  walk(root)
  return updated
}

/** 读取设定优化工作台账（面板/用户核查用；无文件时返回 null）。 */
export function readOptimizerLedger(cwd, ledgerPath) {
  try {
    const { target } = resolveWorkspacePath(cwd, ledgerPath, { label: 'ledgerPath' })
    if (!fsPort.existsSync(target)) return null
    const ledger = readJsonFile(target)
    return ledger && typeof ledger === 'object' ? ledger : null
  } catch {
    return null
  }
}

export function ledgerStatus(ledger) {
  const items = Array.isArray(ledger?.items) ? ledger.items : []
  const counts = { total: items.length, open: 0, disputed: 0, resolved: 0, deferred: 0 }
  for (const item of items) {
    if (item.status === 'open') counts.open += 1
    else if (item.status === 'disputed') counts.disputed += 1
    else if (item.status === 'resolved') counts.resolved += 1
    else if (item.status === 'deferred') counts.deferred += 1
  }
  return counts
}

/** 整理专家子任务提示（preset 已带角色 persona；这里给交接包/任务书/报告路径与交付要求）。 */
export function buildCuratorTaskPrompt({ handoffPath, reportPath, taskPath, runId = null, optimizerRequested = false }) {
  return [
    '你是由世界书面板 Host 委托的「世界书设定整理专家」任务。',
    `交接包：${handoffPath}`,
    `任务书：${taskPath}`,
    `整理报告写入（由 wb_curate_finalize 自动写）：${reportPath}`,
    runId ? `runId：${runId}` : '',
    '',
    '严格整理档流程：',
    `1. 先读取交接包（handoffPath=${handoffPath}）和任务书；按已确认来源、快照、路径与规则工作。不得修改原始语料，不得伪造来源/引文，不得把 AI 内容写进「用户原文」。`,
    '2. 为每个已确认来源登记覆盖账本：wb_curate_coverage（handoffPath, source, from, to, status, note）。文件来源用 1 起行区间；extracted / non-setting / process-omitted / duplicate 才算已处理；pending/blocked 会阻塞 finalize；非 extracted 必须写 note。最终每个来源 1..N 行都必须被已处理区间覆盖。',
    '3. 两段式（任务书 twoPhase 默认 enforce）：先 wb_draft_write 拆解（正文写「来源：路径#起-止」），再 wb_draft_read{entity} 聚合；条目引用区间必须有覆盖它的草稿；本次新写但未被条目消费的草稿，必须在 wb_curate_finalize 的 discardedDrafts 中写 name + reason。',
    '4. 使用 read/glob/grep/ask_user_question（如可用）+ wb_* / wb_curate_*；写条目走 wb_write / wb_move：既有条目必须带 baseRev，写/改带 reason；不手改 txt/成品/数据库。',
    '5. 严格格式与内容：按交接包和任务书的写作规则；分类不允许 other；子类深度 <=3、子条目 <=50；简介/详情都要有；「用户原文」下的 > 引文必须逐字存在于引用区间；AI 内容只能进「AI 补充」并标口径；删改原文必须写「未收录」。',
    '6. 源材料自身有缺失/歧义/无法核实等源级疑点时，在 wb_curate_finalize 的 sourceIssues 中记录（source / kind: missing|ambiguous|unreadable|unusable / note，可选 from/to）。不要在本阶段做跨条目冲突分类、框架归属/框架关系、结构张力、三层或留白判断；这些归优化专家。',
    '7. 语义审计（MOD-03 第四层）：调用 wb_curate_audit（handoffPath, audits:[...]）登记 terminology-disambiguation / intent-authority / fidelity-risk / protected-blank 全部类别；每类给 status（clear / findings / uncertain / not-applicable）和 note；findings 带可核验 evidenceRefs。语义判断只由你据证据给出，不把无发现说成世界观绝对无矛盾；发现交报告/优化专家/用户。',
    '8. 完成后调用 wb_curate_finalize（handoffPath, summary, entriesCreated, entriesUpdated, notes, discardedDrafts, sourceIssues）。返回 ok:false/blocked 时修正后重试；只有 finalized=true 才算完成。它写 reportPath，并由 Host 作为起优化专家的前置门。',
    '9. 只做整理：不写 setting_graph，不建框架/绑定/框架关系/结构标签，不写优化台账或冲突台账，不做 A/B/C/D；不导出最终成品。',
    optimizerRequested
      ? '接下来会由「世界书设定优化专家」基于你的产物继续；你只把源级缺失/歧义写入 sourceIssues，跨条目结构问题交给优化专家。'
      : '本任务只做整理；源级缺失/歧义写入 sourceIssues 即可，结构分析交给优化专家。',
  ].filter(Boolean).join('\n')
}

/** 优化专家子任务提示：只读审计 + 固定台账提案，不改 canon。 */
export function buildOptimizerTaskPrompt({ handoffPath, reportPath, ledgerPath, taskPath, runId = null }) {
  return [
    '你是由世界书面板 Host 委托的「世界书设定优化专家」任务。',
    `交接包：${handoffPath}`,
    `任务书：${taskPath}`,
    reportPath ? `整理报告（若存在请先读）：${reportPath}` : '',
    `设定优化工作台账（固定写入路径）：${ledgerPath}`,
    runId ? `runId：${runId}` : '',
    '',
    '严格只读审计档流程：',
    `1. canon 只读：允许 read/glob/grep/ask_user_question（如可用）+ 只读 wb_* + wb_opt_*。禁止 wb_write/move/delete/restore/groups/draft_write/graph_link/export_*、原生写、shell、web、子代理；不得修改任何 canon 或成品。`,
    '2. 第一步调用 wb_opt_prepare（handoffPath）生成确定性候选队列（含整理报告 sourceIssues）与审计范围；再用 wb_opt_graph（action=summary/read）读取 setting_graph 现有结构。',
    '3. 结构层归优化专家：用 wb_opt_framework 建/更新开放框架（name/facets/scope/note），wb_opt_bind 写条目↔框架绑定，wb_opt_relation 写框架间关系/互动，wb_opt_claim 写可选静态 claim（属性/条件/事实），wb_opt_tag 写冲突/结构张力/框架不确定/留白等标签。所有状态只能是 observed/proposed；禁止 confirmed。',
    '4. 每个候选调用 wb_opt_disposition 处置：confirmed（必须给本轮台账条目 ledgerId）/ dismissed（写 reason）/ needs-user（写 reason）；sourceIssues 与旧 flag 候选必须闭环。',
    '5. 审计范围中每个条目调用 wb_opt_coverage：clean / flagged（必须 ledgerId）/ deferred（写 reason）/ out-of-scope（写 reason）；不得漏项。',
    '6. 用 wb_opt_conflict 写冲突/裁决台账：必须带 handoffPath 与 evidenceRefs（每项 {path,from,to,excerpt}，逐字核验）；kind=conflict 至少 2 条互不重复证据，ambiguity/gap/missing/question 可 1 条；A/B 必须，C 默认孤立叙事层设定，D 留给用户。结构性张力可用 preserveAsTension 语义保留。',
    '7. 用 wb_opt_summary（handoffPath 或 ledgerPath）写总结和《设定使用指导手册》：workFilter（作品滤镜）、emotionalTemperature（感情温度）、guides（创作指导）。finalize 要求这些字段均非空；手册是下游消费者使用的顶层约束，下游不重写。',
    '8. 语义审计（MOD-03 第四层）：在候选处置、范围覆盖与台账完成后，调用 wb_opt_audit（handoffPath, audits:[...]）登记全部类别（fact-conflict / condition-difference / narrative-tension / necessary-gap / balance / numeric-rule-conflict / character-consistency / foreshadowing / timeline / trpg-runnability / game-system-dependency / protected-blank）；每类给 status 与 note；findings 带可核验 evidenceRefs 和本轮 ledgerId 或 candidateId。',
    '9. 最后调用 wb_opt_finalize（handoffPath）；返回 blocked/errors 时修正后重试；只有 finalized=true 才算完成。',
    '10. 不要重新清洗原始语料；不写 canon；结构提案与台账均等待用户确认后由保障模式/apply 落地。',
  ].filter(Boolean).join('\n')
}

/* ═══════════ P0：专家严格档（覆盖账本 / 证据核验 / 引文核验 / finalize 门） ═══════════ */

function sha256Hex(input) {
  return hashPort.sha256(Buffer.isBuffer(input) ? input : String(input ?? ''))
}

/** 优化审计使用的 canon 目录树指纹：路径 + 字节哈希，用于发现优化期间新增/改写/删除。 */
function docsTreeDigest(cwd, docsDir) {
  if (!docsDir) return null
  try {
    const { target } = resolveWorkspacePath(cwd, docsDir, { label: 'docsDir' })
    if (!fsPort.existsSync(target)) return null
    const files = []
    const walk = (dir, prefix = '') => {
      for (const entry of fsPort.readdirSync(dir, { withFileTypes: true })) {
        const abs = fsPort.join(dir, entry.name)
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name
        if (entry.isDirectory()) walk(abs, rel)
        else if (entry.isFile()) files.push(rel)
      }
    }
    walk(target)
    files.sort()
    return sha256Hex(JSON.stringify(files.map((rel) => [rel, sha256Hex(fsPort.readFileSync(fsPort.join(target, rel)))])))
  } catch {
    return null
  }
}

function isUrlText(raw) {
  return /^https?:\/\//i.test(String(raw ?? '').trim())
}

function normalizeRelText(raw) {
  return String(raw ?? '').replace(/\\/g, '/').replace(/^\.?\//, '').trim()
}

function normalizeMatchText(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim()
}

function readTextFileForSource(abs) {
  return extractSource(abs)
}

/** 逻辑行：文件末尾的换行不额外算一行；空文件按 1 个空行处理（与行区间 1 起一致）。 */
function logicalLinesOf(text) {
  const raw = String(text ?? '')
  if (raw === '') return ['']
  const lines = raw.split(/\r?\n/)
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

function sourceRefOf(source) {
  return String(source?.path ?? source?.url ?? '').trim()
}

function sourceIsUrl(source) {
  return source?.kind === 'url' || isUrlText(sourceRefOf(source)) || isUrlText(source?.url)
}

function sourceDisplayOf(source) {
  return normalizeRelText(sourceRefOf(source))
}

export function loadHandoffFile(cwd, handoffPath) {
  const { target } = resolveWorkspacePath(cwd, handoffPath, { label: 'handoffPath' })
  if (!fsPort.existsSync(target)) throw new Error(`交接包不存在：${handoffPath}`)
  const raw = fsPort.readFileSync(target)
  const sha = sha256Hex(raw)
  const check = checkTrustedHandoffMemory(target, sha)
  if (check.known && !check.ok) throw new Error('交接包在运行期间被改写，拒绝继续使用')
  let data
  try { data = JSON.parse(raw.toString('utf8')) } catch { throw new Error('交接包结构损坏') }
  if (!data || typeof data !== 'object') throw new Error('交接包结构损坏')
  // W02：真实宿主运行时（pluginDataDir 已设置）每个专家工具都必须核对持久化可信冻结记录；
  // 仅当控制面尚无任何可信交接记录时（纯单元测试基座）才只依赖进程内哈希。
  const dataDir = pluginDataDir()
  if (dataDir) {
    const rel = fsPort.relative(fsPort.resolve(cwd), fsPort.resolve(target)).replace(/\\/g, '/')
    const trusted = findTrustedHandoff(dataDir, rel)
    if (trusted) {
      if (String(trusted.handoffSha256 ?? '') !== sha) throw new Error('交接包内容与 Host 可信冻结记录不一致（运行期间被改写）')
      const handoffGroup = data.group?.gid ?? data.group?.id ?? (typeof data.group === 'string' ? data.group : null)
      if (trusted.group && handoffGroup && String(trusted.group) !== String(handoffGroup)) throw new Error('交接包所属组与 Host 可信冻结记录不一致')
      if (trusted.runId && data.runId && String(trusted.runId) !== String(data.runId)) throw new Error('交接包 runId 与 Host 可信冻结记录不一致')
    } else if (listTrustedHandoffs(dataDir).length > 0) {
      throw new Error('交接包没有 Host 可信冻结记录，拒绝专家工具继续使用')
    }
  }
  return data
}

function findHandoffSource(handoff, rawPath) {
  const raw = normalizeRelText(rawPath)
  if (!raw) return null
  const lower = raw.toLowerCase()
  const sources = Array.isArray(handoff?.sources) ? handoff.sources : []
  let hit = sources.find((source) => sourceDisplayOf(source).toLowerCase() === lower)
  if (hit) return hit
  if (isUrlText(raw)) {
    hit = sources.find((source) => isUrlText(source?.url) && String(source.url).trim().toLowerCase() === lower)
    return hit ?? null
  }
  const base = fsPort.posix.basename(lower)
  const matches = sources.filter((source) => fsPort.posix.basename(sourceDisplayOf(source)).toLowerCase() === base)
  return matches.length === 1 ? matches[0] : null
}

function resolveSourceAbs(cwd, source) {
  const ref = sourceRefOf(source)
  if (!ref) return null
  try {
    return resolveWorkspacePath(cwd, ref, { label: 'source' }).target
  } catch {
    return null
  }
}

function snapshotSource(cwd, source) {
  const ref = sourceRefOf(source)
  const base = {
    path: ref,
    role: source?.role ?? 'unknown',
    kind: source?.kind ?? null,
    group: source?.group ?? null,
    url: source?.url ?? null,
    fingerprint: source?.fingerprint ?? null,
    label: source?.label ?? null,
  }
  if (!ref || sourceIsUrl(source)) {
    return { ...base, sha256: null, lineCount: null, size: null, missing: false, urlSource: true }
  }
  const abs = resolveSourceAbs(cwd, source)
  if (!abs) return { ...base, sha256: null, lineCount: null, size: null, missing: true, urlSource: false }
  try {
    const bytes = fsPort.readFileSync(abs)
    const text = readTextFileForSource(abs)
    return {
      ...base,
      sha256: sha256Hex(bytes),
      lineCount: logicalLinesOf(text).length,
      size: bytes.length,
      missing: false,
      urlSource: false,
    }
  } catch {
    return { ...base, sha256: null, lineCount: null, size: null, missing: true, urlSource: false }
  }
}

/** Host 在委托前生成：目标组已确认来源 + 清单文件的快照。 */
export function buildManifestSnapshot({ cwd, manifestPath, groupId = null } = {}) {
  if (!manifestPath) throw new Error('buildManifestSnapshot 需要 manifestPath')
  const { target } = resolveWorkspacePath(cwd, manifestPath, { label: 'manifestPath' })
  const raw = fsPort.readFileSync(target)
  const manifest = JSON.parse(raw.toString('utf8'))
  const all = Array.isArray(manifest?.sources) ? manifest.sources : []
  const scoped = all.filter((source) => !source?.group || groupId === null || source.group === groupId)
  const sources = scoped.map((source) => snapshotSource(cwd, source))
  const manifestSha256 = sha256Hex(raw)
  const manifestDigest = sha256Hex(JSON.stringify(sources.map((source) => ({
    path: source.path ?? source.url ?? null,
    role: source.role ?? null,
    group: source.group ?? null,
    fingerprint: source.fingerprint ?? null,
  }))))
  return { manifestPath: normalizeRelText(manifestPath), manifestSha256, manifestDigest, sources }
}

/** 校验交接包里的来源/清单快照是否还在原样。 */
export function verifyHandoffSnapshot(cwd, handoff) {
  const issues = []
  if (!Array.isArray(handoff?.sources)) {
    return { ok: false, checked: false, issues: ['交接包缺少 sources 快照（请重新委托）'] }
  }
  for (const source of handoff.sources) {
    if (sourceIsUrl(source)) continue
    const ref = sourceRefOf(source)
    const abs = resolveSourceAbs(cwd, source)
    if (!abs || !fsPort.existsSync(abs)) {
      issues.push(`来源缺失：${ref}`)
      continue
    }
    try {
      const bytes = fsPort.readFileSync(abs)
      const digest = sha256Hex(bytes)
      if (source.sha256 && source.sha256 !== digest) issues.push(`来源在运行期间已变更：${ref}`)
      const text = readTextFileForSource(abs)
      const lineCount = logicalLinesOf(text).length
      if (source.lineCount != null && source.lineCount !== lineCount) {
        issues.push(`来源行数在运行期间已变更：${ref}（${source.lineCount} → ${lineCount}）`)
      }
    } catch {
      issues.push(`来源无法读取：${ref}`)
    }
  }
  if (handoff.manifestPath && handoff.manifestSha256) {
    try {
      const { target } = resolveWorkspacePath(cwd, handoff.manifestPath, { label: 'manifestPath' })
      const digest = sha256Hex(fsPort.readFileSync(target))
      if (digest !== handoff.manifestSha256) issues.push('来源清单在运行期间已变更')
    } catch {
      issues.push('来源清单无法读取')
    }
  }
  return { ok: issues.length === 0, checked: true, issues }
}

function sourceLinesForEvidence(cwd, handoff, rawPath) {
  const src = findHandoffSource(handoff, rawPath)
  if (src) {
    if (sourceIsUrl(src)) return { ok: false, error: `URL 来源无法离线核验引文：${rawPath}` }
    const abs = resolveSourceAbs(cwd, src)
    if (!abs) return { ok: false, error: `来源不在工作区内：${rawPath}` }
    try {
      const text = readTextFileForSource(abs)
      return { ok: true, kind: 'source', label: sourceDisplayOf(src), lines: logicalLinesOf(text) }
    } catch {
      return { ok: false, error: `来源读不到：${rawPath}` }
    }
  }
  // 条目标题/文件名作为证据来源（优化专家审计冲突时也会引用条目文档）
  if (handoff.docsDir) {
    const docsAbs = fsPort.resolve(cwd, handoff.docsDir)
    const raw = String(rawPath ?? '').trim()
    const candidates = [
      fsPort.resolve(cwd, raw),
      fsPort.resolve(docsAbs, raw),
      fsPort.resolve(docsAbs, fsPort.basename(raw)),
    ]
    for (const candidate of candidates) {
      try {
        if (!fsPort.statSync(candidate).isFile()) continue
        const rel = fsPort.relative(cwd, candidate)
        if (rel.startsWith('..') || fsPort.isAbsolute(rel)) continue
        const text = readTextFileForSource(candidate)
        return { ok: true, kind: 'entry', label: normalizeRelText(rel), lines: logicalLinesOf(text) }
      } catch {
        /* try next */
      }
    }
  }
  return { ok: false, error: `证据路径既不是已确认来源，也不是条目文档：${rawPath}` }
}

/** 校验证据引用：路径必须是已确认来源或条目文档；区间在行数内；excerpt 逐字存在于区间。 */
export function validateEvidenceRefs({ cwd, handoff, refs = [], min = 1, label = 'evidenceRefs' } = {}) {
  const errors = []
  const validated = []
  const list = Array.isArray(refs) ? refs : []
  if (list.length < min) errors.push(`${label} 至少需要 ${min} 条可核验证据（收到 ${list.length} 条）。`)
  const seen = new Set()
  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i]
    if (!raw || typeof raw !== 'object') {
      errors.push(`${label}[${i}] 不是对象。`)
      continue
    }
    const refPath = String(raw.path ?? raw.source ?? raw.url ?? '').trim()
    const excerpt = String(raw.excerpt ?? '')
    const from = Number(raw.from)
    const to = Number(raw.to)
    if (!refPath) { errors.push(`${label}[${i}] 缺 path。`); continue }
    if (!excerpt.trim()) { errors.push(`${label}[${i}] 缺 excerpt（必须能逐字核对）。`); continue }
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
      errors.push(`${label}[${i}] 需要合法行区间 from/to（正整数且 from ≤ to）。`)
      continue
    }
    const resolved = sourceLinesForEvidence(cwd, handoff, refPath)
    if (!resolved.ok) { errors.push(`${label}[${i}] ${resolved.error}`); continue }
    if (to > resolved.lines.length) {
      errors.push(`${label}[${i}] 行区间越界：${refPath}#${from}-${to}（共 ${resolved.lines.length} 行）。`)
      continue
    }
    const slice = resolved.lines.slice(from - 1, to).join('\n')
    if (!normalizeMatchText(slice).includes(normalizeMatchText(excerpt))) {
      errors.push(`${label}[${i}] excerpt 与来源区间原文不一致：${refPath}#${from}-${to}。`)
      continue
    }
    const key = `${resolved.label}|${from}|${to}|${normalizeMatchText(excerpt)}`
    if (seen.has(key)) {
      errors.push(`${label}[${i}] 与前面的证据重复。`)
      continue
    }
    seen.add(key)
    validated.push({
      path: resolved.label,
      from,
      to,
      excerpt,
      kind: resolved.kind,
    })
  }
  if (min > 1 && validated.length < min) {
    errors.push(`${label} 需要至少 ${min} 条互不重复的已核验证据，当前只有 ${validated.length} 条。`)
  }
  return { ok: errors.length === 0, refs: validated, errors }
}

function roleToLayerName(role) {
  if (role === 'user-material') return 'user'
  if (['assistant-restate', 'assistant-output', 'assistant-reasoning'].includes(role)) return 'ai'
  if (role === 'conversation') return 'mixed'
  if (role === 'exclude') return 'excluded'
  return 'unknown'
}

function handoffResolver(cwd, handoff) {
  const sources = (Array.isArray(handoff?.sources) ? handoff.sources : []).map((source) => ({
    path: isUrlText(sourceRefOf(source)) ? sourceRefOf(source) : fsPort.resolve(cwd, sourceRefOf(source)),
    role: source?.role ?? 'unknown',
    confirmed: true,
  }))
  const base = buildRoleResolver({ manifest: { sources }, cwd, repoDir: cwd, port: fsPort })
  return {
    ...base,
    hasManifest: sources.length > 0,
    historyKnown: () => false,
    resolve(rawPath) {
      const raw = String(rawPath ?? '').trim()
      const hit = isUrlText(raw)
        ? sources.find((source) => isUrlText(source.path) && source.fsPort.toLowerCase() === raw.toLowerCase())
        : null
      if (hit) {
        return {
          matched: true,
          role: hit.role,
          layer: roleToLayerName(hit.role),
          confirmed: true,
          entry: hit,
          byName: false,
        }
      }
      return base.resolve(raw)
    },
  }
}

function readWorkbookFile(cwd, relPath, fallback) {
  if (!relPath) return fallback()
  try {
    const { target } = resolveWorkspacePath(cwd, relPath, { label: 'workbookPath' })
    if (!fsPort.existsSync(target)) return fallback()
    const data = readJsonFile(target)
    return data && typeof data === 'object' ? data : fallback()
  } catch {
    return fallback()
  }
}

function writeWorkbookFile(cwd, relPath, data, label = 'workbookPath') {
  const { target } = resolveWorkspacePath(cwd, relPath, { label })
  atomicWriteJson(target, data)
  return normalizeRelText(relPath)
}

/* ── 整理专家工作簿：覆盖账本 + 结构化疑点 + finalize 门 ───────────────── */

export function readCuratorWorkbook(cwd, handoff) {
  const relPath = handoff?.curatorWorkbookPath
    ?? (handoff?.taskPath && handoff?.runId ? curatorWorkbookRelPath(handoff.taskPath, handoff.runId) : null)
  const data = readWorkbookFile(cwd, relPath, () => ({
    version: 1,
    kind: CURATOR_WORKBOOK_KIND,
    runId: handoff?.runId ?? null,
    taskPath: handoff?.taskPath ?? null,
    createdAt: new Date().toISOString(),
    updatedAt: null,
    coverage: [],
    flags: [],
  }))
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('整理工作簿结构损坏')
  }
  data.kind = data.kind ?? CURATOR_WORKBOOK_KIND
  data.coverage = Array.isArray(data.coverage) ? data.coverage : []
  data.flags = Array.isArray(data.flags) ? data.flags : []
  return { relPath: normalizeRelText(relPath ?? ''), data }
}

function saveCuratorWorkbook(cwd, handoff, data) {
  const relPath = handoff?.curatorWorkbookPath
    ?? (handoff?.taskPath && handoff?.runId ? curatorWorkbookRelPath(handoff.taskPath, handoff.runId) : null)
  if (!relPath) throw new Error('交接包缺少 curatorWorkbookPath')
  data.updatedAt = new Date().toISOString()
  return writeWorkbookFile(cwd, relPath, data, 'curatorWorkbookPath')
}

/**
 * 登记一个来源区间/URL 的去向。完整处理由 finalize 校验：
 * extracted / non-setting / process-omitted / duplicate 才算已处理（四者之外 pending/blocked 会阻塞完成）。
 */
export function recordCuratorCoverage({ cwd, handoff, source, from = null, to = null, status = '', note = '', entries = [] } = {}) {
  const sourceRef = String(source ?? '').trim()
  const src = findHandoffSource(handoff, sourceRef)
  if (!src) throw new Error(`来源不在本次已确认来源范围：${sourceRef}`)
  if (!CURATOR_COVERAGE_STATUSES.includes(status)) {
    throw new Error(`coverage status 不合法：${status}（可用：${CURATOR_COVERAGE_STATUSES.join(' / ')}）`)
  }
  const sourceLabel = sourceDisplayOf(src)
  const isUrl = sourceIsUrl(src)
  let fromValue = null
  let toValue = null
  if (!isUrl) {
    fromValue = Number(from)
    toValue = Number(to)
    if (!Number.isInteger(fromValue) || !Number.isInteger(toValue) || fromValue < 1 || toValue < fromValue) {
      throw new Error('文件来源的 coverage 需要合法 from/to（正整数且 from ≤ to）')
    }
    const resolved = sourceLinesForEvidence(cwd, handoff, sourceLabel)
    if (!resolved.ok) throw new Error(resolved.error)
    if (toValue > resolved.lines.length) {
      throw new Error(`coverage 行区间越界：${sourceLabel}#${fromValue}-${toValue}（共 ${resolved.lines.length} 行）`)
    }
  }
  if (status !== 'extracted' && !String(note ?? '').trim()) {
    throw new Error(`coverage 状态 ${status} 必须写 note（说明为什么不是正常整理）/跳过原因`)
  }
  const { data } = readCuratorWorkbook(cwd, handoff)
  const entryRefs = (Array.isArray(entries) ? entries : (entries ? [entries] : [])).map((item) => String(item ?? '').trim()).filter(Boolean)
  data.coverage.push({
    source: sourceLabel,
    from: fromValue,
    to: toValue,
    status,
    note: String(note ?? ''),
    entries: entryRefs,
    at: new Date().toISOString(),
  })
  saveCuratorWorkbook(cwd, handoff, data)
  return { ...data.coverage[data.coverage.length - 1] }
}

/** 写结构化未决疑点（不是自由文本 unresolved）。conflict 至少两侧可核验证据。 */
export function recordCuratorFlag({
  cwd,
  handoff,
  kind = 'ambiguity',
  title = '',
  question = '',
  entities = [],
  evidence = [],
} = {}) {
  const cleanTitle = String(title ?? '').trim()
  const cleanQuestion = String(question ?? '').trim()
  if (!cleanTitle) throw new Error('flag 需要 title')
  if (!cleanQuestion) throw new Error('flag 需要 question（把需要确认/裁决的问题写清）')
  const min = String(kind).toLowerCase() === 'conflict' ? 2 : 1
  const checked = validateEvidenceRefs({
    cwd,
    handoff,
    refs: evidence,
    min,
    label: 'flag evidence',
  })
  if (!checked.ok) throw new Error(checked.errors.join('；'))
  const { data } = readCuratorWorkbook(cwd, handoff)
  const id = `f${String(data.flags.length + 1).padStart(3, '0')}`
  const flag = {
    id,
    kind: String(kind ?? 'ambiguity'),
    title: cleanTitle,
    question: cleanQuestion,
    entities: Array.isArray(entities) ? entities.map(String) : (entities ? [String(entities)] : []),
    evidence: checked.refs,
    createdAt: new Date().toISOString(),
  }
  data.flags.push(flag)
  saveCuratorWorkbook(cwd, handoff, data)
  return flag
}

function parseQuoteEntries(blockText) {
  const items = []
  let current = null
  for (const rawLine of String(blockText ?? '').split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    const t = line.trim()
    if (t === '') continue
    if (/^>\s?/.test(t)) {
      const quote = t.replace(/^>\s?/, '')
      if (!current) {
        current = { loc: null, quotes: [] }
        items.push(current)
      }
      if (quote !== '') current.quotes.push(quote)
      continue
    }
    if (looksLikeLocator(t)) {
      current = { loc: parseLocator(t), quotes: [] }
      items.push(current)
      continue
    }
    if (current) current.quotes.push(t)
  }
  return items
}

function listDocFiles(docsDirAbs) {
  try {
    if (!fsPort.existsSync(docsDirAbs)) return []
    return fsPort
      .readdirSync(docsDirAbs, { withFileTypes: true })
      .filter((entry) =>
        entry.isFile()
        && !entry.name.startsWith('.')
        && !entry.name.startsWith('~$')
        && /\.(txt|md|markdown)$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}

function checkDocQuotes({ cwd, handoff, docsDirAbs, fileName }) {
  const issues = []
  const file = fsPort.join(docsDirAbs, fileName)
  let text = ''
  try {
    text = fsPort.readFileSync(file, 'utf8')
  } catch (error) {
    return [`条目文档读不到：${fileName}（${error.message}）`]
  }
  let parsed
  try {
    parsed = parseBody(text, { fileName })
  } catch (error) {
    return [`条目文档解析失败：${fileName}（${error.message}）`]
  }
  if (!parsed?.head) return issues
  const blocks = [parsed.head, ...(parsed.head.children ?? [])]
  for (const block of blocks) {
    const entries = parseQuoteEntries(block.sourceBlock ?? '')
    for (const entry of entries) {
      if (!entry.loc || entry.loc.ok !== true) {
        issues.push(`${fileName}：用户原文定位符无法解析：「${entry.loc?.raw ?? (entry.quotes[0] ?? '空定位符')}」`)
        continue
      }
      const loc = entry.loc
      if (loc.url) {
        if (entry.quotes.length > 0) {
          issues.push(`${fileName}：URL 来源「${loc.url}」上的引文无法逐字核验（严格档不接受未核验引文）`)
        }
        continue
      }
      const src = findHandoffSource(handoff, loc.path)
      if (!src) {
        issues.push(`${fileName}：引文指向的来源不在本次已确认来源中：「${loc.path}」`)
        continue
      }
      if (sourceIsUrl(src)) {
        if (entry.quotes.length > 0) issues.push(`${fileName}：URL 来源「${loc.path}」上的引文无法逐字核验`)
        continue
      }
      const resolved = sourceLinesForEvidence(cwd, handoff, loc.path)
      if (!resolved.ok) {
        issues.push(`${fileName}：${resolved.error}`)
        continue
      }
      const total = resolved.lines.length
      const from = loc.from ?? 1
      const to = loc.to ?? total
      if (loc.from !== null && (loc.from < 1 || loc.to > total)) {
        issues.push(`${fileName}：来源区间越界：${loc.path}#${loc.from}-${loc.to}（共 ${total} 行）`)
        continue
      }
      const slice = resolved.lines.slice(from - 1, to).join('\n')
      const normalizedSlice = normalizeMatchText(slice)
      for (const quote of entry.quotes) {
        if (!quote.trim()) continue
        if (!normalizedSlice.includes(normalizeMatchText(quote))) {
          issues.push(`${fileName}：引文不在引用来源区间内逐字出现：${loc.path}#${from}-${to}`)
        }
      }
    }
  }
  return issues
}

function sameSourcePath(a, b) {
  const na = normalizeRelText(a).toLowerCase()
  const nb = normalizeRelText(b).toLowerCase()
  if (!na || !nb) return false
  if (na === nb) return true
  if (na.includes('/') && nb.includes('/')) return na.endsWith(`/${nb}`) || nb.endsWith(`/${na}`)
  return fsPort.posix.basename(na) === fsPort.posix.basename(nb)
}

function draftSpanCovers(draftSpan, need) {
  if (!sameSourcePath(draftSpan.path, need.path)) return false
  if (need.from === null || need.from === undefined) return true
  if (draftSpan.from === null || draftSpan.from === undefined) return false
  return draftSpan.from <= need.from && draftSpan.to >= need.to
}

function spansOverlap(a, b) {
  if (!sameSourcePath(a.path, b.path)) return false
  if (a.from === null || a.from === undefined || b.from === null || b.from === undefined) return true
  return a.from <= b.to && b.from <= a.to
}

function collectDraftFiles(cwd, draftDir) {
  if (!draftDir) return []
  let root
  try {
    root = resolveWorkspacePath(cwd, draftDir, { label: 'draftDir' }).target
  } catch {
    return []
  }
  if (!fsPort.existsSync(root)) return []
  const out = []
  const walk = (dir) => {
    for (const dirent of fsPort.readdirSync(dir, { withFileTypes: true })) {
      const abs = fsPort.join(dir, dirent.name)
      if (dirent.isDirectory()) {
        walk(abs)
        continue
      }
      if (!dirent.name.toLowerCase().endsWith('.md')) continue
      try {
        const stat = fsPort.statSync(abs)
        const text = fsPort.readFileSync(abs, 'utf8')
        out.push({
          name: fsPort.basename(dirent.name, '.md'),
          file: normalizeRelText(fsPort.relative(cwd, abs)),
          mtimeMs: stat.mtimeMs,
          spans: extractSpans(text, { mode: 'draft' }),
        })
      } catch {
        /* 读不到草稿不在这里抛错，交给来源/引用校验 */
      }
    }
  }
  walk(root)
  return out
}

function auditCuratorDrafts({ cwd, handoff, docsDirAbs, discardedDrafts = [] }) {
  const issues = []
  const docsFiles = listDocFiles(docsDirAbs)
  const entrySpans = []
  for (const fileName of docsFiles) {
    try {
      const text = fsPort.readFileSync(fsPort.join(docsDirAbs, fileName), 'utf8')
      for (const span of extractSpans(text, { mode: 'entry' })) entrySpans.push({ ...span, file: fileName })
    } catch {
      /* 结构错误由严格 Lint 报 */
    }
  }
  const drafts = collectDraftFiles(cwd, handoff.draftDir)
  for (const need of entrySpans) {
    const covered = drafts.some((draft) => draft.spans.some((span) => draftSpanCovers(span, need)))
    if (!covered) {
      const label = need.from === null || need.from === undefined ? need.path : `${need.path}#${need.from}-${need.to}`
      issues.push(`引用缺少拆解草稿覆盖（两段式）：${label}`)
    }
  }
  const runStartMs = Date.parse(String(handoff.createdAt ?? '')) || 0
  const discardByName = new Map()
  for (const item of Array.isArray(discardedDrafts) ? discardedDrafts : []) {
    const name = typeof item === 'string' ? item : String(item?.name ?? '').trim()
    const reason = typeof item === 'string' ? '' : String(item?.reason ?? '').trim()
    if (!name) continue
    if (!reason) issues.push(`discardDrafts 中的「${name}」必须写 reason`)
    discardByName.set(name, reason)
  }
  const knownDraftNames = new Set(drafts.flatMap((draft) => [draft.name, draft.file]))
  for (const name of discardByName.keys()) {
    if (!knownDraftNames.has(name)) issues.push(`discardDrafts 指向不存在的草稿：「${name}」`)
  }
  const newDrafts = drafts.filter((draft) => draft.mtimeMs >= runStartMs - 5000)
  const orphanDrafts = []
  for (const draft of newDrafts) {
    const consumed = draft.spans.length > 0 && draft.spans.some((span) => entrySpans.some((need) => spansOverlap(span, need)))
    if (consumed) continue
    orphanDrafts.push(draft.name)
    if (!discardByName.has(draft.name) && !discardByName.has(draft.file)) {
      issues.push(`草稿未被任何条目消费且未在 finalize 申报丢弃：${draft.name}`)
    }
  }
  return {
    issues,
    summary: {
      drafts: drafts.length,
      newDrafts: newDrafts.length,
      citations: entrySpans.length,
      orphanDrafts,
      discarded: [...discardByName.keys()],
    },
  }
}

/** E03：从整理工作簿的覆盖记录与条目文档来源区间计算“来源↔条目”双向关联与覆盖率统计（只读、不自动改条目）。 */
export function computeCuratorReverseCoverage({ cwd, handoff, data = null } = {}) {
  const workbook = data && Array.isArray(data.coverage) ? data : readCuratorWorkbook(cwd, handoff).data
  const docs = []
  try {
    const docsDirAbs = fsPort.resolve(cwd, handoff.docsDir)
    for (const fileName of listDocFiles(docsDirAbs)) {
      try {
        const text = fsPort.readFileSync(fsPort.join(docsDirAbs, fileName), 'utf8')
        const title = String(text.split(/\r?\n/).find((line) => line.startsWith('# ')) ?? '').replace(/^#\s*/, '').trim() || fileName.replace(/\.txt$/i, '')
        docs.push({ file: fileName, title, spans: extractSpans(text, { mode: 'entry' }) })
      } catch { /* 读不到的文档不计入关联 */ }
    }
  } catch { /* docsDir 缺失由严格档报告 */ }
  const norm = (value) => normalizeRelText(value).toLowerCase().replace(/\\/g, '/')
  const records = (Array.isArray(workbook.coverage) ? workbook.coverage : []).map((record) => {
    const linked = new Set((Array.isArray(record.entries) ? record.entries : []).map(String))
    for (const doc of docs) {
      const hit = doc.spans.some((span) => {
        if (norm(span.path) !== norm(record.source)) return false
        if (record.from == null || record.to == null || span.from == null || span.to == null) return true
        return Number(span.from) <= Number(record.to) && Number(record.from) <= Number(span.to)
      })
      if (hit) linked.add(doc.file)
    }
    return { ...record, linkedEntries: [...linked] }
  })
  const reverseIndex = {}
  for (const record of records) {
    for (const entry of record.linkedEntries) {
      if (!reverseIndex[entry]) reverseIndex[entry] = []
      reverseIndex[entry].push({ source: record.source, from: record.from, to: record.to, status: record.status })
    }
  }
  const extracted = records.filter((record) => record.status === 'extracted')
  const linkedExtracted = extracted.filter((record) => record.linkedEntries.length > 0)
  return {
    records,
    entries: reverseIndex,
    stats: {
      records: records.length,
      extracted: extracted.length,
      linkedExtracted: linkedExtracted.length,
      unlinkedExtracted: extracted.length - linkedExtracted.length,
      linkedEntries: Object.keys(reverseIndex).length,
    },
  }
}

function validateCuratorDocs({ cwd, handoff, discardedDrafts = [], curationMode = 'conservative' }) {
  const issues = []
  const style = { version: 1, errors: [], warnings: [] }
  if (!handoff.docsDir) {
    return { issues: ['交接包缺少 docsDir，无法做严格文档 Lint'], draftAudit: null, docsDirAbs: null }
  }
  const docsDirAbs = fsPort.resolve(cwd, handoff.docsDir)
  const scan = scanShortdocs({ docsDir: docsDirAbs, resolver: handoffResolver(cwd, handoff) , port: fsPort })
  issues.push(...(scan.errors ?? []))
  for (const dup of scan.duplicates ?? []) {
    issues.push(`同名条目文档：${dup.key}（${dup.files.join('、')}）`)
  }
  for (const doc of scan.docs ?? []) {
    if (doc.categoryId === 'other') issues.push(`严格档禁止未归类条目：${doc.title}（请给定分类）`)
    if (curationMode === 'conservative' && doc.fileName) {
      try {
        const rawDoc = String(fsPort.readFileSync(fsPort.join(docsDirAbs, doc.fileName), 'utf8'))
        if (/^(扩写|推理)[:：]/m.test(rawDoc)) issues.push(`保守整理模式不允许扩写/推理口径：${doc.title}（如确需归纳请显式使用 curationMode=summarize）`)
      } catch { /* 读取失败交给严格 Lint */ }
    }
    if ((doc.subPath ?? []).length > MAX_SUB_DEPTH) {
      issues.push(`子分类过深（>${MAX_SUB_DEPTH}）：${doc.title}`)
    }
    if ((doc.children ?? []).length > MAX_CHILDREN) {
      issues.push(`子条目超过 ${MAX_CHILDREN} 个：${doc.title}`)
    }
    if (!String(doc.summary ?? '').trim()) issues.push(`简介为空：${doc.title}`)
    if (!String(doc.detail ?? '').trim()) issues.push(`详情为空：${doc.title}`)
  }
  for (const fileName of listDocFiles(docsDirAbs)) {
    issues.push(...checkDocQuotes({ cwd, handoff, docsDirAbs, fileName }))
    try {
      const docText = fsPort.readFileSync(fsPort.join(docsDirAbs, fileName), 'utf8')
      const styleResult = auditWritingStyle(docText)
      for (const issue of styleResult.errors ?? []) style.errors.push({ ...issue, file: fileName })
      for (const issue of styleResult.warnings ?? []) style.warnings.push({ ...issue, file: fileName })
    } catch {
      /* 读取失败由 scan/quote 检查报告 */
    }
  }
  let draftAudit = null
  if (handoff.contract?.twoPhase !== false) {
    draftAudit = auditCuratorDrafts({ cwd, handoff, docsDirAbs, discardedDrafts })
    issues.push(...draftAudit.issues)
  }
  return { issues, style, draftAudit, docsDirAbs, scan }
}

function curatorCoverageSummaryIssues({ cwd, handoff }) {
  const issues = []
  const { data } = readCuratorWorkbook(cwd, handoff)
  const sources = Array.isArray(handoff.sources) ? handoff.sources : []
  const known = new Set(sources.map((source) => sourceDisplayOf(source).toLowerCase()))
  for (const record of data.coverage) {
    const key = normalizeRelText(record.source).toLowerCase()
    if (!known.has(key)) issues.push(`覆盖账本出现未知来源：${record.source}`)
    if (!CURATOR_COVERAGE_STATUSES.includes(record.status)) {
      issues.push(`覆盖账本状态不合法：${record.source} → ${record.status}`)
    }
    if (record.status === 'pending' || record.status === 'blocked') {
      issues.push(`来源仍有未完成/阻塞区间：${record.source}${record.from ? `#${record.from}-${record.to}` : ''}（${record.status}）${record.note ? `：${record.note}` : ''}`)
    }
    if (record.status !== 'extracted' && !String(record.note ?? '').trim()) {
      issues.push(`覆盖账本 ${record.status} 缺说明：${record.source}`)
    }
  }
  for (const source of sources) {
    const label = sourceDisplayOf(source)
    const rows = data.coverage.filter((record) => normalizeRelText(record.source).toLowerCase() === label.toLowerCase())
    if (sourceIsUrl(source)) {
      if (rows.length === 0) issues.push(`URL 来源没有覆盖记录：${label}`)
      continue
    }
    if (rows.length === 0) {
      issues.push(`来源没有覆盖记录：${label}`)
      continue
    }
    const resolved = sourceLinesForEvidence(cwd, handoff, label)
    if (!resolved.ok) {
      issues.push(resolved.error)
      continue
    }
    const total = resolved.lines.length
    const closed = rows
      .filter((record) => CURATOR_COVERAGE_CLOSED.has(record.status))
      .map((record) => ({ from: Number(record.from), to: Number(record.to) }))
      .filter((range) => Number.isInteger(range.from) && Number.isInteger(range.to) && range.from >= 1 && range.to >= range.from)
      .sort((a, b) => a.from - b.from || a.to - b.to)
    let cursor = 0
    for (const range of closed) {
      if (range.from > cursor + 1) {
        issues.push(`来源存在未覆盖行：${label} ${cursor + 1}-${range.from - 1}`)
      }
      if (range.to > cursor) cursor = range.to
    }
    if (cursor < total) issues.push(`来源存在未覆盖行：${label} ${cursor + 1}-${total}`)
  }
  return { issues, workbook: data }
}

function normalizeSourceIssues(raw, errors) {
  if (raw == null) return []
  if (!Array.isArray(raw)) {
    errors.push('sourceIssues 必须是数组')
    return []
  }
  const legal = new Set(['missing', 'ambiguous', 'unreadable', 'unusable'])
  const out = []
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index]
    if (!item || typeof item !== 'object') {
      errors.push(`sourceIssues[${index}] 必须是对象`)
      continue
    }
    const source = String(item.source ?? '').trim()
    const kind = String(item.kind ?? '').trim()
    const note = String(item.note ?? '').trim()
    if (!source) errors.push(`sourceIssues[${index}] 缺少 source`)
    if (!legal.has(kind)) errors.push(`sourceIssues[${index}] kind 不合法（只能用 missing / ambiguous / unreadable / unusable）`)
    if (!note) errors.push(`sourceIssues[${index}] 缺少 note`)
    const from = item.from == null ? null : Number(item.from)
    const to = item.to == null ? null : Number(item.to)
    if (from != null && (!Number.isInteger(from) || from < 1)) errors.push(`sourceIssues[${index}] from 必须是正整数`)
    if (to != null && (!Number.isInteger(to) || to < 1)) errors.push(`sourceIssues[${index}] to 必须是正整数`)
    if (from != null && to != null && to < from) errors.push(`sourceIssues[${index}] to 不能小于 from`)
    out.push({
      id: String(item.id ?? `s${String(index + 1).padStart(3, '0')}`),
      source,
      from,
      to,
      kind,
      note,
    })
  }
  return out
}

function semanticAuditCategoryLabel(category) {
  return SEMANTIC_AUDIT_CATEGORY_LABELS[category] ?? category
}

function validateSemanticAuditFindings({ cwd, handoff, findings, errors, label, requireReference = false, workbook = null } = {}) {
  if (!Array.isArray(findings)) {
    errors.push(`${label} 必须是数组`)
    return []
  }
  const out = []
  for (let index = 0; index < findings.length; index += 1) {
    const item = findings[index]
    const at = `${label}[${index}]`
    if (!item || typeof item !== 'object') {
      errors.push(`${at} 必须是对象`)
      continue
    }
    const title = String(item.title ?? '').trim()
    const detail = String(item.detail ?? '').trim()
    const severity = String(item.severity ?? 'medium').trim().toLowerCase()
    const certainty = String(item.certainty ?? 'inferred').trim().toLowerCase()
    if (!title) errors.push(`${at} 缺少 title`)
    if (!detail) errors.push(`${at} 缺少 detail`)
    if (!SEMANTIC_AUDIT_SEVERITIES.includes(severity)) errors.push(`${at} severity 不合法（low / medium / high）`)
    if (!SEMANTIC_AUDIT_CERTAINTIES.includes(certainty)) errors.push(`${at} certainty 不合法（confirmed / inferred / uncertain）`)
    const refs = Array.isArray(item.evidenceRefs) ? item.evidenceRefs : []
    let checked = { ok: false, refs: [], errors: [`${at} 缺少 evidenceRefs（至少 1 条可核验证据）`] }
    if (refs.length > 0) checked = validateEvidenceRefs({ cwd, handoff, refs, min: 1, label: `${at}.evidenceRefs` })
    if (!checked.ok) errors.push(...checked.errors)
    const ledgerId = item.ledgerId == null || String(item.ledgerId).trim() === '' ? null : String(item.ledgerId).trim()
    const candidateId = item.candidateId == null || String(item.candidateId).trim() === '' ? null : String(item.candidateId).trim()
    if (requireReference) {
      if (!ledgerId && !candidateId) errors.push(`${at} 必须给 ledgerId 或 candidateId，语义审计发现必须有可关闭落点`)
      if (ledgerId) {
        const linked = ledgerItemById(cwd, handoff, ledgerId)
        if (!linked) errors.push(`${at} ledgerId 不存在：${ledgerId}`)
        else if (!ledgerItemIsCurrent(linked, handoff)) errors.push(`${at} ledgerId 不是本轮台账条目：${ledgerId}`)
      }
      if (candidateId && !(workbook?.candidates ?? []).some((candidate) => candidate.id === candidateId)) {
        errors.push(`${at} candidateId 不存在：${candidateId}`)
      }
    }
    out.push({
      id: `sf${String(index + 1).padStart(3, '0')}`,
      title,
      detail,
      severity,
      certainty,
      evidenceRefs: checked.refs ?? [],
      ...(ledgerId ? { ledgerId } : {}),
      ...(candidateId ? { candidateId } : {}),
      ...(String(item.suggestion ?? '').trim() ? { suggestion: String(item.suggestion).trim() } : {}),
    })
  }
  return out
}

function validateSemanticAuditEntry({ cwd, handoff, category, status, note, findings, errors, label, categories, requireReference = false, workbook = null } = {}) {
  const categoryClean = String(category ?? '').trim()
  const statusClean = String(status ?? '').trim().toLowerCase()
  const noteClean = String(note ?? '').trim()
  if (!categories.includes(categoryClean)) {
    errors.push(`${label} category 不合法：${categoryClean || '（空）'}；可用：${categories.join(' / ')}`)
  }
  if (!SEMANTIC_AUDIT_STATUSES.includes(statusClean)) {
    errors.push(`${label} status 不合法：${statusClean || '（空）'}；可用：${SEMANTIC_AUDIT_STATUSES.join(' / ')}`)
  }
  if (!noteClean) errors.push(`${label} 必须写 note（说明审计范围、依据或不适用的原因）`)
  const rawFindings = findings == null ? [] : findings
  if (!Array.isArray(rawFindings)) errors.push(`${label} findings 必须是数组`)
  const list = Array.isArray(rawFindings) ? rawFindings : []
  if (statusClean === 'findings' && list.length === 0) errors.push(`${label} status=findings 至少要有一条 findings`)
  if ((statusClean === 'clear' || statusClean === 'not-applicable') && list.length > 0) {
    errors.push(`${label} status=${statusClean} 不允许携带 findings（有发现请用 findings 或 uncertain）`)
  }
  const normalizedFindings = validateSemanticAuditFindings({
    cwd, handoff, findings: list, errors, label: `${label} findings`, requireReference, workbook,
  })
  return { status: statusClean, note: noteClean, findings: normalizedFindings }
}

function validateStoredSemanticAudit({ cwd, handoff, workbook, categories, requireReference = false, roleLabel = '专家' } = {}) {
  const errors = []
  const audit = workbook?.semanticAudit && typeof workbook.semanticAudit === 'object' ? workbook.semanticAudit : null
  const recorded = audit?.categories && typeof audit.categories === 'object' ? audit.categories : {}
  for (const category of categories) {
    const entry = recorded[category]
    if (!entry) {
      errors.push(`${roleLabel}语义审计缺少类别 ${category}（${semanticAuditCategoryLabel(category)}）：请先调用 ${roleLabel === '优化专家' ? 'wb_opt_audit' : 'wb_curate_audit'} 登记`)
      continue
    }
    validateSemanticAuditEntry({
      cwd, handoff, category, status: entry.status, note: entry.note, findings: entry.findings ?? [],
      errors, label: `${roleLabel}语义审计 ${category}`, categories, requireReference, workbook,
    })
  }
  return errors
}

function semanticAuditSummary(audit, categories) {
  const recorded = audit?.categories && typeof audit.categories === 'object' ? audit.categories : {}
  const outCategories = {}
  const counts = { clear: 0, findings: 0, uncertain: 0, 'not-applicable': 0 }
  let findingCount = 0
  for (const category of categories) {
    const entry = recorded[category] ?? { status: 'missing', note: '', findings: [] }
    outCategories[category] = {
      status: entry.status ?? 'missing',
      note: String(entry.note ?? ''),
      findings: Array.isArray(entry.findings) ? entry.findings : [],
      ...(entry.at ? { at: entry.at } : {}),
    }
    if (counts[entry.status] != null) counts[entry.status] += 1
    findingCount += Array.isArray(entry.findings) ? entry.findings.length : 0
  }
  return { version: 1, categories: outCategories, statusCounts: counts, findingCount }
}

/** 整理专家语义审计：按类别登记结论、证据与发现（只供优化/用户复核，不改 canon）。 */
export function recordCuratorSemanticAudit({ cwd, handoff, category = '', status = '', note = '', findings = [] } = {}) {
  const { data: workbook } = readCuratorWorkbook(cwd, handoff)
  const errors = []
  const label = `整理语义审计 ${semanticAuditCategoryLabel(category)}`
  const entry = validateSemanticAuditEntry({
    cwd, handoff, category, status, note, findings, errors, label,
    categories: CURATOR_SEMANTIC_AUDIT_CATEGORIES, requireReference: false, workbook,
  })
  if (errors.length > 0) throw new Error(errors.join('；'))
  const at = new Date().toISOString()
  const existing = workbook.semanticAudit && typeof workbook.semanticAudit === 'object' ? workbook.semanticAudit : null
  workbook.semanticAudit = {
    version: 1,
    updatedAt: at,
    categories: { ...(existing?.categories ?? {}), [category]: { ...entry, at } },
  }
  saveCuratorWorkbook(cwd, handoff, workbook)
  return { ok: true, category, status: entry.status, note: entry.note, findings: entry.findings, findingsCount: entry.findings.length }
}

/** 优化专家语义审计：每个类别都必须登记；findings 必须落到本轮台账条目或候选，避免悬空结论。 */
export function recordOptimizerSemanticAudit({ cwd, handoff, category = '', status = '', note = '', findings = [] } = {}) {
  const { data: workbook } = readOptimizerWorkbook(cwd, handoff)
  if (!workbook.preparedAt) throw new Error('优化工作簿尚未 prepare（先调用 wb_opt_prepare）')
  const errors = []
  const label = `优化语义审计 ${semanticAuditCategoryLabel(category)}`
  const entry = validateSemanticAuditEntry({
    cwd, handoff, category, status, note, findings, errors, label,
    categories: OPTIMIZER_SEMANTIC_AUDIT_CATEGORIES, requireReference: true, workbook,
  })
  if (errors.length > 0) throw new Error(errors.join('；'))
  const at = new Date().toISOString()
  const existing = workbook.semanticAudit && typeof workbook.semanticAudit === 'object' ? workbook.semanticAudit : null
  workbook.semanticAudit = {
    version: 1,
    updatedAt: at,
    categories: { ...(existing?.categories ?? {}), [category]: { ...entry, at } },
  }
  saveOptimizerWorkbook(cwd, handoff, workbook)
  return { ok: true, category, status: entry.status, note: entry.note, findings: entry.findings, findingsCount: entry.findings.length }
}

/** 整理专家收尾门：全部关卡通过才写 finalize 报告；否则返回 blocked + errors，不写完成态。 */
export function finalizeCurator({
  cwd,
  handoff,
  summary = '',
  curationMode = 'conservative',
  entriesCreated = null,
  entriesUpdated = null,
  notes = '',
  discardedDrafts = [],
  sourceIssues = [],
  declarationReview = [],
} = {}) {
  const errors = []
  const snapshot = verifyHandoffSnapshot(cwd, handoff)
  if (!snapshot.ok) errors.push(...snapshot.issues)
  if (!Array.isArray(handoff.sources) || handoff.sources.length === 0) errors.push('交接包来源快照为空，无法完成严格整理')
  const coverage = curatorCoverageSummaryIssues({ cwd, handoff })
  errors.push(...coverage.issues)
  if (!['conservative', 'summarize'].includes(curationMode)) errors.push('curationMode 只能是 conservative / summarize')
  const strict = validateCuratorDocs({ cwd, handoff, discardedDrafts, curationMode })
  errors.push(...strict.issues)
  errors.push(...validateStoredSemanticAudit({
    cwd, handoff, workbook: coverage.workbook, categories: CURATOR_SEMANTIC_AUDIT_CATEGORIES,
    requireReference: false, roleLabel: '整理专家',
  }))

  const workbook = coverage.workbook
  for (const flag of workbook.flags ?? []) {
    const min = String(flag.kind ?? '').toLowerCase() === 'conflict' ? 2 : 1
    const checked = validateEvidenceRefs({
      cwd,
      handoff,
      refs: flag.evidence,
      min,
      label: `flag ${flag.id} evidence`,
    })
    if (!checked.ok) errors.push(...checked.errors)
    if (flag.gapAudit) {
      const gapChecked = validateGapAudit(flag.gapAudit)
      if (!gapChecked.ok) errors.push(...gapChecked.errors.map((message) => `整理 flag ${flag.id} gapAudit：${message}`))
    }
    if (flag.evolutionAudit) {
      const evolutionChecked = validateEvolutionAudit(flag.evolutionAudit)
      if (!evolutionChecked.ok) errors.push(...evolutionChecked.errors.map((message) => `整理 flag ${flag.id} evolutionAudit：${message}`))
    }
  }
  // EX-01：读取声明意图台账；未确认的 proposal/question/rejection/supersession/protected_blank 必须在收尾申报，不得静默晋升为已确认事实。
  try {
    const declDir = handoff?.taskPath ? fsPort.dirname(String(handoff.taskPath)) : null
    const declFile = declDir ? fsPort.join(cwd, declDir, '声明意图.json') : null
    if (declFile && fsPort.existsSync(declFile)) {
      const ledger = JSON.parse(String(fsPort.readFileSync(declFile, 'utf8')))
      // EX-01 升级：仅列出 id 不再足够，必须显式给出 isolated:true（或 disposition=isolated/draft-only）证明待定内容未进入正式 canon。
      const reviewed = new Map()
      for (const item of Array.isArray(declarationReview) ? declarationReview : []) {
        if (typeof item === 'string') { if (item.trim()) reviewed.set(item.trim(), { isolated: false, note: '', legacy: true }); continue }
        const id = String(item?.id ?? '').trim()
        if (!id) continue
        reviewed.set(id, {
          isolated: item.isolated === true || item.disposition === 'isolated' || item.disposition === 'draft-only',
          disposition: item.disposition ?? null,
          note: String(item.note ?? ''),
        })
      }
      const pendingDeclarations = (ledger.items ?? []).filter((item) => item && item.authority !== 'confirmed' && item.status !== 'rejected' && ['proposal', 'question', 'rejection', 'supersession', 'protected_blank'].includes(String(item.intent ?? '')))
      for (const item of pendingDeclarations) {
        const reviewedItem = reviewed.get(String(item.id))
        if (!reviewedItem) {
          errors.push(`未确认声明 ${item.id}（intent=${item.intent}，authority=${item.authority}）未在 declarationReview 中申报：不要把待定/否定内容当作已确认事实；请逐个申报或等用户确认。`)
        } else if (!reviewedItem.isolated) {
          errors.push(`未确认声明 ${item.id} 的审查缺少隔离证明：请传 { id, isolated:true, note } 或 disposition=isolated/draft-only，确认待定/否定内容没有进入正式字段。`)
        }
      }
    }
  } catch { /* 台账不可读不阻断；不把不可读当已确认 */ }
  if (!String(summary ?? '').trim()) errors.push('finalize 需要非空 summary')
  const cleanSourceIssues = normalizeSourceIssues(sourceIssues, errors)

  if (errors.length > 0) {
    return {
      ok: false,
      blocked: true,
      code: 'CURATE_FINALIZE_BLOCKED',
      errors: [...new Set(errors)].slice(0, 40),
      totalErrors: [...new Set(errors)].length,
      coverage: { records: workbook.coverage.length },
      draftAudit: strict.draftAudit?.summary ?? null,
    }
  }

  const finalizedAt = new Date().toISOString()
  const flags = workbook.flags ?? []
  const flagsSummary = flags.map((flag) => `${flag.id}: ${flag.title}`)
  const sourceIssueSummary = cleanSourceIssues.map((issue) => `${issue.id}: ${issue.source} (${issue.kind})`)
  const draftAudit = strict.draftAudit?.summary ?? null
  const reverseCoverage = computeCuratorReverseCoverage({ cwd, handoff, data: workbook })
  const coverageSummary = {
    sources: Array.isArray(handoff.sources) ? handoff.sources.length : 0,
    records: workbook.coverage.length,
    byStatus: (workbook.coverage ?? []).reduce((acc, record) => {
      const key = String(record?.status ?? 'unknown')
      acc[key] = (acc[key] ?? 0) + 1
      return acc
    }, {}),
    reverseCoverage: reverseCoverage.stats,
  }
  const semanticAudit = semanticAuditSummary(workbook.semanticAudit, CURATOR_SEMANTIC_AUDIT_CATEGORIES)
  const semanticUnresolved = Object.entries(semanticAudit.categories).flatMap(([category, entry]) => (
    entry.findings ?? []).map((finding) => `语义审计 ${category}: ${finding.title}`))
  const completion = {
    run: 'completed',
    deterministicAudit: 'passed',
    contentAudit: 'expert-reviewed',
    semanticAudit: 'completed',
    semanticAuditBy: 'curator',
    userDecision: 'pending',
    applied: false,
  }
  const finalizeDigest = curatorReportDigest({
    runId: handoff.runId ?? null,
    finalizedAt,
    summary: String(summary),
    entriesCreated: entriesCreated ?? null,
    entriesUpdated: entriesUpdated ?? null,
    flags,
    sourceIssues: cleanSourceIssues,
    coverageSummary,
    draftAudit,
    curationMode,
    semanticAudit,
    canonDigest: docsTreeDigest(cwd, handoff.docsDir),
  })
  const report = writeCuratorReport({
    cwd,
    reportPath: handoff.curatorReportPath,
    runId: handoff.runId ?? null,
    taskPath: handoff.taskPath ?? null,
    summary: String(summary),
    entriesCreated,
    entriesUpdated,
    unresolved: [...flagsSummary, ...sourceIssueSummary, ...semanticUnresolved],
    notes: String(notes ?? ''),
    extras: {
      finalized: true,
      finalizedAt,
      finalizeDigest,
      curationMode,
      flags,
      sourceIssues: cleanSourceIssues,
      coverageSummary,
      draftAudit,
      reverseCoverage,
      semanticAudit,
      strictLint: { ok: true, errors: 0 },
      snapshot: { verified: true },
      canonDigest: docsTreeDigest(cwd, handoff.docsDir),
      completion,
    },
  })
  workbook.finalizedAt = finalizedAt
  workbook.finalizeDigest = finalizeDigest
  workbook.summary = String(summary)
  workbook.sourceIssues = cleanSourceIssues
  workbook.reverseCoverage = reverseCoverage
  saveCuratorWorkbook(cwd, handoff, workbook)
  return {
    ok: true,
    finalized: true,
    reportPath: report.reportPath,
    finalizeDigest,
    finalizedAt,
    flags: flagsSummary,
    sourceIssues: cleanSourceIssues,
    coverage: coverageSummary,
    draftAudit,
    completion,
    reverseCoverage,
  }
}

export function curatorReportDigest(data = {}) {
  return sha256Hex(JSON.stringify({
    runId: data.runId ?? null,
    finalizedAt: data.finalizedAt,
    summary: String(data.summary ?? ''),
    entriesCreated: data.entriesCreated ?? null,
    entriesUpdated: data.entriesUpdated ?? null,
    flagIds: Array.isArray(data.flags) ? data.flags.map((flag) => flag.id) : [],
    sourceIssueIds: Array.isArray(data.sourceIssues) ? data.sourceIssues.map((issue) => issue.id) : [],
    coverageSummary: data.coverageSummary,
    draftAudit: data.draftAudit,
    curationMode: data.curationMode ?? null,
    ...(data.semanticAudit ? { semanticAudit: data.semanticAudit } : {}),
    canonDigest: data.canonDigest ?? null,
  }))
}

export function readCuratorFinalization(cwd, reportPath, { expectedRunId = null } = {}) {
  try {
    const { target } = resolveWorkspacePath(cwd, reportPath, { label: 'curatorReportPath' })
    if (!fsPort.existsSync(target)) return null
    const data = readJsonFile(target)
    if (!data || data.finalized !== true || typeof data.finalizeDigest !== 'string') return null
    if (expectedRunId && String(data.runId ?? '') !== String(expectedRunId)) return null
    if (data.finalizeDigest !== curatorReportDigest(data)) return null
    return data
  } catch {
    return null
  }
}

/* ── 优化专家工作簿：候选队列 + 审计覆盖 + 结构化处置 + finalize 门 ─────── */

export function readOptimizerWorkbook(cwd, handoff) {
  const relPath = handoff?.optimizerWorkbookPath
    ?? (handoff?.taskPath && handoff?.runId ? optimizerWorkbookRelPath(handoff.taskPath, handoff.runId) : null)
  const data = readWorkbookFile(cwd, relPath, () => ({
    version: 1,
    kind: OPTIMIZER_WORKBOOK_KIND,
    runId: handoff?.runId ?? null,
    taskPath: handoff?.taskPath ?? null,
    preparedAt: null,
    scope: [],
    candidates: [],
    curatorFlags: [],
    curatorSourceIssues: [],
    curatorSemanticAuditFindings: [],
    semanticAudit: { version: 1, categories: {} },
    dispositions: {},
    coverage: {},
    finalized: null,
  }))
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('优化工作簿结构损坏')
  }
  data.kind = data.kind ?? OPTIMIZER_WORKBOOK_KIND
  data.scope = Array.isArray(data.scope) ? data.scope : []
  data.candidates = Array.isArray(data.candidates) ? data.candidates : []
  data.curatorFlags = Array.isArray(data.curatorFlags) ? data.curatorFlags : []
  data.curatorSourceIssues = Array.isArray(data.curatorSourceIssues) ? data.curatorSourceIssues : []
  data.curatorSemanticAuditFindings = Array.isArray(data.curatorSemanticAuditFindings) ? data.curatorSemanticAuditFindings : []
  data.semanticAudit = data.semanticAudit && typeof data.semanticAudit === 'object' ? data.semanticAudit : { version: 1, categories: {} }
  data.dispositions = data.dispositions && typeof data.dispositions === 'object' ? data.dispositions : {}
  data.coverage = data.coverage && typeof data.coverage === 'object' ? data.coverage : {}
  return { relPath: normalizeRelText(relPath ?? ''), data }
}

function saveOptimizerWorkbook(cwd, handoff, data) {
  const relPath = handoff?.optimizerWorkbookPath
    ?? (handoff?.taskPath && handoff?.runId ? optimizerWorkbookRelPath(handoff.taskPath, handoff.runId) : null)
  if (!relPath) throw new Error('交接包缺少 optimizerWorkbookPath')
  data.updatedAt = new Date().toISOString()
  return writeWorkbookFile(cwd, relPath, data, 'optimizerWorkbookPath')
}

function ledgerItemById(cwd, handoff, ledgerId) {
  const ledger = readOptimizerLedger(cwd, handoff?.ledgerPath)
  if (!ledger) return null
  return (ledger.items ?? []).find((item) => item.id === ledgerId) ?? null
}

function ledgerItemIsCurrent(item, handoff) {
  if (!item) return false
  if (item.runId == null && handoff?.runId == null) return true
  return item.runId === handoff?.runId
}

/** 优化准备：读取 canon/整理工作簿，生成确定性候选队列与审计范围（不写 canon）。 */
export function prepareOptimizerWorkbook({ cwd, handoff, impactFiles = [] } = {}) {
  const snapshot = verifyHandoffSnapshot(cwd, handoff)
  if (!snapshot.ok) {
    return {
      ok: false,
      blocked: true,
      code: 'OPTIMIZER_PREPARE_BLOCKED',
      errors: snapshot.issues,
    }
  }
  const { data: existing } = readOptimizerWorkbook(cwd, handoff)
  if (existing.preparedAt) {
    return {
      ok: true,
      alreadyPrepared: true,
      preparedAt: existing.preparedAt,
      candidates: existing.candidates.length,
      scope: existing.scope.length,
      curatorFlags: existing.curatorFlags.length,
      sourceIssues: (existing.curatorSourceIssues ?? []).length,
      curatorSemanticAudit: (existing.curatorSemanticAuditFindings ?? []).length,
      scopeMode: existing.scopeMode ?? 'full',
      impactFiles: existing.impactFiles ?? [],
      workbookPath: handoff.optimizerWorkbookPath ?? optimizerWorkbookRelPath(handoff.taskPath, handoff.runId),
    }
  }
  if (!handoff.docsDir) {
    return {
      ok: false,
      blocked: true,
      code: 'OPTIMIZER_PREPARE_BLOCKED',
      errors: ['交接包缺少 docsDir，无法生成优化候选队列。'],
    }
  }
  const docsDirAbs = fsPort.resolve(cwd, handoff.docsDir)
  const scan = scanShortdocs({ docsDir: docsDirAbs, resolver: handoffResolver(cwd, handoff) , port: fsPort })
  const allDocs = Array.isArray(scan.docs) ? scan.docs : []
  const impactSet = new Set((Array.isArray(impactFiles) ? impactFiles : []).map((item) => String(item ?? '').trim()).filter(Boolean))
  const scopedDocs = impactSet.size > 0 ? allDocs.filter((doc) => impactSet.has(String(doc.fileName ?? '')) || impactSet.has(String(doc.title ?? '')) || impactSet.has(String(doc.sid ?? ''))) : allDocs
  const candidates = []
  let seq = 0
  const push = (kind, title, extra = {}) => {
    seq += 1
    candidates.push({
      id: `q${String(seq).padStart(3, '0')}`,
      kind,
      title: String(title ?? ''),
      detail: String(extra.detail ?? ''),
      sourceId: extra.sourceId ?? null,
      files: Array.isArray(extra.files) ? extra.files : [],
      evidence: Array.isArray(extra.evidence) ? extra.evidence : [],
    })
  }
  const seenError = new Set()
  for (const error of scan.errors ?? []) {
    if (seenError.has(error)) continue
    seenError.add(error)
    push('canon-error', '条目文档校验错误', { detail: error })
  }
  for (const dup of scan.duplicates ?? []) {
    push('duplicate-name', `同名条目：${dup.key}`, {
      detail: `同名文档：${(dup.files ?? []).join('、')}`,
      files: dup.files ?? [],
    })
  }
  for (const doc of scopedDocs) {
    if (doc.categoryId === 'other') {
      push('unclassified', `未分类条目：${doc.title}`, { detail: doc.fileName, files: [doc.fileName] })
    }
    if (!String(doc.summary ?? '').trim()) {
      push('empty-summary', `简介为空：${doc.title}`, { detail: doc.fileName, files: [doc.fileName] })
    }
    if (!String(doc.detail ?? '').trim()) {
      push('empty-detail', `详情为空：${doc.title}`, { detail: doc.fileName, files: [doc.fileName] })
    }
    if ((doc.subPath ?? []).length > MAX_SUB_DEPTH) {
      push('deep-subpath', `子分类过深：${doc.title}`, { detail: doc.fileName, files: [doc.fileName] })
    }
    if ((doc.children ?? []).length > MAX_CHILDREN) {
      push('many-children', `子条目过多：${doc.title}`, { detail: doc.fileName, files: [doc.fileName] })
    }
  }
  // MOD-03/EX-01：把未确认的来源声明纳入优化候选队列，交给优化专家复核（不直接改 canon）。
  try {
    const declDir = handoff?.taskPath ? fsPort.dirname(String(handoff.taskPath)) : null
    const declFile = declDir ? fsPort.join(cwd, declDir, '声明意图.json') : null
    if (declFile && fsPort.existsSync(declFile)) {
      const ledger = JSON.parse(String(fsPort.readFileSync(declFile, 'utf8')))
      for (const item of ledger.items ?? []) {
        if (!item || !item.id) continue
        if (item.authority === 'confirmed' || item.status === 'rejected') continue
        if (!['proposal', 'question', 'rejection', 'supersession', 'protected_blank'].includes(String(item.intent ?? ''))) continue
        push('declaration-unconfirmed', `未确认声明：${item.intent}`, {
          detail: `${item.id} · ${item.path}${item.from ? `#${item.from}${item.to ? `-${item.to}` : ''}` : ''} · authority=${item.authority}${item.note ? ` · ${item.note}` : ''}`,
          sourceId: item.id,
          files: item.path ? [item.path] : [],
        })
      }
    }
  } catch { /* 声明台账不可读不阻断 prepare */ }
  // MOD-03 语义审计候选包（启发式）：正文里出现待定/探索性措辞时提示优化专家复核；不据此判定权威。
  try {
    const uncertainRe = /(也许|或许|可能|待定|暂定|尚未决定|还不确定|考虑让|TODO)/g
    for (const doc of scopedDocs) {
      let text = ''
      try { text = String(fsPort.readFileSync(fsPort.join(docsDirAbs, doc.fileName), 'utf8')) } catch { continue }
      const matched = [...new Set(text.match(uncertainRe) ?? [])]
      if (matched.length === 0) continue
      push('tentative-language', `待定/不确定表达：${doc.title}`, {
        detail: `启发式发现待定/探索性措辞（${matched.join('、')}）：请优化专家结合来源与上下文复核，不据此自动判定为已确认事实。`,
        files: [doc.fileName],
      })
    }
  } catch { /* 语义候选扫描失败不阻断 prepare */ }
  // MOD-03 语义审计候选包：有意留白/未收录保护（启发式找出条目自己声明的留白，不自动补完）。
  try {
    const blankRe = /(未收录|有意留白|暂不解释|不解释|留白保护|刻意留白)/
    for (const doc of scopedDocs) {
      let text = ''
      try { text = String(fsPort.readFileSync(fsPort.join(docsDirAbs, doc.fileName), 'utf8')) } catch { continue }
      const match = blankRe.exec(text)
      if (!match) continue
      push('protected-blank', `有意留白/未收录声明：${doc.title}`, {
        detail: `启发式发现条目含「${match[1]}」标记：优化专家应保护作者的有意留白/省略申报，不得将其误判为必须补完的缺口。`,
        files: [doc.fileName],
      })
    }
  } catch { /* 留白扫描失败不阻断 prepare */ }
  // MOD-03 语义审计候选包：数值/规则一致性候选（只抽取数值声明，供优化专家复核；不自动判冲突）。
  try {
    const numericRe = /([一-龥A-Za-z]{1,12})(?:的)?(?:寿命|年龄|上限|下限|数量|价格|税率|等级|速度|长度|重量|温度)?(?:为|是|=|:|：)?\s*(\d+(?:\.\d+)?)\s*(年|岁|米|千米|公里|公斤|千克|克|天|小时|分钟|秒|%|个|名|人|次|级|金币)/g
    for (const doc of scopedDocs) {
      let text = ''
      try { text = String(fsPort.readFileSync(fsPort.join(docsDirAbs, doc.fileName), 'utf8')) } catch { continue }
      const claims = []
      for (const match of text.matchAll(numericRe)) {
        const claim = `${match[1]}${match[2]}${match[3]}`
        if (!claims.includes(claim)) claims.push(claim)
        if (claims.length >= 8) break
      }
      if (claims.length === 0) continue
      push('numeric-claims', `数值/规则一致性复核：${doc.title}`, {
        detail: `启发式抽取数值声明：${claims.join('；')}。请优化专家复核是否存在数值/规则冲突；候选不代表已判定冲突。`,
        files: [doc.fileName],
      })
    }
  } catch { /* 数值抽取失败不阻断 prepare */ }
  // MOD-03 语义审计候选包：伏笔/回收与时间线声明（启发式候选，不判定事实）。
  try {
    const foreshadowRe = /(伏笔|回收|未回收|埋下|铺垫)/
    const timelineRe = /(@ts=\d{4}-\d{2}-\d{2}(?:[T ][0-9:.]+(?:Z|[+-][0-9:]+)?)?|\d{4}\s*年(?:\s*\d{1,2}\s*月)?)/
    for (const doc of scopedDocs) {
      let text = ''
      try { text = String(fsPort.readFileSync(fsPort.join(docsDirAbs, doc.fileName), 'utf8')) } catch { continue }
      const shadowMatch = foreshadowRe.exec(text)
      if (shadowMatch) {
        push('foreshadowing', `伏笔/回收线索复核：${doc.title}`, {
          detail: `启发式发现「${shadowMatch[1]}」线索：请优化专家复核伏笔是否需回收/解释；不自动补写或判定未回收。`,
          files: [doc.fileName],
        })
      }
      const timelineMatches = [...new Set(text.match(new RegExp(timelineRe.source, 'g')) ?? [])]
      if (timelineMatches.length > 0) {
        push('timeline-claims', `时间线声明复核：${doc.title}`, {
          detail: `启发式发现时间标记（${timelineMatches.slice(0, 6).join('、')}）：请优化专家复核时间线/时代一致性；候选不代表已判定冲突。`,
          files: [doc.fileName],
        })
      }
    }
  } catch { /* 伏笔/时间线扫描失败不阻断 prepare */ }
  // MOD-03 语义审计候选包：人物一致性与 TRPG 可运行性（启发式候选，不判定事实）。
  try {
    const characterRe = /(角色|人物|主角|配角|性格|动机|阵营|成长弧|说话风格)/
    const trpgRe = /(检[定查]|属性|技能|回合|骰子|骰|DC\s*\d+|HP|SAN|等级|先攻|规则)/
    for (const doc of scopedDocs) {
      let text = ''
      try { text = String(fsPort.readFileSync(fsPort.join(docsDirAbs, doc.fileName), 'utf8')) } catch { continue }
      const charMatch = characterRe.exec(text)
      if (charMatch) {
        push('character-consistency', `人物一致性复核：${doc.title}`, {
          detail: `启发式发现人物/角色线索（${charMatch[1]}）：请优化专家复核人物设定一致性、动机/阵营/认知是否有冲突；候选不代表已判定冲突。`,
          files: [doc.fileName],
        })
      }
      const trpgMatch = trpgRe.exec(text)
      if (trpgMatch) {
        push('trpg-runnability', `TRPG/规则可运行性复核：${doc.title}`, {
          detail: `启发式发现规则/跑团线索（${trpgMatch[1]}）：请优化专家复核是否有可执行规则或数值/依赖缺口；候选不代表已判定冲突。`,
          files: [doc.fileName],
        })
      }
    }
  } catch { /* 人物/TRPG 扫描失败不阻断 prepare */ }
  // P2 候选扩展：把 setting_graph 的硬错误与复核警告纳入优化候选队列（只提示复核，不改 canon）。
  try {
    const graphAudit = auditOptimizerGraph({ cwd, handoff, ports: { fs: fsPort, db: portOf('db') } })
    if (graphAudit && !graphAudit.skipped) {
      const seenGraph = new Set()
      for (const error of graphAudit.errors ?? []) {
        if (seenGraph.has(`e:${error}`)) continue
        seenGraph.add(`e:${error}`)
        push('graph-error', `图谱硬错误：${error}`, { detail: `setting_graph rev ${graphAudit.rev ?? '?'} · ${error}` })
      }
      for (const warning of graphAudit.warnings ?? []) {
        if (seenGraph.has(`w:${warning}`)) continue
        seenGraph.add(`w:${warning}`)
        push('graph-warning', `图谱复核提示：${warning}`, { detail: `setting_graph rev ${graphAudit.rev ?? '?'} · ${warning}；请优化专家复核，不据此自动改 canon。` })
      }
    }
  } catch { /* 图谱审计不可用不阻断 prepare */ }
  const scopeMode = impactSet.size > 0 && scopedDocs.length < allDocs.length ? 'incremental' : 'full'
  const curator = readCuratorWorkbook(cwd, handoff)
  const curatorFlags = []
  for (const flag of curator.data.flags ?? []) {
    if (!flag?.id) continue
    curatorFlags.push(flag.id)
    push('curator-flag', flag.title ?? `整理未决疑点 ${flag.id}`, {
      sourceId: flag.id,
      detail: flag.question ?? '',
      evidence: flag.evidence ?? [],
    })
  }
  const curatorSemanticAuditFindings = []
  const curatorAuditCategories = curator.data.semanticAudit?.categories && typeof curator.data.semanticAudit.categories === 'object' ? curator.data.semanticAudit.categories : {}
  for (const [category, entry] of Object.entries(curatorAuditCategories)) {
    if (!entry || !Array.isArray(entry.findings) || entry.findings.length === 0) continue
    for (const finding of entry.findings) {
      if (!finding || !finding.title) continue
      const sourceId = `${category}::${finding.id ?? finding.title}`
      curatorSemanticAuditFindings.push(sourceId)
      push('curator-semantic-audit', `整理语义审计：${finding.title}`, {
        sourceId,
        detail: `${semanticAuditCategoryLabel(category)} · ${finding.detail ?? ''}`,
        evidence: Array.isArray(finding.evidenceRefs) ? finding.evidenceRefs : [],
      })
    }
  }
  const curatorReport = handoff.curatorReportPath ? readCuratorFinalization(cwd, handoff.curatorReportPath, { expectedRunId: handoff.runId }) : null
  const canonDigest = docsTreeDigest(cwd, handoff.docsDir)
  if (curatorReport?.canonDigest && canonDigest && curatorReport.canonDigest !== canonDigest) {
    return {
      ok: false,
      blocked: true,
      code: 'OPTIMIZER_PREPARE_BLOCKED',
      errors: ['canon 文档在整理 finalize 后已变更，不能继续按旧整理结果启动优化'],
    }
  }
  const sourceIssues = Array.isArray(curatorReport?.sourceIssues) ? curatorReport.sourceIssues : []
  const sourceIssueIds = []
  for (let index = 0; index < sourceIssues.length; index += 1) {
    const issue = sourceIssues[index]
    if (!issue || typeof issue !== 'object') continue
    const sourceId = String(issue.id ?? `s${String(index + 1).padStart(3, '0')}`)
    sourceIssueIds.push(sourceId)
    push('source-issue', `源材料异常：${issue.kind ?? 'issue'}`, {
      sourceId,
      detail: `${issue.source ?? ''}#${issue.from ?? '?'}-${issue.to ?? '?'}: ${issue.note ?? ''}`,
    })
  }
  const scope = (scopedDocs).map((doc) => ({
    file: doc.fileName,
    title: doc.title,
    categoryId: doc.categoryId,
  }))
  const workbook = {
    version: 1,
    kind: OPTIMIZER_WORKBOOK_KIND,
    runId: handoff.runId ?? null,
    taskPath: handoff.taskPath ?? null,
    preparedAt: new Date().toISOString(),
    docsDir: handoff.docsDir,
    canonDigest,
    scope,
    scopeMode,
    impactFiles: [...impactSet],
    fullScopeCount: allDocs.length,
    candidates,
    curatorFlags,
    curatorSourceIssues: sourceIssueIds,
    curatorSemanticAuditFindings,
    semanticAudit: { version: 1, categories: {} },
    dispositions: {},
    coverage: {},
    finalized: null,
  }
  saveOptimizerWorkbook(cwd, handoff, workbook)
  return {
    ok: true,
    prepared: true,
    preparedAt: workbook.preparedAt,
    scope: scope.length,
    scopeMode,
    impactFiles: [...impactSet],
    fullScopeCount: allDocs.length,
    candidates: candidates.length,
    curatorFlags: curatorFlags.length,
    sourceIssues: sourceIssueIds.length,
    curatorSemanticAudit: curatorSemanticAuditFindings.length,
    workbookPath: handoff.optimizerWorkbookPath ?? optimizerWorkbookRelPath(handoff.taskPath, handoff.runId),
    candidateList: candidates.slice(0, 20).map((candidate) => ({ id: candidate.id, kind: candidate.kind, title: candidate.title })),
  }
}

/** 处置一个候选：confirmed（必须有当前台账条目）/ dismissed（写理由）/ needs-user（写理由）。 */
export function disposeOptimizerCandidate({ cwd, handoff, candidateId, status = '', reason = '', ledgerId = null } = {}) {
  const { data: workbook } = readOptimizerWorkbook(cwd, handoff)
  if (!workbook.preparedAt) throw new Error('优化工作簿尚未 prepare（先调用 wb_opt_prepare）')
  const candidate = workbook.candidates.find((item) => item.id === candidateId)
  if (!candidate) throw new Error(`没有这个候选 id：${candidateId}`)
  if (!OPTIMIZER_DISPOSITIONS.includes(status)) {
    throw new Error(`disposition status 不合法：${status}（可用：${OPTIMIZER_DISPOSITIONS.join(' / ')}）`)
  }
  const cleanReason = String(reason ?? '').trim()
  if (status !== 'confirmed' && !cleanReason) {
    throw new Error(`disposition ${status} 必须写 reason`)
  }
  let linked = null
  if (status === 'confirmed') {
    if (!ledgerId) throw new Error('confirmed 必须给 ledgerId（对应本轮已写入的台账条目）')
    linked = ledgerItemById(cwd, handoff, ledgerId)
    if (!linked) throw new Error(`台账里没有条目：${ledgerId}`)
    if (!ledgerItemIsCurrent(linked, handoff)) {
      throw new Error(`台账条目 ${ledgerId} 不是本轮（${handoff.runId ?? '无 runId'}）写入的`)
    }
  }
  workbook.dispositions[candidate.id] = {
    status,
    reason: cleanReason,
    ledgerId: status === 'confirmed' ? ledgerId : null,
    at: new Date().toISOString(),
  }
  saveOptimizerWorkbook(cwd, handoff, workbook)
  return {
    ok: true,
    candidateId: candidate.id,
    candidate: { id: candidate.id, kind: candidate.kind, title: candidate.title },
    disposition: workbook.dispositions[candidate.id],
  }
}

/** 审计覆盖账本：范围内每个条目都必须有处置（clean / flagged / deferred / out-of-scope）。 */
export function recordOptimizerCoverage({ cwd, handoff, file = '', status = '', reason = '', ledgerId = null } = {}) {
  const { data: workbook } = readOptimizerWorkbook(cwd, handoff)
  if (!workbook.preparedAt) throw new Error('优化工作簿尚未 prepare（先调用 wb_opt_prepare）')
  const entry = workbook.scope.find((item) => item.file === file || item.title === file)
  if (!entry) throw new Error(`审计范围里没有这个条目：${file}`)
  if (!OPTIMIZER_COVERAGE_STATUSES.includes(status)) {
    throw new Error(`coverage status 不合法：${status}（可用：${OPTIMIZER_COVERAGE_STATUSES.join(' / ')}）`)
  }
  const cleanReason = String(reason ?? '').trim()
  if ((status === 'deferred' || status === 'out-of-scope') && !cleanReason) {
    throw new Error(`coverage ${status} 必须写 reason`)
  }
  let linked = null
  if (status === 'flagged') {
    if (!ledgerId) throw new Error('coverage flagged 必须给 ledgerId')
    linked = ledgerItemById(cwd, handoff, ledgerId)
    if (!linked) throw new Error(`台账里没有条目：${ledgerId}`)
    if (!ledgerItemIsCurrent(linked, handoff)) {
      throw new Error(`台账条目 ${ledgerId} 不是本轮写入的`)
    }
  }
  workbook.coverage[entry.file] = {
    file: entry.file,
    title: entry.title,
    status,
    reason: cleanReason,
    ledgerId: status === 'flagged' ? ledgerId : null,
    at: new Date().toISOString(),
  }
  saveOptimizerWorkbook(cwd, handoff, workbook)
  return { ok: true, coverage: workbook.coverage[entry.file] }
}

/** 优化收尾门：候选处置、审计覆盖、证据核验、整理 flag 闭环、快照一致全部通过。 */
export function finalizeOptimizer({ cwd, handoff, ports } = {}) {
  const errors = []
  const snapshot = verifyHandoffSnapshot(cwd, handoff)
  if (!snapshot.ok) errors.push(...snapshot.issues)
  const { data: workbook } = readOptimizerWorkbook(cwd, handoff)
  const currentCanonDigest = docsTreeDigest(cwd, workbook.docsDir ?? handoff.docsDir)
  if (workbook.canonDigest && currentCanonDigest && workbook.canonDigest !== currentCanonDigest) {
    errors.push('canon 文档在优化期间已变更，请重新 prepare 并重新审计当前 scope')
  }
  if (!workbook.preparedAt) errors.push('优化工作簿尚未 prepare（先调用 wb_opt_prepare）')
  if ((workbook.scope?.length ?? 0) === 0) errors.push('审计范围为空：没有可优化的顶层条目')
  const ledger = readOptimizerLedger(cwd, handoff.ledgerPath)
  if (!ledger) errors.push('设定优化工作台账尚未写入')
  else if (!String(ledger.meta?.summary ?? '').trim()) errors.push('台账 meta.summary 为空（先调用 wb_opt_summary）')
  if (ledger) {
    if (!String(ledger.meta?.workFilter ?? '').trim()) errors.push('设定使用手册缺 workFilter（作品滤镜）')
    if (!String(ledger.meta?.emotionalTemperature ?? '').trim()) errors.push('设定使用手册缺 emotionalTemperature（感情温度）')
    const guideItems = Array.isArray(ledger.meta?.guides) ? ledger.meta.guides.map((g) => String(g ?? '').trim()).filter(Boolean) : []
    if (guideItems.length === 0) errors.push('设定使用手册缺 guides（创作指导）')
    if (ledger.meta?.manualStatus === 'confirmed') errors.push('优化专家不能写 manualStatus=confirmed（确认只能由用户/主理人确认后 apply）')
  }
  const runItems = (ledger?.items ?? []).filter((item) => ledgerItemIsCurrent(item, handoff))

  for (const candidate of workbook.candidates ?? []) {
    const disposition = workbook.dispositions?.[candidate.id]
    if (!disposition || !disposition.status) {
      errors.push(`候选未处置：${candidate.id} ${candidate.kind}「${candidate.title}」`)
      continue
    }
    if (!OPTIMIZER_DISPOSITIONS.includes(disposition.status)) {
      errors.push(`候选 ${candidate.id} 处置状态不合法：${disposition.status}`)
    } else if (disposition.status === 'confirmed') {
      const item = ledgerItemById(cwd, handoff, disposition.ledgerId)
      if (!item || !ledgerItemIsCurrent(item, handoff)) {
        errors.push(`候选 ${candidate.id} confirmed 的台账条目不存在或不是本轮：${disposition.ledgerId}`)
      }
    } else if (disposition.status === 'dismissed' || disposition.status === 'needs-user') {
      if (!String(disposition.reason ?? '').trim()) errors.push(`候选 ${candidate.id} 的 ${disposition.status} 缺 reason`)
    }
  }
  for (const entry of workbook.scope ?? []) {
    const record = workbook.coverage?.[entry.file]
    if (!record || !record.status) {
      errors.push(`审计范围未覆盖条目：${entry.file}（${entry.title}）`)
      continue
    }
    if (!OPTIMIZER_COVERAGE_STATUSES.includes(record.status)) {
      errors.push(`审计覆盖 ${entry.file} 状态不合法：${record.status}`)
    } else if (record.status === 'flagged') {
      const item = ledgerItemById(cwd, handoff, record.ledgerId)
      if (!item || !ledgerItemIsCurrent(item, handoff)) {
        errors.push(`审计覆盖 ${entry.file} flagged 的台账条目不存在或不是本轮：${record.ledgerId}`)
      }
    } else if ((record.status === 'deferred' || record.status === 'out-of-scope') && !String(record.reason ?? '').trim()) {
      errors.push(`审计覆盖 ${entry.file} 的 ${record.status} 缺 reason`)
    }
  }
  for (const item of runItems) {
    const min = OPTIMIZER_SINGLE_EVIDENCE_KINDS.has(String(item.kind ?? '').toLowerCase()) ? 1 : 2
    const checked = validateEvidenceRefs({
      cwd,
      handoff,
      refs: item.evidenceRefs,
      min,
      label: `台账 ${item.id} evidenceRefs`,
    })
    if (!checked.ok) errors.push(...checked.errors)
  }
  const curatorNow = readCuratorWorkbook(cwd, handoff)
  for (const flag of curatorNow.data.flags ?? []) {
    if (!flag?.id) continue
    const candidate = (workbook.candidates ?? []).find((item) => item.kind === 'curator-flag' && item.sourceId === flag.id)
    if (!candidate) errors.push(`整理未决 flag 未进入本轮候选队列：${flag.id}`)
    else if (!workbook.dispositions?.[candidate.id]) errors.push(`整理未决 flag 未闭环：${flag.id}`)
  }
  const curatorReport = handoff.curatorReportPath ? readCuratorFinalization(cwd, handoff.curatorReportPath, { expectedRunId: handoff.runId }) : null
  const sourceIssuesNow = Array.isArray(curatorReport?.sourceIssues) ? curatorReport.sourceIssues : []
  for (let index = 0; index < sourceIssuesNow.length; index += 1) {
    const issue = sourceIssuesNow[index]
    if (!issue || typeof issue !== 'object') continue
    const issueId = String(issue.id ?? `s${String(index + 1).padStart(3, '0')}`)
    const candidate = (workbook.candidates ?? []).find((item) => item.kind === 'source-issue' && item.sourceId === issueId)
    if (!candidate) errors.push(`源级异常未进入本轮候选队列：${issueId}`)
    else if (!workbook.dispositions?.[candidate.id]) errors.push(`源级异常未闭环：${issueId}`)
  }
  const curatorAuditCategoriesNow = curatorNow.data.semanticAudit?.categories && typeof curatorNow.data.semanticAudit.categories === 'object' ? curatorNow.data.semanticAudit.categories : {}
  for (const [category, entry] of Object.entries(curatorAuditCategoriesNow)) {
    for (const finding of Array.isArray(entry?.findings) ? entry.findings : []) {
      if (!finding || !finding.title) continue
      const sourceId = `${category}::${finding.id ?? finding.title}`
      const candidate = (workbook.candidates ?? []).find((item) => item.kind === 'curator-semantic-audit' && item.sourceId === sourceId)
      if (!candidate) errors.push(`整理语义审计发现未进入本轮候选队列：${sourceId}`)
      else if (!workbook.dispositions?.[candidate.id]) errors.push(`整理语义审计发现未闭环：${sourceId}`)
    }
  }
  errors.push(...validateStoredSemanticAudit({ cwd, handoff, workbook, categories: OPTIMIZER_SEMANTIC_AUDIT_CATEGORIES, requireReference: true, roleLabel: '优化专家' }))
  const graphAudit = auditOptimizerGraph({ cwd, handoff, ports })
  if (Array.isArray(graphAudit.errors) && graphAudit.errors.length > 0) {
    errors.push(...graphAudit.errors.map((message) => `图谱审计：${message}`))
  }

  if (errors.length > 0) {
    const unique = [...new Set(errors)]
    return {
      ok: false,
      blocked: true,
      code: 'OPTIMIZER_FINALIZE_BLOCKED',
      errors: unique.slice(0, 40),
      totalErrors: unique.length,
    }
  }
  const finalizedAt = new Date().toISOString()
  const semanticAudit = semanticAuditSummary(workbook.semanticAudit, OPTIMIZER_SEMANTIC_AUDIT_CATEGORIES)
  const semanticNeedsUser = Object.values(semanticAudit.categories).some((entry) => entry.status === 'uncertain')
  const finalizeDigest = sha256Hex(JSON.stringify({
    runId: handoff.runId ?? null,
    finalizedAt,
    candidates: workbook.candidates.length,
    scope: workbook.scope.length,
    ledgerItems: runItems.length,
    sourceIssues: sourceIssuesNow.length,
    semanticAudit,
    manualStatus: ledger?.meta?.manualStatus ?? 'proposed',
    graphAudit,
  }))
  const coverageCounts = (workbook.scope ?? []).reduce((acc, entry) => {
    const status = workbook.coverage?.[entry.file]?.status ?? 'missing'
    acc[status] = (acc[status] ?? 0) + 1
    return acc
  }, {})
  const dispositionCounts = (workbook.candidates ?? []).reduce((acc, candidate) => {
    const status = workbook.dispositions?.[candidate.id]?.status ?? 'missing'
    acc[status] = (acc[status] ?? 0) + 1
    return acc
  }, {})
  const completion = {
    run: 'completed',
    deterministicAudit: 'passed',
    contentAudit: 'expert-reviewed',
    semanticAudit: 'completed',
    semanticAuditBy: 'optimizer',
    userDecision: ((workbook.dispositions && Object.values(workbook.dispositions).some((item) => item?.status === 'needs-user')) || semanticNeedsUser) ? 'pending' : 'not-applicable',
    applied: false,
  }
  workbook.completion = completion
  workbook.finalized = { at: finalizedAt, digest: finalizeDigest, completion }
  saveOptimizerWorkbook(cwd, handoff, workbook)
  return {
    ok: true,
    finalized: true,
    finalizedAt,
    finalizeDigest,
    candidates: workbook.candidates.length,
    scope: workbook.scope.length,
    ledgerItems: runItems.length,
    curatorFlags: workbook.curatorFlags.length,
    curatorSemanticAudit: (workbook.curatorSemanticAuditFindings ?? []).length,
    sourceIssues: sourceIssuesNow.length,
    semanticAudit,
    manualStatus: ledger?.meta?.manualStatus ?? 'proposed',
    graphAudit,
    coverageCounts,
    dispositionCounts,
    completion,
  }
}

export function readOptimizerFinalization(cwd, handoff) {
  try {
    const { data } = readOptimizerWorkbook(cwd, handoff)
    return data?.finalized && typeof data.finalized.digest === 'string' ? data.finalized : null
  } catch {
    return null
  }
}

/** 2.2.2 冻结：completer 任务提示（独立补完角色；不授予 canon 写权限）。 */
export function buildCompleterTaskPrompt({ handoffPath, taskPath = '', runId = null, decisionRef = '', plan = '' } = {}) {
  return [
    '你是独立生成角色「世界书设定补完专家」（worldbook-completer）。',
    '父代理已获得用户明确确认与授权，才启动本次补完；未获得授权时不要假设授权，停下来报告。',
    `交接包：${handoffPath}`,
    taskPath ? `任务书：${taskPath}` : '',
    runId ? `runId：${runId}` : '',
    decisionRef ? `用户确认/裁决引用：${decisionRef}` : '',
    plan ? `父代理转达的已批准方向与边界：\n${plan}` : '',
    '',
    '工作边界：',
    '1. 只补用户明确批准的范围；先读交接包、canon、相关证据和用户裁决，不重做优化审计，不更改未批准设定。',
    '2. 当前只读 canon/来源；可以写草稿（wb_draft_write）或在后续单独授权的范围内创作；不要直接调用 wb_write / wb_move 写 canon。',
    '3. 不写 setting_graph、不写优化台账/手册、不生成/修改什么冲突提案；不要调用 wb_opt_*，不要调用 wb_expert_start 或任何子代理工具。',
    '4. 不直接手写 txt/db；如发现方向冲突、证据不足或需要扩大范围，停下说明并交回父代理/用户，不要擅自解释。',
    '5. 完成后用简短报告说明：批准范围、写入/修改的条目、引用证据、仍待用户确认的未决点。',
  ].filter(Boolean).join('\n')
}
