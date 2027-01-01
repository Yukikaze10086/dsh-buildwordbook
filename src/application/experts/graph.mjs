// 优化专家的 setting_graph 读写层（2026-12-21）。
//
// 边界：
//   · 优化专家对 canon 只读；这里只写 setting_graph 载荷（proposed / observed）；
//   · 永远不写 confirmed：confirmed 只能由用户/主理人确认后的 apply/保障步骤落地；
//   · 框架、绑定、框架关系、标注都进入同一个 setting_graph payload，不另建 JSON 或表。
import { GRAPH_STATUSES, PROPOSAL_STATUSES } from '../../kernel/contracts/index.mjs'

function fsPortOf(ports) {
  const port = ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  return port
}
function hashPortOf(ports) {
  const port = ports?.hash
  if (!port?.sha1) throw new Error('缺少哈希端口（context.ports.hash）。')
  return port
}
function dbPortOf(ports) {
  const port = ports?.db
  if (!port?.openStoreCached) throw new Error('缺少数据库端口（context.ports.db）。')
  return port
}

function proposalStatus(status, fallback = 'proposed') {
  const value = String(status ?? fallback).trim().toLowerCase()
  if (value === 'confirmed') {
    throw new Error('优化专家不能把 setting_graph 写成 confirmed；confirmed 需用户/主理人确认后由 apply/保障步骤落地。')
  }
  if (!PROPOSAL_STATUSES.includes(value)) {
    throw new Error(`setting_graph 状态只能是 observed / proposed（优化专家不能写 confirmed），收到：${status}`)
  }
  return value
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

/** 从交接包的 docsDir/taskPath 推导组库路径（仅 V2：大肥鱼工作室/<组>/设定.db）。 */
export function settingGraphStorePath(cwd, handoff, fsPort) {
  if (!fsPort) throw new Error('settingGraphStorePath 需要文件端口。')
  const candidates = []
  if (handoff?.docsDir) {
    const docsAbs = fsPort.resolve(cwd, String(handoff.docsDir))
    const groupDir = fsPort.dirname(docsAbs)
    candidates.push(fsPort.join(groupDir, '设定.db'))
  }
  if (handoff?.taskPath) {
    const taskAbs = fsPort.resolve(cwd, String(handoff.taskPath))
    const dir = fsPort.dirname(taskAbs)
    if (fsPort.basename(dir) === '工作区') {
      candidates.push(fsPort.join(fsPort.dirname(dir), '设定.db'))
    }
  }
  const found = candidates.find((file) => file && fsPort.exists(file))
  if (!found) {
    throw new Error(
      `找不到组库（交接包 docsDir=${handoff?.docsDir ?? '(空)'}）。setting_graph 必须写入组工作库；先确认工作区已初始化且 schema >= v7。`,
    )
  }
  return found
}

function openGraph(cwd, handoff, reason, ports) {
  const dbPort = dbPortOf(ports)
  const db = dbPort.openStoreCached({ file: settingGraphStorePath(cwd, handoff, fsPortOf(ports)) })
  dbPort.ensureSettingGraph(db, { actor: 'optimizer-expert', reason })
  const current = dbPort.readSettingGraph(db)
  if (!current) throw new Error('setting_graph 初始化失败')
  return { db, current }
}

function writeGraph(db, payload, reason, ports) {
  return dbPortOf(ports).writeSettingGraph(db, payload, {
    actor: 'optimizer-expert',
    reason,
  })
}

function findFramework(payload, ref) {
  const raw = String(ref ?? '').trim()
  if (!raw) return null
  return (
    payload.nodes.find((node) => node?.kind === 'framework' && (node.id === raw || node.name === raw)) ?? null
  )
}

function frameworkIdFor(name, hashPort) {
  const slug = hashPort.sha1(String(name ?? '')).slice(0, 10)
  return `f-${slug}`
}

function graphReceipt(written, payload) {
  return {
    ok: true,
    rev: written.rev,
    digest: written.digest,
    nodes: payload.nodes.length,
    edges: payload.edges.length,
    tags: payload.tags.length,
    claims: Array.isArray(payload.claims) ? payload.claims.length : 0,
  }
}


/** 纯数据图谱健康检查：不写库，不把已确认数据当成错误；返回硬错误与警告。 */
export function auditGraphPayload(payload = {}) {
  const errors = []
  const warnings = []
  const nodes = Array.isArray(payload.nodes) ? payload.nodes : []
  const edges = Array.isArray(payload.edges) ? payload.edges : []
  const tags = Array.isArray(payload.tags) ? payload.tags : []
  const claims = Array.isArray(payload.claims) ? payload.claims : []
  const nodeIds = new Set()
  for (const node of nodes) {
    if (!node?.id) errors.push('节点缺少 id')
    else if (nodeIds.has(node.id)) errors.push(`节点 id 重复：${node.id}`)
    else nodeIds.add(node.id)
    if (!node?.kind) errors.push(`节点 ${node?.id ?? '(无 id)'} 缺少 kind`)
    if (node?.status && !GRAPH_STATUSES.includes(node.status)) errors.push(`节点 ${node.id} status 不合法：${node.status}`)
  }
  const edgeIds = new Set()
  for (const edge of edges) {
    if (!edge?.id) errors.push('边缺少 id')
    else if (edgeIds.has(edge.id)) errors.push(`边 id 重复：${edge.id}`)
    else edgeIds.add(edge.id)
    if (!edge?.from || !edge?.to) errors.push(`边 ${edge?.id ?? '(无 id)'} 缺少 from/to`)
    else if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) errors.push(`边 ${edge.id} 端点不存在：${edge.from} → ${edge.to}`)
    if (edge?.kind === 'framework-relation' && edge.from === edge.to) errors.push(`框架关系自己连自己：${edge.id}`)
    if (edge?.status && !GRAPH_STATUSES.includes(edge.status)) errors.push(`边 ${edge.id} status 不合法：${edge.status}`)
    if (['framework-binding', 'framework-relation'].includes(edge?.kind) && !(Array.isArray(edge.evidenceRefs) && edge.evidenceRefs.length > 0)) {
      warnings.push(`结构断言缺少 evidenceRefs：${edge.id}`)
    }
    if (edge?.contested) warnings.push(`结构断言仍有未决争议：${edge.id}`)
    if (edge?.needsReview) warnings.push(`结构断言待复核：${edge.id}`)
  }
  const tagIds = new Set()
  for (const tag of tags) {
    if (!tag?.id) errors.push('标签缺少 id')
    else if (tagIds.has(tag.id)) errors.push(`标签 id 重复：${tag.id}`)
    else tagIds.add(tag.id)
    if (!tag?.target) errors.push(`标签 ${tag?.id ?? '(无 id)'} 缺少 target`)
    else if (!nodeIds.has(tag.target) && !edgeIds.has(tag.target) && !claims.some((claim) => claim?.id === tag.target)) {
      errors.push(`标签 ${tag.id} target 不存在：${tag.target}`)
    }
    if (tag?.status && !GRAPH_STATUSES.includes(tag.status)) errors.push(`标签 ${tag.id} status 不合法：${tag.status}`)
    if (!(Array.isArray(tag.evidenceRefs) && tag.evidenceRefs.length > 0)) warnings.push(`标签缺少 evidenceRefs：${tag.id}`)
    if (tag?.contested) warnings.push(`标签仍有未决争议：${tag.id}`)
    if (tag?.needsReview) warnings.push(`标签待复核：${tag.id}`)
  }
  const claimIds = new Set()
  for (const claim of claims) {
    if (!claim?.id) errors.push('claim 缺少 id')
    else if (claimIds.has(claim.id)) errors.push(`claim id 重复：${claim.id}`)
    else claimIds.add(claim.id)
    if (!claim?.subject) errors.push(`claim ${claim?.id ?? '(无 id)'} 缺少 subject`)
    else if (!nodeIds.has(claim.subject)) errors.push(`claim ${claim.id} subject 不存在：${claim.subject}`)
    if (!String(claim?.predicate ?? '').trim()) errors.push(`claim ${claim?.id ?? '(无 id)'} 缺少 predicate`)
    if (claim?.status && !GRAPH_STATUSES.includes(claim.status)) errors.push(`claim ${claim.id} status 不合法：${claim.status}`)
    if (!(Array.isArray(claim.evidenceRefs) && claim.evidenceRefs.length > 0)) warnings.push(`claim 缺少 evidenceRefs：${claim.id}`)
    if (claim?.contested) warnings.push(`claim 仍有未决争议：${claim.id}`)
    if (claim?.needsReview) warnings.push(`claim 待复核：${claim.id}`)
  }
  const frameworks = nodes.filter((node) => node?.kind === 'framework')
  for (const framework of frameworks) {
    const linked = edges.some((edge) => edge?.from === framework.id || edge?.to === framework.id) || tags.some((tag) => tag?.target === framework.id)
    if (!linked) warnings.push(`孤立框架（没有绑定/关系/标签）：${framework.id}`)
  }
  const unboundSettings = nodes.filter((node) => node?.kind === 'setting' && !edges.some((edge) => edge?.kind === 'framework-binding' && edge.from === node.id)).length
  return {
    ok: errors.length === 0,
    errors: [...new Set(errors)],
    warnings: [...new Set(warnings)],
    counts: {
      nodes: nodes.length,
      edges: edges.length,
      tags: tags.length,
      claims: claims.length,
      frameworks: frameworks.length,
      unboundSettings,
    },
  }
}

