// 数据库体检/修复（2026-12-22）：先备份 .bak-<时间>；能读旧库时建新库并复制共同列；
// 不能重建时保留原库与备份并停下报告，不静默删除任何数据。
import { wbError, CODES } from '../../kernel/index.mjs'

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

function fsPortOf(context) {
  const port = context?.ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  return port
}
function dbPortOf(context) {
  const port = context?.ports?.db
  if (!port?.openStore) throw new Error('缺少数据库端口（context.ports.db.openStore）。')
  return port
}
function copyFile(fsPort, from, to) {
  fsPort.writeFileSync(to, fsPort.readFileSync(from))
}

function backupDb(file, fsPort, dbPort = null) {
  const backup = `${file}.bak-${stamp()}`
  // A01：优先在线 VACUUM INTO（含 WAL 已提交内容，并逐表校验）；损坏到无法打开时退回原文件复制。
  if (dbPort?.openStore && dbPort?.closeStore) {
    let source = null
    try {
      source = dbPort.openStore({ file, readOnly: true, create: false })
      const result = dbPort.backupStoreOnline(source, { target: backup, fsPort, dbPort })
      if (result.ok) return backup
    } catch { /* 回退到原文件复制 */ } finally {
      if (source) { try { dbPort.closeStore(source) } catch { /* ignore */ } }
      try { if (fsPort.exists(`${backup}.tmp-`) === false) { /* no-op */ } } catch { /* ignore */ }
    }
  }
  try { if (fsPort.exists(backup)) fsPort.unlinkSync(backup) } catch { /* ignore */ }
  copyFile(fsPort, file, backup)
  for (const side of ['-wal', '-shm']) {
    if (fsPort.exists(`${file}${side}`)) {
      try { copyFile(fsPort, `${file}${side}`, `${backup}${side}`) } catch { /* sidecar best effort */ }
    }
  }
  return backup
}

function checkFile(file, fsPort, dbPort) {
  if (!fsPort.exists(file)) return { ok: false, missing: true, error: '数据库文件不存在', integrity: [] }
  let db = null
  try {
    db = dbPort.openStore({ file, readOnly: true, create: false })
    const rows = db.prepare('PRAGMA integrity_check').all()
    const messages = rows.map((row) => Object.values(row)[0]).map(String)
    const ok = messages.length > 0 && messages.every((item) => item.toLowerCase() === 'ok')
    return { ok, error: ok ? null : messages.join('; '), integrity: messages }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error), integrity: [] }
  } finally {
    if (db) {
      try { dbPort.closeStore(db) } catch { /* ignore */ }
    }
  }
}

function tableColumns(db, schema, table) {
  try {
    return db.prepare(`PRAGMA ${schema}.table_info("${String(table).replace(/"/g, '""')}")`).all().map((row) => String(row.name))
  } catch {
    return []
  }
}

