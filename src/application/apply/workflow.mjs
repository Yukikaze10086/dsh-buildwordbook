// 受控 apply（2026-12-26）：用户裁决后的整批写回。
//
// 边界：只写已裁决且带 applyOptions 的 page_entry / 已有 entry；不写未裁决条目，
// 不自动生成 patch；基座写入复用 commitEntry 的锁/票/baseRev/审计。
// grant 是一次性的，由插件控制面数据库保存；批次失败整批回滚。

import { CODES, wbError } from '../../kernel/index.mjs'
import { portOf } from '../../ports/index.mjs'
import { baseSnapshotDigest, enhancementRootOf, pageDraftPaths, validatePageData } from '../pages/index.mjs'
import { outlineOf } from '../../domain/entries/index.mjs'
import { buildApplyPlan } from './adjudication.mjs'
import { syncOptimizerCompletion } from '../experts/index.mjs'
import { createApplyJournal, finishApplyJournal, updateApplyJournalTarget } from './recovery.mjs'
const pluginDb = portOf('pluginDb')
const {
  closePluginDb,
  completeApplyBatch,
  createApplyGrant,
  ensureWorkspace,
  finishApplyBatch,
  getApplyGrant,
  openPluginDb,
  startApplyBatch,
} = pluginDb
import { pluginDataDir } from '../../domain/runtime/index.mjs'

const PAGE_OPS = new Set(['set_content', 'set_visibility', 'set_title'])
const ENTRY_OPS = new Set(['replace_content', 'append_section'])
const APPLY_TTL_MS = 10 * 60 * 1000

function nowIso(value = null) {
  return new Date(value ?? Date.now()).toISOString()
}

function fsPortOf(context) {
  const port = context?.ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  return port
}
function hashPortOf(context) {
  const port = context?.ports?.hash
  if (!port?.sha256) throw new Error('缺少哈希端口（context.ports.hash）。')
  return port
}
function sha256Hex(value, hashPort) {
  return hashPort.sha256(value)
}

function entryHashOf(entry, hashPort) {
  return `sha256:${sha256Hex(JSON.stringify(entry ?? {}), hashPort)}`
}

function atomicJson(file, data, fsPort) {
  fsPort.writeJsonAtomic(file, data)
}

function resolveInside(cwd, rel, label, fsPort) {
  const raw = String(rel ?? '').trim()
  if (!raw) throw wbError(CODES.INVALID_CONTENT, `${label} 不能为空`)
  const abs = fsPort.resolve(cwd, raw)
  const back = fsPort.relative(cwd, abs)
  if (back.startsWith('..') || fsPort.isAbsolute(back)) throw wbError(CODES.INVALID_CONTENT, `${label} 必须在工作区内：${raw}`)
  return { abs, rel: back.replace(/\\/g, '/') }
}

function readLedger(cwd, ledgerPath, ports) {
  const fsPort = ports?.fs
  const hashPort = ports?.hash
  if (!fsPort || !hashPort?.sha256) throw new Error('readLedger 需要 fs/hash 端口。')
  const resolved = resolveInside(cwd, ledgerPath, 'ledgerPath', fsPort)
  if (!fsPort.exists(resolved.abs)) throw wbError(CODES.NOT_FOUND, `优化台账不存在：${ledgerPath}`)
  const raw = fsPort.readFileSync(resolved.abs)
  let ledger
  try { ledger = JSON.parse(raw.toString('utf8')) } catch { throw wbError(CODES.INVALID_CONTENT, '优化台账不是合法 JSON。') }
  return { ledger, raw, rel: resolved.rel, abs: resolved.abs, sha256: sha256Hex(raw, hashPort) }
}

function validatePageOps(ops) {
  if (!Array.isArray(ops) || ops.length === 0) return 'page_entry 至少需要一个 op'
  for (const op of ops) {
    if (!op || typeof op !== 'object' || !PAGE_OPS.has(op.op)) return `不支持的 page_entry op：${op?.op ?? '(空)'}`
    if (typeof op.value !== 'string' || !op.value.trim()) return `page_entry ${op.op} 需要非空字符串 value`
  }
  return null
}

function validateEntryOps(ops) {
  if (!Array.isArray(ops) || ops.length !== 1) return 'entry target 需要且只能有一个 op'
  const op = ops[0]
  if (!op || typeof op !== 'object' || !ENTRY_OPS.has(op.op)) return `不支持的 entry op：${op?.op ?? '(空)'}`
  if (typeof op.value !== 'string' || !op.value.trim()) return `entry ${op.op} 需要非空字符串 value`
  if (op.op === 'append_section' && (typeof op.anchor !== 'string' || !op.anchor.trim())) return 'append_section 需要 anchor'
  return null
}

