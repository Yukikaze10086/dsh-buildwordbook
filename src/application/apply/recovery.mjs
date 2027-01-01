// 2.2.1 D4：apply 批次持久恢复记录与人工恢复工具核心。
// 写入计划保存在插件数据目录 apply-journal/<batchId>.json；进程中断后可在下次 status 中看到待恢复项。
import { wbError, CODES } from '../../kernel/index.mjs'

const JOURNAL_DIR = 'apply-journal'
const FINAL_STATUSES = new Set(['applied', 'rolled_back'])

function nowIso(now) {
  const ms = typeof now === 'function' ? now() : now instanceof Date ? now.getTime() : typeof now === 'number' ? now : now ? Date.parse(String(now)) : Date.now()
  return new Date(Number.isFinite(ms) ? ms : Date.now()).toISOString()
}

function safeBatchId(raw) {
  const id = String(raw ?? '').trim()
  if (!id || id.length > 200 || !/^[A-Za-z0-9_.-]+$/.test(id)) throw wbError(CODES.INVALID_NAME, 'apply 批次 id 不合法。')
  return id
}

function fsPortOf(ports) {
  const port = ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  return port
}
function hashPortOf(ports) {
  const port = ports?.hash
  if (!port?.sha256) throw new Error('缺少哈希端口（context.ports.hash）。')
  return port
}
function pluginDbOf(ports) {
  const port = ports?.pluginDb
  if (!port?.openPluginDb) throw new Error('缺少插件数据库端口（context.ports.pluginDb）。')
  return port
}

function journalDir(dataDir, fsPort) {
  return fsPort.join(String(dataDir ?? ''), JOURNAL_DIR)
}

export function applyJournalPath(dataDir, batchId, fsPort) {
  if (!fsPort) throw new Error('applyJournalPath 需要文件端口。')
  return fsPort.join(journalDir(dataDir, fsPort), `${safeBatchId(batchId)}.json`)
}

function sha256Text(text, hashPort) {
  return hashPort.sha256(Buffer.isBuffer(text) ? text : String(text ?? ''))
}

function fileState(file, ports) {
  const fsPort = fsPortOf(ports)
  const hashPort = hashPortOf(ports)
  try {
    if (!fsPort.exists(file)) return { exists: false, hash: null, text: null }
    const text = fsPort.readText(file)
    return { exists: true, hash: sha256Text(text, hashPort), text }
  } catch {
    return { exists: false, hash: null, text: null }
  }
}

export function readApplyJournal(dataDir, batchId, ports) {
  try {
    const fsPort = fsPortOf(ports)
    const file = applyJournalPath(dataDir, batchId, fsPort)
    if (!fsPort.exists(file)) return null
    return JSON.parse(fsPort.readText(file))
  } catch {
    return null
  }
}

export function writeApplyJournal(dataDir, journal, now = null, ports = null) {
  if (!dataDir) throw wbError(CODES.CONTROL_DIR_UNSAFE, '缺少插件 dataDir，无法写 apply 恢复记录。')
  const fsPort = fsPortOf(ports)
  const batchId = safeBatchId(journal?.batchId)
  const next = { ...journal, batchId, updatedAt: nowIso(now) }
  fsPort.writeJsonAtomic(applyJournalPath(dataDir, batchId, fsPort), next)
  return next
}

/** 在执行任何写入前落盘整批计划；targets 为文件或条目的 before/after/阶段。 */
export function createApplyJournal(dataDir, { batchId, grantId = null, cwd = null, sessionId = null, targets = [], now = null } = {}, ports = null) {
  if (!dataDir) throw wbError(CODES.CONTROL_DIR_UNSAFE, '缺少插件 dataDir，无法保存 apply 恢复记录。')
  const journal = {
    schema: 1, batchId: safeBatchId(batchId), grantId, cwd: cwd ?? null, sessionId: sessionId ?? null,
    status: 'running', createdAt: nowIso(now), updatedAt: nowIso(now), finishedAt: null, error: null,
    targets: Array.isArray(targets) ? targets : [],
  }
  return writeApplyJournal(dataDir, journal, now, ports)
}