function rebuildFrom(file, backupFile, fsPort, dbPort) {
  const out = `${file}.repair-${stamp()}`
  let db = null
  try {
    copyFile(fsPort, file, `${out}.source`)
    const source = `${out}.source`
    db = dbPort.openStore({ file: out, create: true })
    db.exec('PRAGMA foreign_keys = OFF')
    db.exec(`ATTACH DATABASE '${source.replace(/'/g, "''")}' AS old`)
    const oldTables = db.prepare("SELECT name FROM old.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((row) => String(row.name))
    const copied = []
    const skipped = []
    for (const table of oldTables) {
      const oldCols = tableColumns(db, 'old', table)
      const targetCols = tableColumns(db, 'main', table)
      if (!targetCols.length) {
        skipped.push({ table, reason: '目标库没有该表' })
        continue
      }
      const common = oldCols.filter((col) => targetCols.includes(col))
      if (!common.length) {
        skipped.push({ table, reason: '没有共同列' })
        continue
      }
      const cols = common.map((col) => `"${col.replace(/"/g, '""')}"`).join(', ')
      try {
        db.exec('BEGIN IMMEDIATE')
        // 目标库由 openStore 预置了默认 meta/groups 等种子行；先清掉再复制旧库，否则会因唯一键冲突整表跳过。
        db.exec(`DELETE FROM main."${table.replace(/"/g, '""')}"`)
        db.exec(`INSERT INTO main."${table.replace(/"/g, '""')}" (${cols}) SELECT ${cols} FROM old."${table.replace(/"/g, '""')}"`)
        db.exec('COMMIT')
        copied.push({ table, columns: common.length })
      } catch (error) {
        try { db.exec('ROLLBACK') } catch { /* ignore */ }
        skipped.push({ table, reason: String(error?.message ?? error).slice(0, 160) })
      }
    }
    db.exec('DETACH DATABASE old')
    try { dbPort.closeStore(db) } catch { /* ignore */ }
    db = null
    const verify = checkFile(out, fsPort, dbPort)
    if (!verify.ok) {
      return { ok: false, error: `重建后的数据库体检失败：${verify.error}`, newFile: out, backupFile, copied, skipped }
    }
    return { ok: true, newFile: out, backupFile, copied, skipped, prefix: out }
  } catch (error) {
    if (db) {
      try { dbPort.closeStore(db) } catch { /* ignore */ }
    }
    return { ok: false, error: String(error?.message ?? error), newFile: out, backupFile, copied: [], skipped: [] }
  }
}

export function inspectDatabase(context) {
  const file = context?.dirs?.store ?? null
  if (!file) throw wbError(CODES.NOT_FOUND, '当前组没有数据库路径。')
  const fsPort = fsPortOf(context)
  const dbPort = dbPortOf(context)
  const check = checkFile(file, fsPort, dbPort)
  return {
    ok: true,
    dbFile: fsPort.relative(context.cwd, file).replace(/\\/g, '/'),
    exists: fsPort.exists(file),
    healthy: check.ok,
    error: check.error,
    integrity: check.integrity,
    note: check.ok ? '数据库可以打开且 integrity_check=ok。' : '数据库体检未通过；可调用 action=repair 先备份再尝试重建。',
  }
}

export function repairDatabase(context, { force = false } = {}) {
  const file = context?.dirs?.store ?? null
  if (!file) throw wbError(CODES.NOT_FOUND, '当前组没有数据库路径。')
  const fsPort = fsPortOf(context)
  const dbPort = dbPortOf(context)
  if (!fsPort.exists(file)) throw wbError(CODES.NOT_FOUND, `数据库不存在：${file}`)
  const before = checkFile(file, fsPort, dbPort)
  if (before.ok && !force) {
    return { ok: true, repaired: false, backupFile: null, healthy: true, note: '数据库体检通过，无需修复。' }
  }
  try { dbPort.closeAllStores() } catch { /* 操作级维修：先释放缓存连接，避免替换时仍有旧句柄 */ }
  const backupFile = backupDb(file, fsPort, dbPort)
  const rebuilt = rebuildFrom(file, backupFile, fsPort, dbPort)
  if (!rebuilt.ok) {
    return {
      ok: false,
      repaired: false,
      backupFile: fsPort.relative(context.cwd, backupFile).replace(/\\/g, '/'),
      error: rebuilt.error,
      newFile: rebuilt.newFile ? fsPort.relative(context.cwd, rebuilt.newFile).replace(/\\/g, '/') : null,
      note: '重建失败：原数据库未覆盖；已保留备份与未启用新库，请按错误报告排查/恢复。',
    }
  }
  if (Array.isArray(rebuilt.skipped) && rebuilt.skipped.length > 0) {
    return {
      ok: false,
      repaired: false,
      backupFile: fsPort.relative(context.cwd, backupFile).replace(/\\/g, '/'),
      newFile: rebuilt.newFile ? fsPort.relative(context.cwd, rebuilt.newFile).replace(/\\/g, '/') : null,
      copied: rebuilt.copied,
      skipped: rebuilt.skipped,
      error: `重建未完成：以下表被跳过：${rebuilt.skipped.map((item) => item.table).join('、')}`,
      note: '有表未复制成功，原数据库未被覆盖；已保留备份与新库供排查。',
    }
  }
  try {
    try { dbPort.closeAllStores() } catch { /* ignore */ }
    // 先保留原库；再以新库替换当前组库（同目录，Windows 上由调用方保证无并发写）。
    copyFile(fsPort, rebuilt.newFile, file)
    for (const side of ['-wal', '-shm']) {
      try { if (fsPort.exists(`${file}${side}`)) fsPort.rmSync(`${file}${side}`, { force: true }) } catch { /* ignore */ }
    }
    try { fsPort.rmSync(rebuilt.newFile, { force: true }) } catch { /* ignore */ }
    const after = checkFile(file, fsPort, dbPort)
    return {
      ok: after.ok,
      repaired: after.ok,
      backupFile: fsPort.relative(context.cwd, backupFile).replace(/\\/g, '/'),
      healthy: after.ok,
      copied: rebuilt.copied,
      skipped: rebuilt.skipped,
      integrity: after.integrity,
      error: after.ok ? null : after.error,
      note: after.ok ? '数据库已备份为 .bak-<时间>，并以重建库恢复；请继续检查工作区/条目数量。' : '重建库已生成但替换后体检失败；原库备份仍在，请停下报告。',
    }
  } catch (error) {
    return {
      ok: false,
      repaired: false,
      backupFile: fsPort.relative(context.cwd, backupFile).replace(/\\/g, '/'),
      newFile: fsPort.relative(context.cwd, rebuilt.newFile).replace(/\\/g, '/'),
      error: String(error?.message ?? error),
      note: '替换数据库失败；原库与备份、新库都保留，请停下报告。',
    }
  }
}