function fieldBodyOf(text, anchor) {
  const outline = outlineOf(text)
  if (!outline.ok) return null
  const parts = String(anchor ?? '').split('/')
  const [childName, fieldName] = parts.length > 1 ? [parts[0], parts[1]] : [null, parts[0]]
  const block = childName ? outline.children.find((child) => child.title === childName) : outline.head
  const field = (block?.fields ?? []).find((item) => item.name === fieldName)
  if (!field) return null
  const lines = String(text ?? '').split(/\r?\n/)
  const first = lines[field.startLine - 1] ?? ''
  const rest = first.replace(/^.*?[：:]\s?/, '')
  return [rest, ...lines.slice(field.startLine, field.endLine)].join('\n').trimEnd()
}

function lineDiff(before, after) {
  const oldLines = String(before ?? '').split(/\r?\n/)
  const newLines = String(after ?? '').split(/\r?\n/)
  const oldSet = new Set(oldLines)
  const newSet = new Set(newLines)
  return [
    ...oldLines.filter((line) => line.trim() && !newSet.has(line)).map((line) => `-${line}`),
    ...newLines.filter((line) => line.trim() && !oldSet.has(line)).map((line) => `+${line}`),
  ].join('\n')
}

export function buildApplyPreview({ context, ledgerPath, runId = null } = {}) {
  if (!context?.cwd) throw wbError(CODES.WORKSPACE_UNRESOLVED, 'apply 预览需要工作区上下文')
  const plan = buildApplyPlan({ cwd: context.cwd, ledgerPath, runId, context })
  const ledger = readLedger(context.cwd, ledgerPath, context.ports)
  const collected = collectApplyItems(ledger.ledger)
  const byItem = new Map(collected.ready.map(({ item, patch }) => [String(item.id), { patch }]))
  const ready = plan.ready.map((item) => {
    const source = byItem.get(String(item.id))
    if (!source || !Array.isArray(item.applyTargets)) return item
    const targets = item.applyTargets.map((target) => {
      try {
        if (target.kind === 'page_entry') {
          const file = pageFinalPath(context, String(target.pageId))
          if (!fsPortOf(context).existsSync(file)) return { ...target, previewError: '正式页不存在' }
          const data = JSON.parse(fsPortOf(context).readFileSync(file, 'utf8'))
          const entry = (data.entries ?? []).find((row) => String(row?.id ?? '') === String(target.entryId))
          if (!entry) return { ...target, previewError: 'entry 不存在' }
          const before = { title: entry.title ?? '', content: entry.content ?? '', visibility: entry.visibility ?? '' }
          const after = { ...before }
          for (const op of target.ops ?? []) {
            if (op.op === 'set_content') after.content = op.value
            else if (op.op === 'set_title') after.title = op.value
            else if (op.op === 'set_visibility') after.visibility = op.value
          }
          return { ...target, preview: { before, after, diff: lineDiff(before.content, after.content), titleDiff: lineDiff(before.title, after.title) } }
        }
        if (target.kind === 'entry') {
          if (!context.db) return { ...target, previewError: '缺少数据库连接' }
          const row = context.db.prepare('SELECT file FROM entries WHERE sid = ? AND group_id = ? AND deleted_at IS NULL').get(String(target.sid), String(context.groupId))
          if (!row) return { ...target, previewError: 'entry 不存在' }
          const file = fsPortOf(context).resolve(context.paths.docs, row.file)
          if (!fsPortOf(context).existsSync(file)) return { ...target, previewError: 'entry 文件不存在' }
          const before = fsPortOf(context).readFileSync(file, 'utf8')
          const op = target.ops?.[0]
          let after = op?.op === 'replace_content' ? op.value : before
          if (op?.op === 'append_section') {
            const oldBody = fieldBodyOf(before, op.anchor)
            after = oldBody === null ? before : (oldBody ? `${oldBody}\n${op.value}` : op.value)
          }
          return { ...target, preview: { before, after, diff: lineDiff(before, after) } }
        }
        return { ...target, previewError: '不支持的 target' }
      } catch (error) {
        return { ...target, previewError: String(error?.message ?? error) }
      }
    })
    return { ...item, applyTargets: targets }
  })
  return { ...plan, ready }
}