/** finalize 用的图谱审计：没有组库/尚无图谱时不阻断（测试/独立优化可用），有图谱时报告硬错误。 */
export function auditOptimizerGraph({ cwd, handoff, ports } = {}) {
  const fsPort = fsPortOf(ports)
  const dbPort = dbPortOf(ports)
  let storePath
  try {
    storePath = settingGraphStorePath(cwd, handoff, fsPort)
  } catch {
    return { ok: true, skipped: 'group-store-not-found', errors: [], warnings: [], counts: null }
  }
  if (!fsPort.exists(storePath)) return { ok: true, skipped: 'group-store-not-found', errors: [], warnings: [], counts: null }
  const db = dbPort.openStoreCached({ file: storePath })
  const current = dbPort.readSettingGraph(db)
  if (!current) return { ok: true, skipped: 'setting-graph-empty', errors: [], warnings: [], counts: null }
  const audit = auditGraphPayload(current.payload)
  return { ...audit, rev: current.rev, digest: current.digest }
}

export function readOptimizerGraph({ cwd, handoff, action = 'summary', ports } = {}) {
  const dbPort = dbPortOf(ports)
  const { db, current } = openGraph(cwd, handoff, 'wb_opt_graph read', ports)
  if (String(action).toLowerCase() === 'health') {
    return {
      ok: true,
      action: 'health',
      rev: current.rev,
      digest: current.digest,
      summary: dbPort.settingGraphSummary(db),
      health: auditGraphPayload(current.payload),
    }
  }
  if (String(action).toLowerCase() === 'read') {
    return {
      ok: true,
      action: 'read',
      rev: current.rev,
      digest: current.digest,
      summary: dbPort.settingGraphSummary(db),
      payload: current.payload,
    }
  }
  return {
    ok: true,
    action: 'summary',
    rev: current.rev,
    digest: current.digest,
    summary: dbPort.settingGraphSummary(db),
  }
}

