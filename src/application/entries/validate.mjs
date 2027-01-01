// 校验（施工 §7 `wb_validate`）：确定性半边 + 语义工单。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-core-validate
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

import { scanShortdocs, renderScanReport, validateShortdoc, MAX_CHILDREN, MAX_SUB_DEPTH, parseBody } from '../../domain/entries/index.mjs'
import { resolveOrThrow } from './resolve.mjs'
import { displayId } from './identity.mjs'
import { prepareForRead, scanDrift } from './reconcile.mjs'
import { wbError, CODES } from '../../kernel/index.mjs'
import { relPath } from '../workspace/index.mjs'
import { roleResolverFor, checkFidelity, describeGaps, omissionNote, assertTwoPhase } from '../sources/index.mjs'
import { auditWritingStyle } from '../../domain/entries/index.mjs'
import { CORE_RELATIONS, SYMMETRIC, planMentions } from '../graph/index.mjs'

function filePortOf(context) {
  const port = context?.ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  return port
}
function daoOf(context) {
  const dao = context?.ports?.db?.dao ?? null
  if (!dao) throw new Error('缺少数据库端口（context.ports.db.dao）。')
  return dao
}

function consistencyOf(context) {
  let scanned
  try {
    scanned = scanDrift(context)
  } catch (error) {
    return { supported: false, drift: 0, changed: [], missing: [], errors: [String(error?.message ?? error)], leftovers: [] }
  }
  const changed = (scanned.drift ?? []).map((item) => item.file)
  const missing = scanned.missing ?? []

  const leftovers = []
  try {
    const dir = filePortOf(context).dirname(context.paths.store)
    const base = filePortOf(context).basename(context.paths.store)
    if (filePortOf(context).exists(dir)) {
      for (const fileName of filePortOf(context).listNames(dir)) {
        if (fileName === base) continue
        if (fileName.startsWith(`${base}.bak-`)) leftovers.push(fileName)
        else if (fileName === '设定条目.v4.db' || fileName.endsWith('.v4.db')) leftovers.push(fileName)
      }
    }
  } catch {

  }
  return {
    supported: scanned.supported !== false,
    drift: changed.length + missing.length,
    changed,
    missing,
    errors: [],
    details: (scanned.drift ?? []).map((item) => `${item.file}（${item.reason ?? 'changed'}）`),
    leftovers,
  }
}

function crossGroupSameName(context) {
  const map = new Map()
  const rows = context?.ports?.workspace?.listGroupRowsV2?.(context, { includeArchived: true }) ?? []
  const fsPort = filePortOf(context)
  const dbPort = context.ports.db
  for (const row of rows) {
    let db = null
    let close = false
    try {
      if (row.gid === context.groupId && context.db) {
        db = context.db
      } else {
        const dirs = context.ports.fs.groupDirsV2({ repo: context.paths.repo, studio: context.paths.studio }, row)
        if (!fsPort.existsSync(dirs.store)) continue
        db = dbPort.openStoreCached({ file: dirs.store, readOnly: true })
        close = true
      }
      const entries = db
        .prepare("SELECT category_id, name FROM entries WHERE deleted_at IS NULL AND parent_sid IS NULL AND group_id IS NOT NULL GROUP BY category_id, name")
        .all()
      for (const item of entries) {
        const key = `${item.category_id}\u0001${item.name}`
        const hit = map.get(key) ?? { name: item.name, category: item.category_id, groups: [] }
        if (!hit.groups.includes(row.gid)) hit.groups.push(row.gid)
        map.set(key, hit)
      }
    } catch {
      /* 单组库不可读时不阻断其它组检查 */
    } finally {
      if (close) { try { db?.close?.() } catch { /* ignore */ } }
    }
  }
  return [...map.values()].filter((item) => item.groups.length > 1)
}
/**
 * 主语纪律检查（2026-12-04 用户裁决：一个条目文件只用一个主语，别名只服务检索与小说话境）。
 *
 * 两种病：
 *  ① 时间自己：条目名之外还拿别名当正文的第二种写法（同一段里「天使 / 炽天使 / Seraph」混用）；
 *  ② 写串了：正文里出现**别的条目**的名字/别名 —— 这种多半是两个实体挤进了一篇。
 * 都是 warning（不阻断导出），但会进 workOrder，让 agent 自己改。
 */