export function updateApplyJournalTarget(dataDir, batchId, { kind = null, target, stage = 'applied', after = null, now = null } = {}, ports = null) {
  const journal = readApplyJournal(dataDir, batchId, ports)
  if (!journal) return null
  const row = journal.targets.find((item) => item.target === target && (!kind || item.kind === kind))
  if (!row) return null
  row.stage = stage
  if (after !== null && after !== undefined) row.after = after
  if (after !== null && after !== undefined) row.afterHash = sha256Text(typeof after === 'string' ? after : JSON.stringify(after), hashPortOf(ports))
  return writeApplyJournal(dataDir, journal, now, ports)
}

export function finishApplyJournal(dataDir, batchId, { status = 'applied', error = null, now = null, extra = null } = {}, ports = null) {
  const journal = readApplyJournal(dataDir, batchId, ports)
  if (!journal) return null
  const next = {
    ...journal,
    status,
    error: error == null ? null : String(error),
    finishedAt: nowIso(now),
    ...(extra && typeof extra === 'object' ? { recovery: extra } : {}),
  }
  return writeApplyJournal(dataDir, next, now, ports)
}

function sameDir(a, b, fsPort) {
  if (!a || !b) return true
  try { return fsPort.resolve(a).toLowerCase() === fsPort.resolve(b).toLowerCase() } catch { return a === b }
}

/** 列出未完成/未干净收尾的批次；journal 可恢复，只有 DB 记录的历史批次只能人工核对。 */
export function listPendingApplyRecovery({ dataDir = null, cwd = null, ports = null } = {}) {
  const fsPort = fsPortOf(ports)
  const pluginDb = pluginDbOf(ports)
  const out = []
  const seen = new Set()
  if (dataDir) {
    try {
      const dir = journalDir(dataDir, fsPort)
      if (fsPort.exists(dir)) {
        for (const name of fsPort.listNames(dir)) {
          if (!name.endsWith('.json')) continue
          let journal = null
          try { journal = JSON.parse(fsPort.readText(fsPort.join(dir, name))) } catch { continue }
          if (!journal?.batchId || FINAL_STATUSES.has(journal.status)) continue
          if (!sameDir(journal.cwd, cwd, fsPort)) continue
          seen.add(String(journal.batchId))
          out.push({
            batchId: journal.batchId,
            grantId: journal.grantId ?? null,
            status: journal.status,
            cwd: journal.cwd ?? null,
            createdAt: journal.createdAt ?? null,
            updatedAt: journal.updatedAt ?? null,
            source: 'journal',
            recoveryAvailable: true,
            targetCount: Array.isArray(journal.targets) ? journal.targets.length : 0,
            targets: (journal.targets ?? []).map((item) => ({ kind: item.kind, target: item.target, stage: item.stage ?? 'pending', targetLabel: item.label ?? null })),
            error: journal.error ?? null,
            note: '可由 scripts/recover-apply.mjs 或 recoverApplyBatch 人工恢复；不会自动强事务。',
          })
        }
      }
    } catch {
      /* 列表失败不应拖垮 status */
    }
  }
  // 老版本或 journal 丢失的 DB 未终结批次也要可见；不谎报可自动恢复。
  if (dataDir) {
    let db = null
    try {
      db = pluginDb.openPluginDb({ dataDir, roots: cwd ? [cwd] : [] })
      const rows = db.prepare("SELECT id, grant_id, ledger_path, status, created_at, finished_at, error_code, error_text FROM apply_batches WHERE status NOT IN ('applied','rolled_back') ORDER BY created_at DESC LIMIT 50").all()
      for (const row of rows) {
        if (seen.has(String(row.id))) continue
        out.push({
          batchId: row.id, grantId: row.grant_id ?? null, status: row.status, createdAt: row.created_at ?? null, finishedAt: row.finished_at ?? null,
          source: 'db', recoveryAvailable: false, targetCount: 0, targets: [], error: row.error_text ?? row.error_code ?? null,
          note: '仅有数据库批次记录、没有持久写入计划；请按 runbook 人工核对目标文件与台账，勿宣称可自动恢复。',
        })
      }
    } catch {
      /* ignore */
    } finally {
      if (db) { try { pluginDb.closePluginDb(db) } catch { /* ignore */ } }
    }
  }
  return out
}