export function proposeClaim({
  ports,
  cwd,
  handoff,
  claimId = null,
  subject = '',
  predicate = '',
  value = '',
  scope = undefined,
  perspective = undefined,
  evidenceRefs = [],
  sourceKeys = [],
  note = '',
  status = 'proposed',
  contested = false,
  needsReview = false,
} = {}) {
  const { db, current } = openGraph(cwd, handoff, 'wb_opt_claim', ports)
  const payload = clone(current.payload)
  if (!Array.isArray(payload.claims)) payload.claims = []
  const statusValue = proposalStatus(status)
  let subjectId = String(subject ?? '').trim()
  if (subjectId && !payload.nodes.some((node) => node?.id === subjectId)) {
    const bySid = payload.nodes.find((node) => node?.kind === 'setting' && (node.sid === subjectId || node.id === `sid:${subjectId}`))
    if (bySid) subjectId = bySid.id
  }
  if (!subjectId || !payload.nodes.some((node) => node?.id === subjectId)) {
    throw new Error(`wb_opt_claim 的 subject 不存在：${subject || '(空)'}（需 setting/framework 节点 id 或条目 sid）`)
  }
  const cleanPredicate = String(predicate ?? '').trim()
  if (!cleanPredicate) throw new Error('wb_opt_claim 需要 predicate（开放谓词）')
  const cleanValue = typeof value === 'string' ? value : JSON.stringify(value ?? '')
  if (!String(cleanValue ?? '').trim()) throw new Error('wb_opt_claim 需要 value')
  const id = String(claimId ?? '').trim() || `claim:${hashPortOf(ports).sha1(`${subjectId}|${cleanPredicate}|${cleanValue}`).slice(0, 10)}`
  let claim = payload.claims.find((item) => item?.id === id)
  if (!claim) {
    claim = {
      id,
      subject: subjectId,
      predicate: cleanPredicate,
      value: cleanValue,
      scope: scope ?? null,
      perspective: perspective ?? null,
      evidenceRefs: Array.isArray(evidenceRefs) ? evidenceRefs : [],
      sourceKeys: Array.isArray(sourceKeys) ? sourceKeys : [],
      status: statusValue,
      contested: Boolean(contested),
      needsReview: Boolean(needsReview),
      note: String(note ?? ''),
    }
    payload.claims.push(claim)
  } else {
    claim.subject = subjectId
    claim.predicate = cleanPredicate
    claim.value = cleanValue
    if (scope !== undefined) claim.scope = scope
    if (perspective !== undefined) claim.perspective = perspective
    if (Array.isArray(evidenceRefs)) claim.evidenceRefs = evidenceRefs
    if (Array.isArray(sourceKeys)) claim.sourceKeys = sourceKeys
    claim.note = String(note ?? claim.note ?? '')
    claim.status = statusValue
    claim.contested = Boolean(contested)
    claim.needsReview = Boolean(needsReview)
  }
  const written = writeGraph(db, payload, `wb_opt_claim ${id}`, ports)
  return { ...graphReceipt(written, payload), claim }
}