function subjectHealth(context) {
  const db = context.db
  const conflicts = []
  const workOrder = []
  if (!db) return { conflicts, workOrder }
  const groupId = context.groupId
  let entries = []
  try {
    entries = daoOf(context).listEntries(db, { groupId })
  } catch {
    return { conflicts, workOrder }
  }
  const aliasOwner = new Map()
  const aliasesBySid = new Map()
  for (const entry of entries) {
    let aliases = []
    try {
      aliases = daoOf(context).listAliases(db, { groupId, sid: entry.sid })
    } catch {
      aliases = []
    }
    aliasesBySid.set(entry.sid, aliases)
    for (const alias of aliases) aliasOwner.set(alias, entry.name)
  }
  if (aliasOwner.size === 0) return { conflicts, workOrder }

  const countOf = (text, needle) => {
    if (!text || !needle) return 0
    let hits = 0
    let from = 0
    for (;;) {
      const at = text.indexOf(needle, from)
      if (at < 0) return hits
      hits += 1
      from = at + needle.length
    }
  }

  // 直接读盘：不走 parse 结果 —— 结构有错（如缺「用户原文」）的条目也要能查主语纪律
  const files = []
  const walk = (dir) => {
    let list = []
    try {
      list = filePortOf(context).readdir(dir)
    } catch {
      return
    }
    for (const item of list) {
      const abs = filePortOf(context).join(dir, item.name)
      if (item.isDirectory()) walk(abs)
      else if (/\.txt$/i.test(item.name)) files.push(abs)
    }
  }
  walk(context.dirs.docs)

  for (const file of files) {
    let text = ''
    try {
      text = filePortOf(context).readText(file, 'utf8')
    } catch {
      continue
    }
    const titleLine = text.split(/\r?\n/).find((line) => /^#\s+/.test(line)) ?? ''
    const title = titleLine.replace(/^#\s+/, '').trim()
    if (!title) continue
    const body = text.replace(titleLine, '')
    if (!body.trim()) continue
    const entry = entries.find((item) => item.name === title) ?? null

    // ① 自己的别名混进正文
    if (entry) {
      for (const alias of aliasesBySid.get(entry.sid) ?? []) {
        const hits = countOf(body, alias)
        if (hits === 0) continue
        const declared = body.includes(`（别名：${alias}）`) || body.includes(`(别名：${alias})`)
        if (hits > 1 || !declared) {
          conflicts.push({
            code: 'ALIAS_IN_BODY',
            name: title,
            alias,
            file: filePortOf(context).basename(file),
            message: `「${title}」正文里用了自己的别名「${alias}」（${hits} 次）—— 正文只用一个主语，别名留给检索与对话语境`,
          })
          workOrder.push({ name: title, action: 'single-subject', detail: `把正文里的「${alias}」改回条目名；需要交代俗称就写一次「${title}（别名：${alias}）」` })
        }
      }
    }

    // ② 正文里出现别的条目的别名
    for (const [alias, owner] of aliasOwner) {
      if (owner === title) continue
      if (countOf(body, alias) === 0) continue
      conflicts.push({
        code: 'ALIAS_CROSS_BODY',
        name: title,
        alias,
        owner,
        file: filePortOf(context).basename(file),
        message: `「${title}」正文里出现「${alias}」—— 那是「${owner}」的别名，确认是不是写串了，或拆成两条设定`,
      })
      workOrder.push({ name: title, action: 'split-or-fix', detail: `「${alias}」属于「${owner}」：要么改成条目名，要么把这段拆到「${owner}」` })
    }
  }
  return { conflicts, workOrder }
}

function aliasHealth(context) {
  const db = context.db
  const conflicts = []
  const workOrder = []
  if (!db) return { conflicts, workOrder }
  for (const row of daoOf(context).aliasIssues(db, { groupId: context.groupId })) {
    if (!row.live_sid) {
      conflicts.push({ code: 'ALIAS_DANGLING', alias: row.alias, sid: row.sid, message: `别名「${row.alias}」指向的条目已不存在（软删或旧库）` })
      workOrder.push({ action: 'alias-cleanup', detail: `删掉悬空别名「${row.alias}」，或恢复它指向的条目` })
      continue
    }
    if (row.name_owner) {
      conflicts.push({ code: 'ALIAS_CONFLICT', alias: row.alias, name: row.entry_name, message: `别名「${row.alias}」与另一条条目的名字相同，按名定位会有歧义` })
      workOrder.push({ action: 'alias-rename', detail: `给「${row.entry_name}」的别名「${row.alias}」换一个叫法，或合并两条` })
    }
  }
  return { conflicts, workOrder }
}

function relationsHealth(context) {
  const db = context.db
  const conflicts = []
  const workOrder = []
  if (!db) return { conflicts, workOrder }
  const groupId = context.groupId

  const nameCache = new Map()
  const nameFor = (sid) => {
    if (nameCache.has(sid)) return nameCache.get(sid)
    const name = daoOf(context).getEntryBySid(db, sid)?.name ?? '（已不存在的条目）'
    nameCache.set(sid, name)
    return name
  }

  for (const row of daoOf(context).listDistinctCores(db, { groupId })) {
    const core = String(row.core ?? '')
    if (CORE_RELATIONS.includes(core)) continue
    conflicts.push({
      code: 'RELATION_ILLEGAL_CORE',
      core,
      count: Number(row.n ?? 0),
      message: `关系 core「${core || '(空)'}」不在 16 条合法关系里（${row.n} 条边）`,
    })
    workOrder.push({
      action: 'relink-relation',
      core,
      detail: `把这些边改成合法 core 或删掉；合法值：${CORE_RELATIONS.join(' / ')}`,
    })
  }

  const edges = daoOf(context).listRelations(db, { groupId, includeMention: false, limit: 5000 })
  const keyOf = (source, target, core) => `${source}\u0001${target}\u0001${core}`
  const present = new Set(edges.map((row) => keyOf(row.source_sid, row.target_sid, row.core)))
  const reported = new Set()
  for (const row of edges) {
    const from = nameFor(row.source_sid)
    if (row.source_sid === row.target_sid) {
      if (reported.has(`self\u0001${row.source_sid}\u0001${row.core}`)) continue
      reported.add(`self\u0001${row.source_sid}\u0001${row.core}`)
      conflicts.push({ code: 'RELATION_SELF_LOOP', name: from, core: row.core, message: `「${from}」自己连自己（${row.core}）` })
      workOrder.push({ action: 'unlink-relation', name: from, detail: `删掉这条自环（${row.core}）` })
      continue
    }
    if (SYMMETRIC.includes(row.core)) continue
    if (!present.has(keyOf(row.target_sid, row.source_sid, row.core))) continue

    const pair = [row.source_sid, row.target_sid].sort().join('\u0001')
    const dedupe = `${pair}\u0001${row.core}`
    if (reported.has(dedupe)) continue
    reported.add(dedupe)
    const to = nameFor(row.target_sid)
    conflicts.push({
      code: 'RELATION_CYCLE',
      name: from,
      other: to,
      core: row.core,
      message: `「${from}」与「${to}」互相指向（${row.core} 两个方向都有边），环里没有新信息`,
    })
    workOrder.push({ action: 'unlink-relation', name: from, detail: `「${from}」↔「${to}」的 ${row.core} 只留一条` })
  }

  for (const row of daoOf(context).danglingEdges(db)) {
    if (row.group_id !== groupId) continue
    const from = nameFor(row.source_sid)
    const to = nameFor(row.target_sid)
    conflicts.push({
      code: 'RELATION_DANGLING',
      name: from,
      other: to,
      core: row.core,
      message: `「${from}」→「${to}」的 ${row.core} 边端点已软删或不存在（死边）`,
    })
    workOrder.push({ action: 'unlink-relation', name: from, detail: `删掉指向「${to}」的死边（${row.core}）` })
  }

  try {
    const stored = Number(daoOf(context).countRelations(db, { groupId, core: 'mentions' }) ?? 0)
    const plan = planMentions(context)
    const expected = plan.edges.length
    if (stored !== expected) {
      conflicts.push({
        code: 'MENTIONS_STALE',
        stored,
        expected,
        skippedShortNames: plan.skippedShortNames,
        message: `提及边过期：库里 ${stored} 条，按盘上正文现算应为 ${expected} 条${plan.skippedShortNames > 0 ? `（另有 ${plan.skippedShortNames} 个单字名按规则跳过）` : ''}`,
      })
      workOrder.push({
        action: 'rebuild-mentions',
        detail: `正文改过但提及边没重算：跑 wb_graph{action:'rebuild-mentions'}（只重建本组 script 边，手写关系不受影响）`,
      })
    }
  } catch (error) {
    conflicts.push({ code: 'MENTIONS_UNCHECKED', message: `提及边没法核对：${String(error?.message ?? error)}` })
  }

  return { conflicts, workOrder }
}

function preflightCandidateBatch(context, { texts = [], strictness = 'normal' } = {}) {
  const resolver = roleResolverFor(context)
  const strict = strictness === 'strict'
  const items = []
  for (let i = 0; i < texts.length; i += 1) {
    const raw = texts[i] ?? {}
    const text = String(raw.text ?? '')
    const fallbackName = `其他｜其他｜候选-${i + 1}.txt`
    const fileName = String(raw.fileName ?? (raw.name ? `其他｜其他｜${raw.name}.txt` : fallbackName))
    const short = validateShortdoc({ text, fileName, resolver })
    const entryName = String(raw.name ?? (short.doc?.title ?? '')).trim()
    let phase = { mode: 'off', missing: [], checked: false, spans: 0 }
    try {
      phase = assertTwoPhase(context, { markdown: text, entryName })
    } catch (error) {
      phase = { mode: 'error', missing: [], checked: false, spans: 0, error: String(error?.message ?? error) }
    }
    const fidelity = checkFidelity(context, { markdown: text })
    const style = auditWritingStyle(text)
    const errors = [...(short.errors ?? [])]
    const warnings = [...(short.warnings ?? [])]
    if (phase?.error) errors.push(`两段式检查失败：${phase.error}`)
    for (const gap of phase?.missing ?? []) {
      const label = gap.from == null ? gap.path : `${gap.path}#${gap.from}-${gap.to}`
      errors.push(`NEEDS_DRAFT：引用缺少草稿覆盖 ${label}`)
    }
    if (fidelity?.checked && fidelity.missing?.length > 0) {
      const msg = `FIDELITY_GAP：${describeGaps(fidelity)}（覆盖率 ${(fidelity.ratio * 100).toFixed(0)}%）`
      if (!omissionNote(text) && fidelity.ratio < 0.6) errors.push(`FIDELITY_LOSS：${msg}`)
      else warnings.push(msg)
    }
    if (strict) {
      for (const issue of style.errors ?? []) errors.push(`STYLE_${issue.code}：L${issue.line} ${issue.message}`)
      for (const issue of style.warnings ?? []) warnings.push(`STYLE_${issue.code}：L${issue.line} ${issue.message}`)
    } else {
      // 非严格预检也返回 style 审计，但不把它混入结构错误。
      for (const issue of style.errors ?? []) warnings.push(`STYLE_${issue.code}：L${issue.line} ${issue.message}`)
    }
    if (!String(text).trim()) errors.push('候选正文为空')
    items.push({
      index: i + 1,
      fileName,
      name: entryName || null,
      ok: errors.length === 0,
      errors,
      warnings,
      style,
      twoPhase: { mode: phase?.mode ?? null, checked: Boolean(phase?.checked), missing: phase?.missing?.length ?? 0 },
      fidelity: fidelity?.checked ? { ratio: Number(Number(fidelity.ratio ?? 0).toFixed(3)), missing: fidelity.missing?.length ?? 0 } : null,
    })
  }
  return {
    scope: 'preflight',
    deterministic: { ok: items.every((x) => x.ok), candidates: items.length, passed: items.filter((x) => x.ok).length },
    items,
    errors: items.flatMap((x) => x.errors.map((message) => `${x.fileName}：${message}`)),
    warnings: items.flatMap((x) => x.warnings.map((message) => `${x.fileName}：${message}`)),
    workOrder: items.flatMap((x) => x.errors.map((detail) => ({ fileName: x.fileName, action: 'fix-candidate', detail }))),
  }
}

const QUALITY_LAYER_NAMES = ['dataContract', 'authenticity', 'structure', 'semanticAudit']
function qualityLayerOf(code) {
  const c = String(code ?? '')
  if (['FIDELITY_GAP', 'NO_OMISSION_NOTE', 'NO_SOURCE', 'NEEDS_DRAFT', 'SCAN_WARNING'].includes(c) || c.startsWith('DECLARATION_')) return 'authenticity'
  if (/^(RELATION|ALIAS|SUBJECT|DUPLICATE|CROSS_GROUP|GRAPH|STRUCTURE)/.test(c)) return 'structure'
  return 'dataContract'
}
/** B7：程序端可确定语义检查（具名数值属性的互斥取值；历史/条件口径降级为提示）。 */
export function deterministicSemanticChecks(texts = []) {
  const findings = []
  const reserved = new Set(['简介', '详情', '用户原文', '来源', 'AI补充', 'AI 补充', '未收录'])
  for (const item of Array.isArray(texts) ? texts : []) {
    const text = String(item?.text ?? '')
    let block = item?.name ?? ''
    const seen = new Map()
    const lines = text.split(/\r?\n/)
    for (let index = 0; index < lines.length; index += 1) {
      const line = String(lines[index] ?? '').trim()
      if (/^##\s+/.test(line)) { block = line.replace(/^##\s+/, '').trim(); continue }
      if (/^#\s+/.test(line)) { block = line.replace(/^#\s+/, '').trim(); continue }
      if (!line || line.startsWith('>') || line.startsWith('```')) continue
      const raw = line.replace(/^(简介|详情|用户原文|AI补充|AI 补充)[：:]\s*/, '')
      const match = raw.match(/^([\p{L}_][\p{L}\p{N}_·\-\s]{0,20})[：:]\s*(?:约|大约|约为)?\s*([-+]?\d+(?:\.\d+)?)\s*([%％])?\s*(?:点|级|米|公里|千米|千克|公斤|克|秒|分钟|小时|天|年|岁|倍|分|元|金币|人|次|个|条|张)?$/u)
      if (!match) continue
      const key = String(match[1] ?? '').trim()
      if (!key || reserved.has(key)) continue
      const unit = String(match[3] ?? '')
      const value = Number(match[2])
      if (!Number.isFinite(value)) continue
      const conditional = /(若|当|如果|条件|除非|只有|情形|情况下)/.test(raw) || /(若|当|如果|条件|除非|只有|情形|情况下)/.test(block)
      const historical = /(曾|曾经|原为|旧版|早期|以前|历史|最初|计划|预期|拟|版本[一二三四五六七八九十0-9]|第[一二三四五六七八九十0-9]+版)/.test(raw)
      const mapKey = block + '::' + key + '::' + unit
      const prev = seen.get(mapKey)
      if (!prev) { seen.set(mapKey, { key, value, line: index + 1, raw, conditional, historical }); continue }
      if (prev.value === value) continue
      const isHistorical = historical || prev.historical
      const isConditional = conditional || prev.conditional
      const code = isConditional ? 'SEMANTIC_CONDITION_DIFFERENCE' : 'SEMANTIC_NUMERIC_CONFLICT'
      findings.push({ code, name: item?.name ?? block, file: item?.file ?? null, key, unit: unit || null, block, values: [prev.value, value], lines: [prev.line, index + 1],
        severity: isHistorical || isConditional ? 'warning' : 'blocking', certainty: isHistorical || isConditional ? 'uncertain' : 'proven',
        message: isHistorical ? '「' + block + '」的数值属性「' + key + '」出现 ' + prev.value + ' 与 ' + value + '，可能为历史/版本差异，请确认口径。' : isConditional ? '「' + block + '」的数值属性「' + key + '」在条件语句下出现 ' + prev.value + ' 与 ' + value + '，可能是条件差异，请确认。' : '「' + block + '」的数值属性「' + key + '」出现互斥数值 ' + prev.value + ' 与 ' + value + '（未标历史/条件口径）。' },
      )
    }
  }
  return findings
}
/** MOD-03：把确定性校验结果按四层质量门归类；第 4 层语义审计留给专家，但确定性阻断/警告/不确定必须如实分层。 */
const BLOCKING_CONFLICT_CODES = new Set([
  'SCAN_ERROR', 'CANDIDATE_TEXT', 'DUPLICATE_NAME', 'CROSS_GROUP_DUPLICATE', 'ALIAS_CONFLICT', 'ALIAS_DANGLING',
  'RELATION_ILLEGAL_CORE', 'RELATION_DANGLING', 'DECLARATION_UNCONFIRMED', 'EMPTY_SUMMARY', 'EMPTY_DETAIL', 'UNCLASSIFIED',
])
const UNCERTAIN_CONFLICT_CODES = new Set(['MENTIONS_UNCHECKED', 'SCAN_WARNING'])
export function qualityLayersOf(conflicts = [], semanticChecks = []) {
  const layers = {
    dataContract: { status: 'passed', findings: [] },
    authenticity: { status: 'passed', findings: [] },
    structure: { status: 'passed', findings: [] },
    semanticAudit: { status: 'not-evaluated', findings: [], note: '语义审计（事实冲突、条件差异、叙事张力、必要缺口、平衡问题）由专家结合证据判断；wb_validate 的确定性语义检查只覆盖可机读的数值/条件冲突，不把无发现当成世界观绝对无误；专家结论见 wb_curate_audit / wb_opt_audit。' },
  }
  const counts = { blocked: 0, warning: 0, uncertain: 0 }
  for (const conflict of Array.isArray(conflicts) ? conflicts : []) {
    const code = conflict?.code ?? null
    const layer = qualityLayerOf(code)
    const target = layers[layer] ?? layers.dataContract
    const severity = BLOCKING_CONFLICT_CODES.has(code) ? 'blocking' : UNCERTAIN_CONFLICT_CODES.has(code) ? 'uncertain' : 'warning'
    counts[severity === 'blocking' ? 'blocked' : severity === 'uncertain' ? 'uncertain' : 'warning'] += 1
    target.findings.push({ code, name: conflict?.name ?? conflict?.entry ?? null, message: conflict?.message ?? null, severity })
    target.status = severity === 'blocking' ? 'blocked' : target.status === 'blocked' ? 'blocked' : severity === 'uncertain' ? (target.status === 'warning' ? 'warning' : 'uncertain') : 'warning'
  }
  for (const finding of Array.isArray(semanticChecks) ? semanticChecks : []) {
    const blocking = finding?.severity === 'blocking'
    const uncertain = finding?.certainty === 'uncertain'
    const severity = blocking ? 'blocking' : uncertain ? 'uncertain' : 'warning'
    counts[blocking ? 'blocked' : uncertain ? 'uncertain' : 'warning'] += 1
    layers.semanticAudit.findings.push({ code: finding?.code ?? 'SEMANTIC_CHECK', name: finding?.name ?? null, message: finding?.message ?? null, severity, certainty: finding?.certainty ?? null, key: finding?.key ?? null, values: finding?.values ?? null, lines: finding?.lines ?? null })
    const status = blocking ? 'blocked' : uncertain ? 'uncertain' : 'warning'
    layers.semanticAudit.status = layers.semanticAudit.status === 'blocked' || layers.semanticAudit.status === 'warning' ? layers.semanticAudit.status : status
  }
  const semanticOk = ['passed', 'not-evaluated'].includes(layers.semanticAudit.status)
  const passed = layers.dataContract.status === 'passed' && layers.authenticity.status === 'passed' && layers.structure.status === 'passed' && semanticOk
  return { layers, qualitySummary: { ...counts, passed, notEvaluated: ['semanticAudit'] } }
}
function loadDeclarationsForValidate(context) {
  try {
    const file = filePortOf(context).join(context.paths.logs, '声明意图.json')
    if (!filePortOf(context).existsSync?.(file)) {
      if (!filePortOf(context).exists(file)) return []
    }
    const parsed = JSON.parse(String(filePortOf(context).readFileSync(file, 'utf8') ?? ''))
    return Array.isArray(parsed?.items) ? parsed.items : []
  } catch { return [] }
}
const DECL_PROMPT_INTENTS = new Set(['proposal', 'question', 'rejection', 'supersession', 'protected_blank'])
export function declarationConflictsForText(context, text, title) {
  const declarations = loadDeclarationsForValidate(context).filter((item) => item && DECL_PROMPT_INTENTS.has(String(item.intent ?? '')) && item.authority !== 'confirmed' && item.status !== 'rejected')
  if (declarations.length === 0) return []
  const out = []
  const parsed = parseBody(String(text ?? ''), { fileName: 'validate-declarations.txt' })
  const sourceLines = String(parsed?.head?.sourceBlock ?? '').split('\n')
  for (const line of sourceLines) {
    const match = /([^\s#]+)#(\d+)(?:-(\d+))?/.exec(line)
    if (!match) continue
    const sourcePath = match[1].trim()
    const locFrom = Number(match[2])
    const locTo = match[3] ? Number(match[3]) : locFrom
    for (const item of declarations) {
      if (String(item.path ?? '').trim() !== sourcePath) continue
      const declFrom = Number.isInteger(Number(item.from)) && item.from !== null && item.from !== undefined ? Number(item.from) : 1
      const declTo = Number.isInteger(Number(item.to)) && item.to !== null && item.to !== undefined ? Number(item.to) : Number.MAX_SAFE_INTEGER
      if (locFrom > declTo || locTo < declFrom) continue
      out.push({
        code: 'DECLARATION_UNCONFIRMED',
        name: title ?? null,
        declarationId: item.id ?? null,
        declarationIntent: item.intent ?? null,
        declarationAuthority: item.authority ?? null,
        source: sourcePath,
        message: `条目引用了来源 ${sourcePath}#${locFrom}-${locTo}，其中存在未确认的声明 ${item.id}（intent=${item.intent}，authority=${item.authority}）：不得把待定/否定内容当作已确认事实；请用户确认或调整。`,
      })
    }
  }
  return out
}
export function validateWorldbook(context, { scope = 'chapter', sid = null, name = null, category = null, subPath = null, text = null, texts = null, strictness = 'normal', depth = 1 } = {}) {
  if (!['entry', 'chapter', 'impact'].includes(scope)) {
    throw wbError(CODES.INVALID_CONTENT, `scope 只能是 entry / chapter / impact，收到：${scope}`, { hint: 'entry 校验一条；chapter 校验整个组；impact 按图关系列出改稿影响范围。' })
  }
  if (!['normal', 'strict'].includes(strictness)) {
    throw wbError(CODES.INVALID_CONTENT, `strictness 只能是 normal / strict，收到：${strictness}`)
  }
  if (scope === 'entry' && Array.isArray(texts)) {
    return preflightCandidateBatch(context, { texts, strictness })
  }
  const strict = strictness === 'strict'

  const consistency = consistencyOf(context)
  const receiptWarnings = []
  const prepared = prepareForRead(context)
  for (const warning of prepared?.warnings ?? []) receiptWarnings.push(warning)
  if (consistency.drift > 0) {
    receiptWarnings.push({
      code: CODES.PARTIAL_SCOPE,
      message: `一致性未核对完：漂移 ${consistency.drift} 处（改动 ${consistency.changed.length} / 盘上缺 ${consistency.missing.length}），这次报的是「对账前」的范围。`,
      detail: consistency.details,
    })
  }
  if ((consistency.leftovers ?? []).length > 0) {
    receiptWarnings.push({
      code: CODES.PARTIAL_SCOPE,
      message: `工作区里还有未回收的旧库：${consistency.leftovers.join('、')} —— 看到的不一定是全部。`,
    })
  }

  if (scope === 'impact') {
    const db = context.db
    const dao = daoOf(context)
    const row = resolveOrThrow(context, { sid, name, category, subPath })
    const allEntries = dao.listEntries(db, { groupId: context.groupId, includeDeleted: false }) ?? []
    const nameBySid = new Map(allEntries.map((item) => [item.sid, item]))
    const relations = dao.listRelations(db, { groupId: context.groupId, sid: row.sid, limit: 500 })
    const maxDepth = Math.max(1, Math.min(3, Number.isInteger(Number(depth)) ? Number(depth) : 1))
    const affectedMap = new Map()
    const brokenRelations = []
    const queue = [{ sid: row.sid, hops: 0, via: [] }]
    const visited = new Set([row.sid])
    let scannedRelations = 0
    while (queue.length > 0) {
      const current = queue.shift()
      const rels = current.sid === row.sid ? relations : dao.listRelations(db, { groupId: context.groupId, sid: current.sid, limit: 500 })
      for (const rel of rels) {
        scannedRelations += 1
        const otherSid = rel.source_sid === current.sid ? rel.target_sid : rel.source_sid
        if (!otherSid || otherSid === current.sid) continue
        const other = nameBySid.get(otherSid)
        const hops = current.hops + 1
        if (!other || other.deleted_at) {
          if (hops === 1) brokenRelations.push({ from: current.sid, to: otherSid, core: rel.core, reason: '目标条目不存在或已删除' })
          continue
        }
        const symmetric = SYMMETRIC.includes(rel.core)
        const direction = symmetric ? 'both' : rel.source_sid === current.sid ? 'out' : 'in'
        const via = [...current.via, current.sid]
        if (!affectedMap.has(otherSid)) {
          affectedMap.set(otherSid, {
            sid: other.sid,
            displayId: displayId(other),
            name: other.name,
            category: other.category_id,
            file: other.file ?? null,
            direction,
            core: rel.core,
            label: rel.label ?? '',
            reason: rel.reason ?? '',
            origin: rel.origin ?? 'agent',
            confidence: Number(rel.confidence ?? 1),
            hops,
            via: via.map((sid) => nameBySid.get(sid)?.name ?? sid),
            required: hops === 1 && (rel.core === 'part-of' || rel.core === 'kind-of' || rel.core === 'instance-of' || rel.core === 'depends-on' || rel.core === 'used-for' || rel.core === 'capable-of'),
            why: hops === 1 ? `与改稿目标存在 ${rel.core}${rel.label ? `（${rel.label}）` : ''} 关系，建议复核是否受变更影响` : `经 ${hops} 跳关系间接影响（${via.map((sid) => nameBySid.get(sid)?.name ?? sid).join(' → ')} → ${other.name}），请按需复核`,
          })
        }
        if (hops < maxDepth && !visited.has(otherSid)) {
          visited.add(otherSid)
          queue.push({ sid: otherSid, hops, via })
        }
      }
    }
    const affected = [...affectedMap.values()]
    for (const item of allEntries ?? []) {
      if (item.category_id !== 'world' || item.sid === row.sid) continue
      if ((affectedMap.get(item.sid)?.hops ?? 99) > 1) continue
      // 全局规则依赖提示：world 条目是广域约束候选，不自动判影响，只进入复核范围。
    }
    const globalConstraints = allEntries.filter((item) => item.category_id === 'world' && item.sid !== row.sid).slice(0, 50).map((item) => ({ sid: item.sid, displayId: displayId(item), name: item.name, file: item.file ?? null, reason: 'world 全局规则/世界观条目，建议作为全局约束复核' }))
    affected.sort((a, b) => String(b.required) - String(a.required) || a.name.localeCompare(b.name, 'zh-CN'))
    const recentRevisions = typeof dao.listRevisions === 'function' ? dao.listRevisions(db, { entryKey: row.entry_key, limit: 2 }) : []
    const fieldLabel = { summary: '简介', detail: '详情', sourceBlock: '用户原文', aiBlock: 'AI 补充', omission: '未收录' }
    const changedFieldsBetween = (beforeText, afterText) => {
      if (beforeText == null || afterText == null) return []
      const parseHead = (text) => {
        const parsed = parseBody(String(text ?? ''), { fileName: 'impact-diff.txt' })
        return parsed?.ok ? parsed.head : null
      }
      const beforeHead = parseHead(beforeText)
      const afterHead = parseHead(afterText)
      if (!beforeHead || !afterHead) return ['content']
      const changed = []
      for (const [key, label] of Object.entries(fieldLabel)) {
        const left = String(beforeHead[key] ?? '').replace(/\s+$/u, '')
        const right = String(afterHead[key] ?? '').replace(/\s+$/u, '')
        if (left !== right) changed.push(label)
      }
      if (changed.length === 0 && String(beforeText).replace(/\s+$/u, '') !== String(afterText).replace(/\s+$/u, '')) changed.push('content')
      return changed
    }
    const latestRevision = recentRevisions[0] ?? null
    const latestChangedFields = latestRevision ? changedFieldsBetween(latestRevision.before, latestRevision.after) : []
    const lastChange = latestRevision ? {
      rev: Number(latestRevision.rev ?? 0),
      previousRev: recentRevisions[1] ? Number(recentRevisions[1].rev ?? 0) : null,
      action: latestRevision.action ?? null,
      field: latestRevision.field ?? (latestChangedFields.length === 1 ? latestChangedFields[0] : 'content'),
      changedFields: latestChangedFields,
      reason: latestRevision.reason ?? '',
      actor: latestRevision.actor ?? null,
      at: latestRevision.at ?? null,
      origin: latestRevision.origin ?? null,
      beforeChars: latestRevision.before == null ? null : String(latestRevision.before).length,
      afterChars: latestRevision.after == null ? null : String(latestRevision.after).length,
    } : null
    const changedField = lastChange?.field ?? null
    if (lastChange) {
      const classes = new Set()
      const action = String(lastChange.action ?? '').toLowerCase()
      if (['merge', 'move', 'rename'].includes(action)) classes.add('identity')
      if (['delete', 'remove', 'archive'].includes(action)) classes.add('deprecation')
      if ((lastChange.changedFields ?? []).length > 0) classes.add('text')
      const before = String(latestRevision?.before ?? '')
      const after = String(latestRevision?.after ?? '')
      const nums = (text) => [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0])
      if (nums(before).join(',') !== nums(after).join(',')) classes.add('numeric')
      if (/(若|当|除非|只有|如果|条件|情形)/.test(before + after)) classes.add('semantic')
      if (classes.size === 0) classes.add('text')
      lastChange.changeClasses = [...classes]
    }

    for (const item of affected) {
      item.priority = item.required ? 'high' : 'review'
      item.incrementalHint = lastChange
        ? `最近修订 rev ${lastChange.rev}（${lastChange.action ?? 'write'}，字段 ${(lastChange.changedFields ?? []).join('、') || changedField}）：请结合该变更复核本条`
        : '无修订记录：按当前图关系复核'
    }    const byCore = {}
    for (const item of affected) byCore[item.core] = (byCore[item.core] ?? 0) + 1
    const wideReview = row.category_id === 'world'
    const reviewScope = wideReview ? 'wide' : 'direct'
    const wideReviewReason = wideReview ? '目标属于 world（世界观/全局规则）分类：其变更可能影响依赖全局事实的其他条目，建议扩大复核范围（除直接邻接外按需检查相关规则与条目）。' : null
    const report = [
      `改稿影响分析：${row.name}（${displayId(row)}，rev ${row.current_rev}）`,
      `受影响对象：${affected.length} 个（扫描关系 ${scannedRelations} 条，depth=${maxDepth}，不含 mentions）；全局约束候选 ${globalConstraints.length} 个；断链 ${brokenRelations.length} 条`,
      wideReview ? `复核范围：${reviewScope}（${wideReviewReason}）` : `复核范围：${reviewScope}（仅直接邻接；语义影响仍需专家复核）`,
      lastChange ? `最近修订：rev ${lastChange.rev} · ${lastChange.action ?? 'write'} · 字段 ${changedField} · ${lastChange.reason}` : '最近修订：无修订记录',
      ...affected.map((item) => `- ${item.name}（${item.category}）：${item.core}${item.label ? ` · ${item.label}` : ''} · ${item.direction} · ${item.required ? '建议优先复核' : '需复核'}`),
      '边界：这里只列 setting_graph 的确定性直接邻接；语义冲突/事实废弃/数值一致性等仍需专家结合证据复核（语义层 not-evaluated）。',
    ].join('\n')
    const emptyLayers = qualityLayersOf([])
    return {
      scope: 'impact',
      ref: { sid: row.sid, displayId: displayId(row), name: row.name, file: relPath(context, context.dirs.docs + '/' + String(row.file).split(/[\\/]/).pop()) },
      deterministic: { ok: true, errors: 0, warnings: 0 },
      consistency,
      impact: {
        target: { sid: row.sid, displayId: displayId(row), name: row.name, category: row.category_id, rev: Number(row.current_rev ?? 0) },
        depth: maxDepth,
        affected,
        affectedCount: affected.length,
        globalConstraints,
        brokenRelations,
        incrementalScope: { target: row.sid, sids: affected.map((item) => item.sid), files: [...new Set(affected.map((item) => item.file).filter(Boolean))] },
        byCore,
        totalRelations: relations.length,
        relationsScanned: scannedRelations,
        basis: 'setting_graph manual relations (mentions excluded)',
        depthNote: maxDepth > 1 ? `多跳影响（depth=${maxDepth}）；间接影响需人工/专家复核` : '直接邻接影响（depth=1）；可用 depth 2/3 扩展多跳',
        reviewScope,
        wideReview,
        wideReviewReason,
        lastChange,
        note: '确定性直接邻接影响；语义影响需专家复核；未自动修改任何其他条目。',
      },
      ...emptyLayers,
      warnings: receiptWarnings,
      conflicts: [],
      workOrder: [],
      report,
    }
  }
  if (scope === 'entry') {
    const row = resolveOrThrow(context, { sid, name, category, subPath })
    const scan = scanShortdocs({ docsDir: context.dirs.docs, resolver: roleResolverFor(context), port: context.ports.fs })
    const targetFile = row.file

    const baseName = String(targetFile).split(/[\\/]/).pop() ?? targetFile
    const errors = scan.errors.filter((line) => String(line).includes(baseName))
    const warnings = scan.warnings.filter((line) => String(line).includes(baseName))
    const conflicts = []
    const workOrder = []
    for (const line of errors) {
      conflicts.push({ code: 'SCAN_ERROR', entry: row.name, message: line })
      workOrder.push({ entry: row.name, action: 'fix-structure', detail: line })
    }
    for (const line of warnings) {
      conflicts.push({ code: 'SCAN_WARNING', entry: row.name, message: line })
      if (strict) workOrder.push({ entry: row.name, action: 'review-warning', detail: line })
    }

    let candidate = null
    if (text !== null && text !== undefined) {
      const fileName = baseName
      const result = validateShortdoc({ text: String(text), resolver: roleResolverFor(context), fileName })
      candidate = { ok: result.ok, errors: result.errors ?? [], warnings: result.warnings ?? [] }
      for (const line of candidate.errors) {
        conflicts.push({ code: 'CANDIDATE_TEXT', entry: row.name, message: line })
        workOrder.push({ entry: row.name, action: 'fix-structure', detail: line })
      }
      for (const line of candidate.warnings) {
        conflicts.push({ code: 'CANDIDATE_WARNING', entry: row.name, message: line })
        if (strict) workOrder.push({ entry: row.name, action: 'review-warning', detail: line })
      }
    }
    let style = null
    try {
      const styleText = text !== null && text !== undefined
        ? String(text)
        : filePortOf(context).readText(filePortOf(context).join(context.dirs.docs, baseName), 'utf8')
      style = auditWritingStyle(styleText)
    } catch {
      style = auditWritingStyle(String(text ?? ''))
    }
    let declText = text !== null && text !== undefined ? String(text) : ''
    if (!declText) { try { declText = String(filePortOf(context).readText(filePortOf(context).join(context.dirs.docs, baseName), 'utf8')) } catch { declText = '' } }
    for (const conflict of declarationConflictsForText(context, declText, row.name)) {
      conflicts.push(conflict)
      workOrder.push({ entry: row.name, action: 'confirm-or-revise-declaration', detail: `未确认声明 ${conflict.declarationId}（${conflict.declarationIntent}）覆盖条目引用的来源区间` })
    }
    const semanticChecks = deterministicSemanticChecks([{ name: row.name, file: baseName, text: declText }])
    for (const check of semanticChecks) workOrder.push({ entry: row.name, action: check.severity === 'blocking' ? 'resolve-semantic-conflict' : 'review-semantic-difference', detail: check.message })
    return {
      scope,
      ref: { sid: row.sid, displayId: displayId(row), name: row.name, file: relPath(context, context.dirs.docs + '/' + baseName) },
      deterministic: { ok: errors.length === 0 && (candidate?.ok ?? true), errors: errors.length, warnings: warnings.length },
      consistency,
      candidate,
      style,
      warnings: receiptWarnings,
      conflicts,
      semanticChecks,
      workOrder,
      ...qualityLayersOf(conflicts, semanticChecks),
      report: renderScanReport({ counts: scan.counts, errors, warnings }),
    }
  }

  const scan = scanShortdocs({ docsDir: context.dirs.docs, resolver: roleResolverFor(context), port: context.ports.fs })
  const conflicts = []
  const workOrder = []
  for (const line of scan.errors) {
    conflicts.push({ code: 'SCAN_ERROR', message: line })
    workOrder.push({ action: 'fix-structure', detail: line })
  }
  for (const line of scan.warnings) {
    conflicts.push({ code: 'SCAN_WARNING', message: line })
    if (strict) workOrder.push({ action: 'review-warning', detail: line })
  }
  for (const dup of scan.duplicates ?? []) {
    conflicts.push({ code: 'DUPLICATE_NAME', name: dup.key, files: dup.files })
    workOrder.push({ action: 'merge-or-rename', name: dup.key, detail: `同名条目分散在：${dup.files.join('、')}` })
  }

  const crossGroup = crossGroupSameName(context)
  for (const item of crossGroup) {
    conflicts.push({ code: 'CROSS_GROUP_DUPLICATE', name: item.name, category: item.category, groups: item.groups })
    workOrder.push({
      name: item.name,
      action: 'merge-or-rename',
      detail: `这条设定在多个组里同名（${item.groups.join('、')}）：产物已按组各自落库，但交给别人或跨组比对时会混`,
    })
  }

  for (const doc of scan.docs ?? []) {
    if (!doc.summary) {
      conflicts.push({ code: 'EMPTY_SUMMARY', name: doc.title, file: doc.fileName })
      workOrder.push({ name: doc.title, action: 'fill-summary', detail: '「简介：」是空的' })
    }
    if (!doc.detail) {
      conflicts.push({ code: 'EMPTY_DETAIL', name: doc.title, file: doc.fileName })
      workOrder.push({ name: doc.title, action: 'fill-detail', detail: '「详情：」是空的' })
    }
    if ((doc.sources ?? []).length === 0) {
      conflicts.push({ code: 'NO_SOURCE', name: doc.title, file: doc.fileName })
      workOrder.push({ name: doc.title, action: 'add-locator', detail: '「用户原文：」里没有定位符（V8）：每条设定都要能指回来源' })
    }
    if ((doc.children ?? []).length > MAX_CHILDREN) {
      conflicts.push({ code: 'MANY_CHILDREN', name: doc.title, file: doc.fileName, count: doc.children.length })
      workOrder.push({ name: doc.title, action: 'confirm-scope', detail: `子条目 ${doc.children.length} 个（>${MAX_CHILDREN}）：确认是不是两个实体挤在一篇里` })
    }
    if ((doc.subPath ?? []).length > MAX_SUB_DEPTH) {
      conflicts.push({ code: 'DEEP_SUBPATH', name: doc.title, file: doc.fileName, count: doc.subPath.length })
      if (strict) workOrder.push({ name: doc.title, action: 'flatten-subpath', detail: `子分类 ${doc.subPath.length} 段（>${MAX_SUB_DEPTH}）` })
    }
    if (doc.categoryId === 'other') {
      conflicts.push({ code: 'UNCLASSIFIED', name: doc.title, file: doc.fileName })
      workOrder.push({ name: doc.title, action: 'classify', detail: '放在「其他」里：这是认知状态，不是类别' })
    }
  }

  for (const doc of scan.docs ?? []) {
    let declText = ''
    try { declText = String(filePortOf(context).readText(filePortOf(context).join(context.dirs.docs, doc.fileName), 'utf8')) } catch { continue }
    const declConflicts = declarationConflictsForText(context, declText, doc.title)
    for (const conflict of declConflicts) {
      conflicts.push(conflict)
      workOrder.push({ name: doc.title, action: 'confirm-or-revise-declaration', detail: `未确认声明 ${conflict.declarationId}（${conflict.declarationIntent}）覆盖了条目引用的来源区间：请用户确认声明或改写条目引用` })
    }
  }
  const graphHealth = relationsHealth(context)
  conflicts.push(...graphHealth.conflicts)
  workOrder.push(...graphHealth.workOrder)

  const aliasChecks = aliasHealth(context)
  conflicts.push(...aliasChecks.conflicts)
  workOrder.push(...aliasChecks.workOrder)

  const subjectChecks = subjectHealth(context)
  conflicts.push(...subjectChecks.conflicts)
  workOrder.push(...subjectChecks.workOrder)

  const fidelityTotal = { entries: 0, points: 0, missing: 0 }
  const style = { version: 1, errors: [], warnings: [] }
  const semanticTexts = []
  for (const doc of scan.docs ?? []) {
    let text = ''
    try {
      text = filePortOf(context).readText(filePortOf(context).join(context.dirs.docs, doc.fileName), 'utf8')
    } catch {
      continue
    }
    semanticTexts.push({ name: doc.title, file: doc.fileName, text })
    const styleResult = auditWritingStyle(text)
    for (const issue of styleResult.errors ?? []) style.errors.push({ ...issue, name: doc.title, file: doc.fileName })
    for (const issue of styleResult.warnings ?? []) style.warnings.push({ ...issue, name: doc.title, file: doc.fileName })
    const result = checkFidelity(context, { markdown: text })
    if (!result.checked) continue
    fidelityTotal.entries += 1
    fidelityTotal.points += result.points
    fidelityTotal.missing += result.missing.length
    if (result.missing.length === 0) continue
    conflicts.push({
      code: 'FIDELITY_GAP',
      name: doc.title,
      file: doc.fileName,
      ratio: Number(result.ratio.toFixed(3)),
      missing: result.missing.slice(0, 8),
    })
    if (!omissionNote(text)) conflicts.push({ code: 'NO_OMISSION_NOTE', name: doc.title, file: doc.fileName })
    workOrder.push({
      name: doc.title,
      action: 'restore-or-declare',
      detail: `原文有 ${result.missing.length} 个信息点没进正文：${describeGaps(result)}（覆盖率 ${(result.ratio * 100).toFixed(0)}%）。要么补回，要么加「未收录：…」写清删了什么`,
    })
  }

  const semanticChecks = deterministicSemanticChecks(semanticTexts)
  for (const check of semanticChecks) workOrder.push({ name: check.name, action: check.severity === 'blocking' ? 'resolve-semantic-conflict' : 'review-semantic-difference', detail: check.message })
  const deterministic = {
    ok: (scan.errors ?? []).length === 0 && !semanticChecks.some((check) => check.severity === 'blocking'),
    files: scan.counts.files,
    entries: scan.counts.entries,
    children: scan.counts.children,
    structural: scan.counts.structural,
    reference: scan.counts.reference,
    unclassified: scan.unclassified?.length ?? 0,
    duplicates: scan.duplicates?.length ?? 0,
    byCategory: scan.counts.byCategory,
  }
  return {
    scope,
    deterministic,
    consistency,
    fidelity: fidelityTotal,
    style,
    warnings: receiptWarnings,
    conflicts,
    semanticChecks,
    workOrder,
    ...qualityLayersOf(conflicts, semanticChecks),
    report: renderScanReport(scan),
  }
}