/** 对账：每个目标当前内容相对 before/after 的状态（before/after/other/missing）。 */
export function inspectApplyRecovery({ dataDir, batchId, ports = null } = {}) {
  const journal = readApplyJournal(dataDir, batchId, ports)
  const hashPort = hashPortOf(ports)
  if (!journal) throw wbError(CODES.NOT_FOUND, `没有 apply 恢复记录：${batchId}`)
  const targets = (journal.targets ?? []).map((item) => {
    const current = fileState(String(item.target), ports)
    const beforeHash = item.beforeHash ?? (item.beforeExists === false ? null : sha256Text(item.before ?? '', hashPort))
    const afterHash = item.afterHash ?? (item.after == null ? null : sha256Text(typeof item.after === 'string' ? item.after : JSON.stringify(item.after), hashPort))
    let state = 'missing'
    if (current.exists) {
      if (beforeHash && current.hash === beforeHash) state = 'before'
      else if (afterHash && current.hash === afterHash) state = 'after'
      else state = 'other'
    } else if (item.beforeExists === false) {
      state = 'before'
    }
    return { kind: item.kind, target: item.target, stage: item.stage ?? 'pending', state, exists: current.exists, hash: current.hash, beforeHash, afterHash }
  })
  return { batchId: journal.batchId, grantId: journal.grantId ?? null, status: journal.status, cwd: journal.cwd ?? null, createdAt: journal.createdAt ?? null, finishedAt: journal.finishedAt ?? null, error: journal.error ?? null, targets, needsRecovery: !FINAL_STATUSES.has(journal.status), consistent: targets.every((item) => item.state === 'before' || item.state === 'after' || (item.stage === 'pending' && item.state === 'other')) }
}

/** 人工恢复：把整批目标文件恢复到 before；只报告实际恢复结果，失败保留 recovery_failed。 */
export function recoverApplyBatch({ dataDir, batchId, apply = false, now = null, ports = null } = {}) {
  const fsPort = fsPortOf(ports)
  const journal = readApplyJournal(dataDir, batchId, ports)
  if (!journal) throw wbError(CODES.NOT_FOUND, `没有 apply 恢复记录：${batchId}`)
  const beforeInspection = inspectApplyRecovery({ dataDir, batchId, ports })
  if (!apply) {
    return { ok: true, dryRun: true, batchId: journal.batchId, status: journal.status, targets: beforeInspection.targets, note: 'dry-run：未改动任何文件。加 --apply 才会把 journal 中的目标恢复到 before。' }
  }
  if (FINAL_STATUSES.has(journal.status)) {
    return { ok: true, alreadyFinal: true, batchId: journal.batchId, status: journal.status, targets: beforeInspection.targets, note: '该批次已处于最终状态，本次未改动文件。' }
  }
  const restored = []
  const failed = []
  for (const item of [...(journal.targets ?? [])].reverse()) {
    const file = String(item.target)
    try {
      const beforeExists = item.beforeExists !== undefined ? item.beforeExists : item.before != null
      if (!beforeExists) {
        fsPort.rmSync(file, { force: true })
      } else {
        fsPort.mkdirp(fsPort.dirname(file))
        const tmp = `${file}.recover-${process.pid}-${Date.now()}`
        fsPort.writeText(tmp, String(item.before ?? ''))
        fsPort.rename(tmp, file)
      }
      restored.push({ kind: item.kind, target: file, status: 'restored_before' })
    } catch (error) {
      const text = String(error?.message ?? error)
      failed.push({ kind: item.kind, target: file, error: text })
    }
  }
  const afterInspection = inspectApplyRecovery({ dataDir, batchId, ports })
  const ok = failed.length === 0 && afterInspection.targets.every((item) => item.state === 'before')
  const nextStatus = ok ? 'rolled_back' : 'recovery_failed'
  const finished = finishApplyJournal(dataDir, batchId, { status: nextStatus, error: failed.length ? `${failed.length} 个目标恢复失败` : null, now, extra: { by: 'manual-recovery', restored, failed } }, ports)
  return {
    ok,
    batchId: journal.batchId,
    previousStatus: journal.status,
    status: finished?.status ?? nextStatus,
    restored,
    failed,
    targets: afterInspection.targets,
    needsReconcile: (journal.targets ?? []).some((item) => item.kind === 'entry') && ok,
    note: ok
      ? '已把 journal 目标文件恢复到 before。' + ((journal.targets ?? []).some((item) => item.kind === 'entry') ? '条目文件已恢复，请在下次读写时确认索引/修订对账，必要时运行 wb_validate。' : '')
      : '仍有目标未恢复到 before；批次标记 recovery_failed，请保留现场并人工核对，不要宣称已恢复。',
  }
}