export function collectApplyItems(ledger) {
  const items = Array.isArray(ledger?.items) ? ledger.items : []
  const ready = []
  const missing = []
  const errors = []
  for (const item of items) {
    const decided = item?.decision?.option
    if (!decided || item?.status !== 'resolved') continue
    const patch = item?.applyOptions?.[decided]
    if (!patch) {
      missing.push({ id: item.id ?? null, title: item.title ?? '', option: decided })
      continue
    }
    if (!Array.isArray(patch.targets) || patch.targets.length === 0) {
      missing.push({ id: item.id ?? null, title: item.title ?? '', option: decided, reason: 'applyOptions 无 targets' })
      continue
    }
    const itemErrors = []
    for (const target of patch.targets) {
      if (target?.kind === 'page_entry') {
        if (!target.pageId || !target.entryId) itemErrors.push('page_entry 需要 pageId / entryId')
        if (!Number.isInteger(Number(target.expected?.pageRevision)) || Number(target.expected?.pageRevision) < 1) itemErrors.push('page_entry 需要 expected.pageRevision')
        const opError = validatePageOps(target.ops)
        if (opError) itemErrors.push(`${target.entryId ?? '(entry)'}: ${opError}`)
      } else if (target?.kind === 'entry') {
        if (!target.sid) itemErrors.push('entry target 需要 sid')
        const baseRev = target.expected?.baseRev ?? target.baseRev
        if (!Number.isInteger(Number(baseRev)) || Number(baseRev) < 1) itemErrors.push('entry target 需要 expected.baseRev')
        const opError = validateEntryOps(target.ops)
        if (opError) itemErrors.push(`${target.sid ?? '(entry)'}: ${opError}`)
      } else {
        itemErrors.push(`不支持的 target kind：${target?.kind ?? '(空)'}`)
      }
    }
    if (itemErrors.length) errors.push(...itemErrors.map((line) => `台账 ${item.id ?? ''}: ${line}`))
    else ready.push({ item, option: decided, patch })
  }
  return { ready, missing, errors }
}

export function applyScope() {
  return {
    version: 1,
    targetKinds: ['page_entry', 'entry'],
    ops: [...PAGE_OPS, ...ENTRY_OPS],
    baseEntries: true,
    wholeBatchRollback: true,
  }
}

export function createApplyGrantFromLedger({ context, ledgerPath, runId = null, sessionId = null, now = null } = {}) {
  if (!context?.cwd) throw wbError(CODES.WORKSPACE_UNRESOLVED, 'apply grant 需要工作区上下文')
  const dataDir = context.config?.dataDir ?? pluginDataDir()
  if (!dataDir) throw wbError(CODES.CONTROL_DIR_UNSAFE, '缺少插件 dataDir，无法保存 apply grant')
  const trustedSessionId = String(sessionId ?? context.sessionId ?? '').trim()
  if (!trustedSessionId) throw wbError(CODES.WORKSPACE_UNRESOLVED, 'apply grant 需要会话身份，拒绝生成无主 grant。')
  const ledger = readLedger(context.cwd, ledgerPath, context.ports)
  const collected = collectApplyItems(ledger.ledger)
  if (collected.errors.length) throw wbError(CODES.INVALID_CONTENT, `apply patch 校验失败：${collected.errors.slice(0, 4).join('；')}`)
  if (collected.ready.length === 0) throw wbError(CODES.INVALID_CONTENT, '没有已裁决且带 applyOptions 的 ready 条目。')
  const options = Object.fromEntries(collected.ready.map(({ item, option }) => [String(item.id), option]))
  const itemIds = collected.ready.map(({ item }) => String(item.id))
  const expiresAt = nowIso(Date.parse(nowIso(now)) + APPLY_TTL_MS)
  const db = openPluginDb({ dataDir, roots: [context.cwd], now })
  try {
    const workspaceId = ensureWorkspace(db, { rootPath: context.cwd, now })
    const grant = createApplyGrant(db, {
      workspaceId,
      runId: runId ?? ledger.ledger?.runId ?? ledger.ledger?.meta?.runId ?? null,
      sessionId: trustedSessionId,
      ledgerPath: ledger.rel,
      ledgerSha256: ledger.sha256,
      itemIds,
      options,
      scope: applyScope(),
      expiresAt,
      createdBy: 'panel-user',
      now,
    })
    return {
      ok: true,
      grantId: grant.id,
      expiresAt,
      ledgerPath: ledger.rel,
      itemIds,
      options,
      ready: collected.ready.length,
      missing: collected.missing.length,
    }
  } finally {
    closePluginDb(db)
  }
}