export function proposeFramework({
  ports,
  cwd,
  handoff,
  frameworkId = null,
  name = '',
  facets = undefined,
  scope = undefined,
  note = undefined,
  status = 'proposed',
} = {}) {
  const { db, current } = openGraph(cwd, handoff, 'wb_opt_framework', ports)
  const payload = clone(current.payload)
  const statusValue = proposalStatus(status)
  const cleanName = String(name ?? '').trim()
  let id = String(frameworkId ?? '').trim()
  if (!id) {
    if (!cleanName) throw new Error('新建框架必须给 name（或给已有 frameworkId 做更新）')
    id = frameworkIdFor(cleanName, hashPortOf(ports))
  }
  let node = payload.nodes.find((item) => item?.id === id)
  if (node && node.kind !== 'framework') throw new Error(`节点 ${id} 已存在且不是 framework`)
  if (!node) {
    if (!cleanName) throw new Error(`新建框架 ${id} 必须给 name`)
    node = { id, kind: 'framework', name: cleanName, facets: {}, scope: null, status: statusValue, note: '' }
    payload.nodes.push(node)
  } else {
    if (cleanName) node.name = cleanName
    if (note !== undefined) node.note = String(note ?? '')
  }
  if (facets !== undefined) {
    if (!isPlainObject(facets)) throw new Error('facets 必须是开放对象（key → string / string[] 等）')
    node.facets = { ...(isPlainObject(node.facets) ? node.facets : {}), ...facets }
  }
  if (scope !== undefined) node.scope = scope
  if (note !== undefined) node.note = String(note ?? '')
  node.status = statusValue
  const written = writeGraph(db, payload, `wb_opt_framework ${id}`, ports)
  return { ...graphReceipt(written, payload), framework: node }
}

export function proposeFrameworkBinding({
  ports,
  cwd,
  handoff,
  entrySid = '',
  frameworkId = null,
  framework = null,
  mode = 'applies',
  scope = undefined,
  perspective = undefined,
  confidence = undefined,
  note = '',
  status = 'proposed',
} = {}) {
  const { db, current } = openGraph(cwd, handoff, 'wb_opt_bind', ports)
  const payload = clone(current.payload)
  const statusValue = proposalStatus(status)
  const sid = String(entrySid ?? '').replace(/^sid:/, '').trim()
  if (!sid) throw new Error('wb_opt_bind 需要 entrySid（设定条目的稳定 sid）')
  const node = payload.nodes.find((item) => item?.kind === 'setting' && (item.sid === sid || item.id === `sid:${sid}`))
  if (!node) throw new Error(`setting_graph 里没有条目 sid：${sid}（先让条目进入图谱/索引）`)
  const frame = findFramework(payload, frameworkId ?? framework)
  if (!frame) throw new Error(`没有这个框架：${frameworkId ?? framework ?? '(空)'}（先 wb_opt_framework）`)
  const cleanMode = String(mode ?? 'applies').trim() || 'applies'
  const id = `bind:${sid}:${frame.id}:${cleanMode}`
  let edge = payload.edges.find((item) => item?.id === id)
  if (!edge) {
    edge = {
      id,
      kind: 'framework-binding',
      from: `sid:${sid}`,
      to: frame.id,
      groupId: node.groupId ?? null,
      mode: cleanMode,
      scope: scope ?? null,
      perspective: perspective ?? null,
      confidence: confidence ?? null,
      status: statusValue,
      note: String(note ?? ''),
    }
    payload.edges.push(edge)
  } else {
    if (scope !== undefined) edge.scope = scope
    if (perspective !== undefined) edge.perspective = perspective
    if (confidence !== undefined) edge.confidence = confidence
    edge.note = String(note ?? edge.note ?? '')
    edge.status = statusValue
  }
  const written = writeGraph(db, payload, `wb_opt_bind ${sid} -> ${frame.id}`, ports)
  return { ...graphReceipt(written, payload), binding: edge }
}

