import path from 'node:path'
// A01：SQLite 在线备份（VACUUM INTO）+ 逐表不变量校验。备份失败不覆盖已有目标，也不改源库。

function quoteSqlPath(file) {
  return String(file).replace(/\\/g, '/').replace(/'/g, "''")
}

function tableNames(db) {
  try {
    return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((row) => String(row.name))
  } catch { return [] }
}

function scalar(db, sql) {
  try { return Number(Object.values(db.prepare(sql).get() ?? {})[0] ?? 0) } catch { return null }
}

function countTables(db) {
  const counts = {}
  for (const name of tableNames(db)) counts[name] = scalar(db, 'SELECT COUNT(*) AS n FROM "' + name.replace(/"/g, '""') + '"') ?? 0
  return counts
}

/** 逐表不变量：主表行数、外键、孤儿关系/别名/实体元数据、条目 revision 一致性。 */
export function inspectStoreInvariants(db) {
  const checks = []
  const integrity = []
  try { for (const row of db.prepare('PRAGMA integrity_check').all()) integrity.push(String(Object.values(row)[0])) } catch (error) { integrity.push(String(error?.message ?? error)) }
  checks.push({ name: 'integrity_check', ok: integrity.length > 0 && integrity.every((item) => item.toLowerCase() === 'ok'), detail: integrity.join('; ') })
  let fk = []
  try { fk = db.prepare('PRAGMA foreign_key_check').all() } catch (error) { fk = [{ error: String(error?.message ?? error) }] }
  checks.push({ name: 'foreign_key_check', ok: fk.length === 0, detail: fk.length === 0 ? 'ok' : JSON.stringify(fk.slice(0, 10)) })
  const has = (table) => Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table))
  const addCountCheck = (name, sql, expectZero = true) => {
    const value = scalar(db, sql)
    checks.push({ name, ok: value != null && (expectZero ? value === 0 : value > 0), detail: value == null ? 'not-applicable' : String(value) })
  }
  if (has('entries')) addCountCheck('entries_orphan_parent', 'SELECT COUNT(*) AS n FROM entries e LEFT JOIN entries p ON p.sid=e.parent_sid WHERE e.parent_sid IS NOT NULL AND p.sid IS NULL')
  if (has('relations')) addCountCheck('relations_orphan_endpoints', 'SELECT COUNT(*) AS n FROM relations r LEFT JOIN entries a ON a.sid=r.source_sid LEFT JOIN entries b ON b.sid=r.target_sid WHERE a.sid IS NULL OR b.sid IS NULL')
  if (has('aliases') && has('entries')) addCountCheck('aliases_orphan_sid', 'SELECT COUNT(*) AS n FROM aliases al LEFT JOIN entries e ON e.sid=al.sid WHERE e.sid IS NULL')
  if (has('entity_meta') && has('entries')) addCountCheck('entity_meta_orphan_sid', 'SELECT COUNT(*) AS n FROM entity_meta m LEFT JOIN entries e ON e.sid=m.sid WHERE e.sid IS NULL')
  if (has('entries') && has('revisions')) {
    const value = scalar(db, 'SELECT COUNT(*) AS n FROM entries e WHERE e.current_rev > COALESCE((SELECT MAX(rev) FROM revisions r WHERE r.entry_key=e.entry_key), 0)')
    checks.push({ name: 'entries_current_rev_gt_max_revision', ok: value === 0, detail: String(value) })
  }
  const counts = countTables(db)
  return { ok: checks.every((check) => check.ok), checks, counts, tables: Object.keys(counts).length }
}

/** 在线备份：用源连接执行 VACUUM INTO 临时文件；校验完整性/逐表行数/外键后才原子改名到目标。 */
export function backupStoreOnline(db, { target, fsPort, dbPort } = {}) {
  if (!db) throw new Error('backupStoreOnline 需要源数据库连接')
  if (!target) throw new Error('backupStoreOnline 需要 target')
  if (!fsPort || !dbPort?.openStore || !dbPort?.closeStore) throw new Error('backupStoreOnline 需要 fs/db 端口')
  const tmp = String(target) + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 8)
  fsPort.mkdirSync(path.dirname(target), { recursive: true })
  try { if (fsPort.existsSync(tmp)) fsPort.unlinkSync(tmp) } catch { /* ignore */ }
  try {
    db.exec('VACUUM INTO \'' + quoteSqlPath(tmp) + '\'')
    const backup = dbPort.openStore({ file: tmp, readOnly: true, create: false })
    let invariant
    try { invariant = inspectStoreInvariants(backup) } finally { try { dbPort.closeStore(backup) } catch { /* ignore */ } }
    if (!invariant.ok) throw new Error('备份不变量校验失败：' + invariant.checks.filter((check) => !check.ok).map((check) => check.name).join('、'))
    const live = inspectStoreInvariants(db)
    const diffs = []
    for (const [name, count] of Object.entries(live.counts)) if (Number(invariant.counts[name] ?? -1) !== Number(count)) diffs.push(name + ':' + count + '!=' + (invariant.counts[name] ?? 'missing'))
    if (diffs.length > 0) throw new Error('备份与源库逐表行数不一致：' + diffs.slice(0, 8).join('、'))
    if (fsPort.existsSync(target)) fsPort.unlinkSync(target)
    fsPort.renameSync(tmp, target)
    return { ok: true, target, method: 'VACUUM INTO', bytes: fsPort.statSync(target).size, tables: invariant.tables, counts: invariant.counts, invariants: invariant, liveInvariants: live }
  } catch (error) {
    try { if (fsPort.existsSync(tmp)) fsPort.unlinkSync(tmp) } catch { /* ignore */ }
    throw error
  }
}