function pageFinalPath(context, pageId) {
  pageDraftPaths(context, pageId) // 复用 page id 校验
  return fsPortOf(context).join(enhancementRootOf(context), pageId, 'page.json')
}

function snapshotFile(file, fsPort) {
  return fsPort.existsSync(file)
    ? { exists: true, content: fsPort.readFileSync(file) }
    : { exists: false, content: null }
}

function restoreSnapshot(file, snapshot, fsPort) {
  if (!snapshot?.exists) {
    fsPort.rmSync(file, { force: true })
    return
  }
  fsPort.mkdirp(fsPort.dirname(file))
  fsPort.writeFileSync(file, snapshot.content)
}

function rollbackApplyState({ context, snapshots = [], appliedBase = [], now = null } = {}) {
  const errors = []
  const targets = []
  for (const item of [...snapshots].reverse()) {
    try {
      restoreSnapshot(item.file, item.snapshot, fsPortOf(context))
      targets.push({ kind: 'file', target: item.file, status: 'rolled_back' })
    } catch (error) {
      const text = String(error?.message ?? error)
      errors.push({ kind: 'file', target: item.file, error: text })
      targets.push({ kind: 'file', target: item.file, status: 'rollback_failed', error: text })
    }
  }
  for (const base of [...appliedBase].reverse()) {
    try {
      portOf('entries').commitEntry(context, {
        action: 'update', target: { sid: base.sid }, markdown: base.oldText, mode: 'replace', anchor: null,
        baseRev: base.appliedRev, reason: 'apply 失败整批回滚',
        actor: { actor: 'user', sessionId: context.sessionId ?? 'apply', origin: 'apply-rollback' },
      })
      targets.push({ kind: 'entry', target: base.sid, status: 'rolled_back' })
    } catch (error) {
      const text = String(error?.message ?? error)
      errors.push({ kind: 'entry', target: base.sid, error: text })
      targets.push({ kind: 'entry', target: base.sid, status: 'rollback_failed', error: text })
    }
  }
  return {
    ok: errors.length === 0,
    status: errors.length === 0 ? 'complete' : 'failed',
    errors,
    targets,
  }
}

/**
 * 执行一次性 apply grant；canon 写失败时用文件快照与反写回滚。
 * 任何一步失败都整批恢复；回滚失败会在返回里保留错误。
 */