export function proposeFrameworkRelation({
  ports,
  cwd,
  handoff,
  from = '',
  to = '',
  kind = '',
  relation = null,
  direction = 'bidirectional',
  scope = undefined,
  perspective = undefined,
  confidence = undefined,
  evidence = [],
  note = '',
  status = 'proposed',
} = {}) {
  const { db, current } = openGraph(cwd, handoff, 'wb_opt_relation', ports)
  const payload = clone(current.payload)
  const statusValue = proposalStatus(status)
  const fromFrame = findFramework(payload, from)
  const toFrame = findFramework(payload, to)
  if (!fromFrame || !toFrame) throw new Error(`框架关系端点不存在：${from || '(空)'} → ${to || '(空)'}`)
  if (fromFrame.id === toFrame.id) throw new Error('框架关系不能自己连自己')
  const cleanKind = String(relation ?? kind ?? '').trim()
  if (!cleanKind) throw new Error('wb_opt_relation 需要 kind（开放关系词）')
  const id = `frel:${fromFrame.id}:${toFrame.id}:${cleanKind}`
  let edge = payload.edges.find((item) => item?.id === id)
  if (!edge) {
    edge = {
      id,
      kind: 'framework-relation',
      from: fromFrame.id,
      to: toFrame.id,
      relation: cleanKind,
      direction: String(direction ?? 'bidirectional'),
      scope: scope ?? null,
      perspective: perspective ?? null,
      confidence: confidence ?? null,
      status: statusValue,
      evidence: Array.isArray(evidence) ? evidence : [],
      note: String(note ?? ''),
    }
    payload.edges.push(edge)
  } else {
    if (scope !== undefined) edge.scope = scope
    if (perspective !== undefined) edge.perspective = perspective
    if (confidence !== undefined) edge.confidence = confidence
    if (Array.isArray(evidence)) edge.evidence = evidence
    edge.direction = String(direction ?? edge.direction ?? 'bidirectional')
    edge.note = String(note ?? edge.note ?? '')
    edge.status = statusValue
  }
  const written = writeGraph(db, payload, `wb_opt_relation ${fromFrame.id} -> ${toFrame.id} ${cleanKind}`, ports)
  return { ...graphReceipt(written, payload), relation: edge }
}

export function proposeGraphTag({
  ports,
  cwd,
  handoff,
  target = '',
  kind = '',
  status = 'proposed',
  note = '',
  evidence = [],
} = {}) {
  const { db, current } = openGraph(cwd, handoff, 'wb_opt_tag', ports)
  const payload = clone(current.payload)
  const statusValue = proposalStatus(status)
  const cleanKind = String(kind ?? '').trim()
  if (!cleanKind) throw new Error('wb_opt_tag 需要 kind（如 conflict / structural-tension / framework-uncertain / protected-blank）')
  const rawTarget = String(target ?? '').trim()
  if (!rawTarget) throw new Error('wb_opt_tag 需要 target（节点/边 id，或条目 sid/框架名）')
  let targetId = null
  if (payload.nodes.some((item) => item?.id === rawTarget)) targetId = rawTarget
  else if (payload.nodes.some((item) => item?.kind === 'setting' && (item.sid === rawTarget || item.id === `sid:${rawTarget}`))) {
    targetId = `sid:${rawTarget.replace(/^sid:/, '')}`
  } else if (payload.edges.some((item) => item?.id === rawTarget)) targetId = rawTarget
  else if ((payload.claims ?? []).some((item) => item?.id === rawTarget)) targetId = rawTarget
  else {
    const frame = findFramework(payload, rawTarget)
    if (frame) targetId = frame.id
  }
  if (!targetId) throw new Error(`找不到 tag target：${rawTarget}（节点/边 id、条目 sid 或框架名）`)
  const id = `tag:${targetId}:${cleanKind}`
  let tag = payload.tags.find((item) => item?.id === id)
  if (!tag) {
    tag = {
      id,
      target: targetId,
      kind: cleanKind,
      status: statusValue,
      note: String(note ?? ''),
      evidence: Array.isArray(evidence) ? evidence : [],
    }
    payload.tags.push(tag)
  } else {
    if (note !== undefined) tag.note = String(note ?? '')
    if (Array.isArray(evidence)) tag.evidence = evidence
    tag.status = statusValue
  }
  const written = writeGraph(db, payload, `wb_opt_tag ${targetId} ${cleanKind}`, ports)
  return { ...graphReceipt(written, payload), tag }
}