export function executeApplyGrant({ context, grantId, sessionId = null, now = null } = {}) {
  if (!context?.cwd) throw wbError(CODES.WORKSPACE_UNRESOLVED, 'apply 需要工作区上下文')
  const trustedSessionId = String(sessionId ?? context.sessionId ?? '').trim()
  if (!trustedSessionId) throw wbError(CODES.INVALID_CONTENT, 'apply grant 需要当前会话身份，拒绝执行。')
  const dataDir = context.config?.dataDir ?? pluginDataDir()
  if (!dataDir) throw wbError(CODES.CONTROL_DIR_UNSAFE, '缺少插件 dataDir，无法读取 apply grant')
  const db = openPluginDb({ dataDir, roots: [context.cwd], now })
  let batchId = null
  let grant = null
  let ledger = null
  let snapshots = []
  let results = []
  let appliedBase = []
  let rollbackDone = false
  try {
    grant = getApplyGrant(db, grantId)
    if (!grant) throw wbError(CODES.NOT_FOUND, `apply grant 不存在：${grantId}`)
    if (grant.consumed_at) throw wbError(CODES.INVALID_CONTENT, 'apply grant 已使用。')
    if (String(grant.expires_at) < nowIso(now)) throw wbError(CODES.INVALID_CONTENT, 'apply grant 已过期。')
    if (!grant.session_id || String(grant.session_id) !== trustedSessionId) throw wbError(CODES.INVALID_CONTENT, 'apply grant 不属于当前会话。')
    const currentWorkspaceId = ensureWorkspace(db, { rootPath: context.cwd, now })
    if (!grant.workspace_id || String(grant.workspace_id) !== String(currentWorkspaceId)) throw wbError(CODES.INVALID_CONTENT, 'apply grant 不属于当前工作区。')
    ledger = readLedger(context.cwd, grant.ledger_path, context.ports)
    if (ledger.sha256 !== grant.ledger_sha256) throw wbError(CODES.INVALID_CONTENT, '优化台账在 grant 生成后发生变化，拒绝 apply。')
    const allowedIds = new Set(JSON.parse(grant.item_ids_json || '[]').map(String))
    const options = JSON.parse(grant.options_json || '{}')
    const collected = collectApplyItems(ledger.ledger)
    if (collected.errors.length) throw wbError(CODES.INVALID_CONTENT, `apply patch 校验失败：${collected.errors.slice(0, 4).join('；')}`)
    const ready = collected.ready.filter(({ item }) => allowedIds.has(String(item.id)))
    if (ready.length === 0) throw wbError(CODES.INVALID_CONTENT, 'grant 内没有可执行条目。')
    for (const entry of ready) {
      if (String(options[String(entry.item.id)] ?? '') !== String(entry.option)) throw wbError(CODES.INVALID_CONTENT, `grant 选项与台账不一致：${entry.item.id}`)
    }
    // 先全量验证，再写任何文件；page_entry 与 entry 分开处理。
    const pages = new Map()
    const baseTargets = []
    for (const entry of ready) {
      for (const target of entry.patch.targets) {
        if (target.kind === 'entry') {
          const baseRev = Number(target.expected?.baseRev ?? target.baseRev)
          if (!context.db) throw wbError(CODES.INTERNAL_ERROR, 'entry apply 需要数据库连接')
          const row = context.db.prepare(
            'SELECT sid, current_rev, file FROM entries WHERE sid = ? AND group_id = ? AND deleted_at IS NULL',
          ).get(String(target.sid), String(context.groupId))
          if (!row) throw wbError(CODES.NOT_FOUND, `基座条目不存在：${target.sid}`)
          if (Number(row.current_rev) !== baseRev) throw wbError(CODES.REV_CONFLICT, `条目 ${target.sid} 当前 rev=${row.current_rev}，与 expected=${baseRev} 不一致`)
          const file = fsPortOf(context).resolve(context.paths.docs, row.file)
          if (!fsPortOf(context).existsSync(file)) throw wbError(CODES.NOT_FOUND, `基座条目文件不存在：${row.file}`)
          const oldText = fsPortOf(context).readFileSync(file, 'utf8')
          const op = target.ops[0]
          baseTargets.push({ entry, target, option: entry.option, sid: String(target.sid), baseRev, row, file, oldText, op })
          continue
        }
        if (target.kind !== 'page_entry') throw wbError(CODES.INVALID_CONTENT, `不支持的 target kind：${target.kind}`)
        const pageId = String(target.pageId)
        const file = pageFinalPath(context, pageId)
        if (!fsPortOf(context).existsSync(file)) throw wbError(CODES.NOT_FOUND, `目标正式增强页不存在：${pageId}`)
        let page = pages.get(pageId)
        if (!page) {
          let data
          try { data = JSON.parse(fsPortOf(context).readFileSync(file, 'utf8')) } catch { throw wbError(CODES.INVALID_CONTENT, `目标增强页无法解析：${pageId}`) }
          if (data?.status !== 'final') throw wbError(CODES.INVALID_CONTENT, `目标不是正式增强页：${pageId}`)
          const revision = Number(data.revision ?? 1)
          if (revision !== Number(target.expected.pageRevision)) throw wbError(CODES.REV_CONFLICT, `page ${pageId} 当前 revision=${revision}，与 expected=${target.expected.pageRevision} 不一致`)
          page = { pageId, file, original: data, data: JSON.parse(JSON.stringify(data)), expectedRevision: revision, touchedEntries: new Set() }
          pages.set(pageId, page)
        } else if (page.expectedRevision !== Number(target.expected.pageRevision)) {
          throw wbError(CODES.REV_CONFLICT, `page ${pageId} 的多个 target expected revision 不一致`)
        }
        const pageEntry = (page.data.entries ?? []).find((item) => String(item?.id ?? '') === String(target.entryId))
        if (!pageEntry) throw wbError(CODES.NOT_FOUND, `page ${pageId} 不存在 entry：${target.entryId}`)
        const expectedHash = target.expected?.entryHash ? String(target.expected.entryHash) : null
        if (expectedHash && expectedHash !== entryHashOf(pageEntry, hashPortOf(context))) throw wbError(CODES.REV_CONFLICT, `page ${pageId} ${target.entryId} 内容 hash 与 expected 不一致`)
        page.touchedEntries.add(String(target.entryId))
        for (const op of target.ops) {
          if (op.op === 'set_content') pageEntry.content = op.value
          else if (op.op === 'set_title') pageEntry.title = op.value
          else if (op.op === 'set_visibility') pageEntry.visibility = op.value
        }
      }
    }
    // 合同校验（base_snapshot / visibility / source_refs 等）。
    for (const page of pages.values()) {
      const validation = validatePageData(context, page.pageId, page.data, { forFinalize: true })
      if (!validation.ok) throw wbError(CODES.INVALID_CONTENT, `page ${page.pageId} 校验失败：${(validation.errors ?? []).slice(0, 4).join('；')}`)
      page.validation = validation
    }
    // 消费 grant 与创建批次在同一事务内；一个 grant 只允许一个批次，崩溃不会留下“已消费无 batch”。
    const started = startApplyBatch(db, { grantId: grant.id, ledgerPath: ledger.rel, ledgerSha256: ledger.sha256, createdBy: 'panel-user', now })
    batchId = started.batch.id
    // 写文件：保存原页面与目标 revision 归档；任一步失败整批恢复。
    // D4：在第一次写盘前把整批计划（每目标 before/after/阶段）落到插件数据目录；中断后 status 可检出。
    const journalTargets = []
    for (const page of pages.values()) {
      const revisionDir = fsPortOf(context).join(fsPortOf(context).dirname(page.file), 'revisions')
      const archive = fsPortOf(context).join(revisionDir, `page-${String(page.expectedRevision).padStart(4, '0')}.json`)
      const pageSnap = snapshotFile(page.file, fsPortOf(context))
      const archiveSnap = snapshotFile(archive, fsPortOf(context))
      snapshots.push({ file: page.file, snapshot: pageSnap })
      snapshots.push({ file: archive, snapshot: archiveSnap })
      const beforeText = (snap) => (snap.exists && snap.content ? snap.content.toString('utf8') : null)
      journalTargets.push({ kind: 'file', target: page.file, label: `page:${page.pageId}`, before: beforeText(pageSnap), beforeExists: pageSnap.exists, beforeHash: pageSnap.exists ? sha256Hex(pageSnap.content, hashPortOf(context)) : null, after: null, stage: 'pending' })
      journalTargets.push({ kind: 'file', target: archive, label: `archive:${page.pageId}`, before: beforeText(archiveSnap), beforeExists: archiveSnap.exists, beforeHash: archiveSnap.exists ? sha256Hex(archiveSnap.content, hashPortOf(context)) : null, after: null, stage: 'pending' })
    }
    for (const base of baseTargets) {
      journalTargets.push({ kind: 'entry', target: base.file, label: `entry:${base.sid}`, before: base.oldText, beforeExists: true, beforeHash: sha256Hex(base.oldText, hashPortOf(context)), after: null, stage: 'pending' })
    }
    createApplyJournal(dataDir, { batchId, grantId: grant.id, cwd: context.cwd, sessionId: trustedSessionId, targets: journalTargets, now }, context.ports)
    try {
      for (const page of pages.values()) {
        const revisionDir = fsPortOf(context).join(fsPortOf(context).dirname(page.file), 'revisions')
        const archive = fsPortOf(context).join(revisionDir, `page-${String(page.expectedRevision).padStart(4, '0')}.json`)
        fsPortOf(context).mkdirSync(revisionDir, { recursive: true })
        if (!fsPortOf(context).existsSync(archive)) atomicJson(archive, page.original, fsPortOf(context))
        updateApplyJournalTarget(dataDir, batchId, { kind: 'file', target: archive, stage: 'applied', after: fsPortOf(context).readFileSync(archive, 'utf8'), now }, context.ports)
        const at = nowIso(now)
        const next = {
          ...page.validation.data,
          status: 'final',
          revision: page.expectedRevision + 1,
          supersedes_revision: page.expectedRevision,
          finalized_at: at,
          finalized_by: 'apply',
          finalized_notes: '用户确认 apply',
          base_snapshot_digest: page.validation.currentBase,
        }
        atomicJson(page.file, next, fsPortOf(context))
        for (const entry of ready) {
          for (const target of entry.patch.targets) {
            if (String(target.pageId) !== page.pageId) continue
            const targetEntry = (next.entries ?? []).find((item) => String(item?.id ?? '') === String(target.entryId))
            results.push({
              itemId: String(entry.item.id),
              targetKind: 'page_entry',
              targetKey: `${page.pageId}:${target.entryId}`,
              field: target.ops.map((op) => op.op).join(','),
              option: entry.option,
              expectedHash: target.expected?.entryHash ?? null,
              beforeHash: target.expected?.entryHash ?? null,
              afterHash: targetEntry ? entryHashOf(targetEntry, hashPortOf(context)) : null,
              status: 'applied',
            })
          }
        }
      }
      for (const base of baseTargets) {
        let baseMarkdown = base.op.value
        if (base.op.op === 'append_section') {
          const oldBody = fieldBodyOf(base.oldText, base.op.anchor)
          if (oldBody === null) throw wbError(CODES.INVALID_CONTENT, `append_section anchor 不存在：${base.op.anchor}`)
          baseMarkdown = oldBody ? `${oldBody}\n${base.op.value}` : base.op.value
        }
        const result = portOf('entries').commitEntry(context, {
          action: 'update',
          target: { sid: base.sid },
          markdown: baseMarkdown,
          mode: base.op.op === 'append_section' ? 'section' : 'replace',
          anchor: base.op.anchor ?? null,
          baseRev: base.baseRev,
          reason: base.entry.patch.reason ?? `用户确认 apply ${base.entry.item.id}`,
          actor: { actor: 'user', sessionId: context.sessionId ?? 'apply', origin: 'apply' },
        })
        appliedBase.push({ ...base, appliedRev: Number(result.rev ?? base.baseRev + 1), result })
        updateApplyJournalTarget(dataDir, batchId, { kind: 'entry', target: base.file, stage: 'applied', after: fsPortOf(context).readFileSync(base.file, 'utf8'), now }, context.ports)
        results.push({
          itemId: String(base.entry.item.id),
          targetKind: 'entry',
          targetKey: base.sid,
          field: base.op.op,
          option: base.option,
          expectedHash: `baseRev:${base.baseRev}`,
          beforeHash: `sha256:${sha256Hex(base.oldText, hashPortOf(context))}`,
          afterHash: `rev:${result.rev ?? ''}`,
          status: 'applied',
        })
      }
      // 基座写回后重新用最终 base snapshot 校验页面；不能把旧摘要直接留在正式页上。
      for (const page of pages.values()) {
        const candidate = { ...page.data, base_snapshot_digest: baseSnapshotDigest(context) }
        const finalValidation = validatePageData(context, page.pageId, candidate, { forFinalize: true })
        if (!finalValidation.ok) {
          throw wbError(CODES.INVALID_CONTENT, `page ${page.pageId} 最终校验失败：${(finalValidation.errors ?? []).slice(0, 4).join('；')}`)
        }
        const at = nowIso(now)
        const finalData = {
          ...finalValidation.data,
          status: 'final',
          revision: page.expectedRevision + 1,
          supersedes_revision: page.expectedRevision,
          finalized_at: at,
          finalized_by: 'apply',
          finalized_notes: '用户确认 apply',
          base_snapshot_digest: finalValidation.currentBase,
        }
        atomicJson(page.file, finalData, fsPortOf(context))
        updateApplyJournalTarget(dataDir, batchId, { kind: 'file', target: page.file, stage: 'applied', after: fsPortOf(context).readFileSync(page.file, 'utf8'), now }, context.ports)
        page.finalData = finalData
      }
    } catch (error) {
      const rollback = rollbackApplyState({ context, snapshots, appliedBase, now })
      rollbackDone = true
      let batchError = null
      try {
        finishApplyBatch(db, {
          id: batchId,
          status: rollback.ok ? 'rolled_back' : 'rollback_failed',
          errorCode: error?.code ?? 'APPLY_WRITE_FAILED',
          errorText: String(error?.message ?? error),
          result: { rolledBack: rollback.ok, rollbackStatus: rollback.status, rollbackErrors: rollback.errors, targets: rollback.targets },
          now,
        })
      } catch (finishError) {
        batchError = String(finishError?.message ?? finishError)
      }
      try {
        finishApplyJournal(dataDir, batchId, { status: rollback.ok ? 'rolled_back' : 'rollback_failed', error: String(error?.message ?? error), now }, context.ports)
      } catch { /* journal 失败不覆盖主回执；批次记录仍在 DB */ }
      return {
        ok: false,
        rolledBack: rollback.ok,
        rollbackStatus: rollback.status,
        rollbackErrors: rollback.errors,
        rollbackTargets: rollback.targets,
        batchId,
        error: String(error?.message ?? error),
        code: error?.code ?? 'APPLY_WRITE_FAILED',
        results: [],
        ...(batchError ? { batchError } : {}),
      }
    }
    completeApplyBatch(db, { batchId, results, status: 'applied', result: { applied: results.length, rolledBack: false }, now })
    try { finishApplyJournal(dataDir, batchId, { status: 'applied', now }, context.ports) } catch { /* 主回执已成立；journal 残留会被下一次 status 提示 */ }
    // E02：apply 成功后把已执行项与 completion 写回优化台账/工作簿（失败不否定已落盘的 canon）。
    let completion = null
    let completionUpdateError = null
    try {
      const doneIds = new Set(results.map((item) => String(item.itemId)))
      const at = nowIso(now)
      for (const item of Array.isArray(ledger.ledger?.items) ? ledger.ledger.items : []) {
        if (!doneIds.has(String(item.id))) continue
        item.applied = true
        item.appliedAt = at
        item.applyResult = { batchId, grantId: grant.id, status: 'applied' }
      }
      const allItems = Array.isArray(ledger.ledger?.items) ? ledger.ledger.items : []
      const resolved = allItems.filter((item) => item?.decision?.option)
      const applied = allItems.filter((item) => item?.applied === true)
      ledger.ledger.meta = ledger.ledger.meta && typeof ledger.ledger.meta === 'object' ? ledger.ledger.meta : {}
      completion = {
        ...(ledger.ledger.meta.completion && typeof ledger.ledger.meta.completion === 'object' ? ledger.ledger.meta.completion : {}),
        run: 'completed', userDecision: resolved.length > 0 ? 'resolved' : 'not-applicable',
        applied: resolved.length > 0 && applied.length >= resolved.length,
        status: resolved.length > 0 && applied.length >= resolved.length ? 'applied' : 'partially-applied',
        resolvedCount: resolved.length, appliedCount: applied.length, updatedAt: at,
      }
      ledger.ledger.meta.completion = completion
      ledger.ledger.updatedAt = at
      fsPortOf(context).writeJsonAtomic(ledger.abs, ledger.ledger)
      syncOptimizerCompletion({ cwd: context.cwd, runId: ledger.ledger.runId ?? ledger.ledger.meta?.runId ?? null, patch: completion })
    } catch (error) {
      completionUpdateError = String(error?.message ?? error)
    }
    return { ok: true, batchId, grantId: grant.id, applied: results.length, rolledBack: false, results, pages: [...pages.keys()], completion, ...(completionUpdateError ? { completionUpdateError } : {}) }
  } catch (error) {
    let rollback = null
    let batchError = null
    if (batchId && !rollbackDone) {
      try { finishApplyJournal(dataDir, batchId, { status: 'rollback_failed', error: String(error?.message ?? error), now }, context.ports) } catch { /* ignore */ }
    }
    if (batchId && !rollbackDone) {
      rollback = rollbackApplyState({ context, snapshots, appliedBase, now })
      rollbackDone = true
      try {
        finishApplyBatch(db, {
          id: batchId,
          status: rollback.ok ? 'rolled_back' : 'rollback_failed',
          errorCode: error?.code ?? 'APPLY_FAILED',
          errorText: String(error?.message ?? error),
          result: { rolledBack: rollback.ok, rollbackStatus: rollback.status, rollbackErrors: rollback.errors, targets: rollback.targets },
          now,
        })
      } catch (finishError) {
        batchError = String(finishError?.message ?? finishError)
      }
    }
    const appliedBeforeFailure = results.some((item) => item.status === 'applied')
    if (batchId && !rollback) {
      return {
        ok: false, rolledBack: false, rollbackStatus: 'not_attempted', batchId,
        error: String(error?.message ?? error), code: error?.code ?? null, results: [],
        ...(batchError ? { batchError } : {}),
      }
    }
    if (appliedBeforeFailure && rollbackDone && rollback && !rollback.ok) {
      return {
        ok: false, rolledBack: false, rollbackStatus: rollback.status, rollbackErrors: rollback.errors, rollbackTargets: rollback.targets,
        batchId, error: String(error?.message ?? error), code: error?.code ?? null, results: [],
      }
    }
    return {
      ok: false,
      rolledBack: Boolean(rollback?.ok),
      ...(rollback ? { rollbackStatus: rollback.status, rollbackErrors: rollback.errors, rollbackTargets: rollback.targets } : {}),
      batchId,
      error: String(error?.message ?? error),
      code: error?.code ?? null,
      results: [],
      ...(batchError ? { batchError } : {}),
    }
  } finally {
    closePluginDb(db)
  }
}
