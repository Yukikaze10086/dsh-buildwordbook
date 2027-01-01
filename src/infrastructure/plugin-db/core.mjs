// 插件控制面数据库（2026-12-24）。
//
// 边界：
//   · 这里存运行、任务、交接/委托幂等、用量、余额快照、审批和审计；
//   · 不存 canon 正文、不替代每组 设定.db、不替代工作区用户可见台账；
//   · 数据库必须放在插件 dataDir（不能在工作区内）；数据库损坏不应影响读 canon。
//
// 连接只能通过 src/infrastructure/sqlite/index.mjs 的 openControlDatabase 创建；
// 业务模块不直接 `new DatabaseSync`，也不暴露任意 SQL 给 agent。

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { assertDataDirSafe } from '../fs/index.mjs'
import { CODES, wbError } from '../../kernel/index.mjs'
import {
  closeControlDatabase,
  openControlDatabase,
  withWriteTx,
} from '../sqlite/index.mjs'

export const PLUGIN_DB_FILE = 'worldbook-plugin.db'
export const PLUGIN_DB_SCHEMA_VERSION = 6

const DDL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  root_path TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS bindings (
  session_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  group_id TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS session_states (
  session_id TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES workspaces(id),
  cwd TEXT NOT NULL,
  group_id TEXT,
  taskbook_path TEXT,
  taskbook_sha256 TEXT,
  taskbook_group_id TEXT,
  taskbook_at TEXT,
  checked_json TEXT,
  checked_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pdb_session_states_taskbook ON session_states(cwd, taskbook_sha256);

CREATE TABLE IF NOT EXISTS declarations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT,
  group_id TEXT,
  path TEXT NOT NULL,
  intent TEXT NOT NULL,
  authority TEXT NOT NULL,
  status TEXT,
  item_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pdb_declarations_workspace ON declarations(workspace_id, group_id);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  group_id TEXT,
  session_id TEXT,
  goal_text TEXT,
  taskbook_path TEXT,
  mode TEXT,
  tier TEXT,
  desired_provider TEXT,
  desired_model TEXT,
  desired_effort TEXT,
  actual_provider TEXT,
  actual_model TEXT,
  actual_effort TEXT,
  experts_json TEXT,
  contract_json TEXT,
  budget_tokens INTEGER CHECK (budget_tokens IS NULL OR budget_tokens >= 0),
  budget_cny REAL CHECK (budget_cny IS NULL OR budget_cny >= 0),
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  parent_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  spec_json TEXT,
  source_path TEXT,
  source_range TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts >= 0),
  lease_owner TEXT,
  lease_until TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  error_code TEXT,
  error_text TEXT
);

CREATE INDEX IF NOT EXISTS idx_pdb_tasks_run ON tasks(run_id, status);
CREATE INDEX IF NOT EXISTS idx_pdb_tasks_lease ON tasks(status, lease_until);

CREATE TABLE IF NOT EXISTS task_edges (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  from_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  to_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  PRIMARY KEY (from_task_id, to_task_id)
);

CREATE INDEX IF NOT EXISTS idx_pdb_task_edges_to ON task_edges(to_task_id);

CREATE TABLE IF NOT EXISTS task_receipts (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL,
  validator TEXT NOT NULL,
  validator_version TEXT NOT NULL,
  artifact_paths_json TEXT NOT NULL,
  artifact_digest TEXT,
  error_code TEXT,
  error_text TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pdb_receipts_task ON task_receipts(task_id, created_at);

CREATE TABLE IF NOT EXISTS run_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  actor TEXT,
  data_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pdb_run_events_run ON run_events(run_id, id);

CREATE TABLE IF NOT EXISTS expert_activations (
  id TEXT PRIMARY KEY,
  run_id TEXT,
  role TEXT NOT NULL,
  child_session_id TEXT,
  label TEXT,
  status TEXT NOT NULL,
  handoff_path TEXT,
  handoff_sha256 TEXT,
  restart_json TEXT,
  keep_alive INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  released_at TEXT
);

CREATE TABLE IF NOT EXISTS trusted_handoffs (
  handoff_path TEXT PRIMARY KEY,
  run_id TEXT,
  handoff_sha256 TEXT NOT NULL,
  workspace_id TEXT,
  group_id TEXT,
  owner_session_id TEXT,
  started_roles_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delegations (
  id TEXT PRIMARY KEY,
  run_id TEXT,
  session_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  workspace_id TEXT,
  group_id TEXT,
  handoff_path TEXT,
  handoff_sha256 TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (session_id, request_id)
);


CREATE TABLE IF NOT EXISTS usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  session_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  pricing_model TEXT,
  reasoning_effort TEXT,
  parent_session_id TEXT,
  root_session_id TEXT,
  role TEXT,
  tier TEXT,
  currency TEXT,
  price_known INTEGER,
  official_list_price INTEGER,
  route_matched INTEGER,
  price_source TEXT,
  verified_at TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cache_read_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
  cache_write_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_write_tokens >= 0),
  reasoning_tokens INTEGER NOT NULL DEFAULT 0 CHECK (reasoning_tokens >= 0),
  cost_estimate REAL CHECK (cost_estimate IS NULL OR cost_estimate >= 0),
  price_version TEXT,
  recorded_at TEXT NOT NULL,
  UNIQUE (session_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_pdb_usage_run ON usage_events(run_id);
CREATE INDEX IF NOT EXISTS idx_pdb_usage_session ON usage_events(session_id, recorded_at);

CREATE TABLE IF NOT EXISTS cost_estimates (
  id TEXT PRIMARY KEY,
  run_id TEXT,
  scenario TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  reasoning_effort TEXT,
  low_cny REAL CHECK (low_cny IS NULL OR low_cny >= 0),
  high_cny REAL CHECK (high_cny IS NULL OR high_cny >= 0),
  price_version TEXT,
  inputs_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS balance_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_key TEXT,
  currency TEXT,
  balance REAL,
  bonus_json TEXT,
  status TEXT NOT NULL,
  error_text TEXT,
  queried_at TEXT NOT NULL,
  source TEXT
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  subject_digest TEXT,
  decision TEXT NOT NULL,
  note TEXT,
  decided_by TEXT NOT NULL,
  decided_at TEXT NOT NULL,
  expires_at TEXT
);



CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT,
  run_id TEXT,
  session_id TEXT,
  actor TEXT,
  type TEXT NOT NULL,
  data_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pdb_audit_type ON audit_events(type, id);
CREATE INDEX IF NOT EXISTS idx_pdb_audit_run ON audit_events(run_id, id);

CREATE TABLE IF NOT EXISTS optimizer_signals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  run_id TEXT,
  session_id TEXT,
  handoff_path TEXT,
  ledger_path TEXT,
  ledger_sha256 TEXT,
  finalize_digest TEXT,
  item_count INTEGER NOT NULL DEFAULT 0,
  pending_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  seen_at TEXT,
  acknowledged_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_pdb_optimizer_signals_pending
  ON optimizer_signals(status, created_at DESC);

CREATE TABLE IF NOT EXISTS completer_grants (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  run_id TEXT,
  session_id TEXT,
  handoff_path TEXT NOT NULL,
  decision_ref TEXT NOT NULL,
  scope_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS apply_grants (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  run_id TEXT,
  session_id TEXT,
  ledger_path TEXT NOT NULL,
  ledger_sha256 TEXT NOT NULL,
  item_ids_json TEXT NOT NULL,
  options_json TEXT NOT NULL,
  scope_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pdb_apply_grants_pending
  ON apply_grants(consumed_at, expires_at);

CREATE TABLE IF NOT EXISTS apply_batches (
  id TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES apply_grants(id),
  ledger_path TEXT NOT NULL,
  ledger_sha256 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  started_at TEXT,
  finished_at TEXT,
  created_by TEXT NOT NULL,
  error_code TEXT,
  error_text TEXT,
  result_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pdb_apply_batches_ledger
  ON apply_batches(ledger_path, created_at DESC);

CREATE TABLE IF NOT EXISTS apply_results (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES apply_batches(id),
  item_id TEXT,
  target_kind TEXT,
  target_key TEXT,
  field TEXT,
  option TEXT,
  expected_hash TEXT,
  before_hash TEXT,
  after_hash TEXT,
  status TEXT NOT NULL,
  receipt_json TEXT,
  error_text TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pdb_apply_results_batch
  ON apply_results(batch_id, created_at);

CREATE TABLE IF NOT EXISTS work_tickets (
  ticket_key TEXT PRIMARY KEY,
  cwd TEXT,
  file TEXT,
  holder_json TEXT,
  waiting_json TEXT,
  history_json TEXT,
  updated_at TEXT NOT NULL
);

-- 查询路径索引（2026-12-28 数据库审计补；CREATE INDEX IF NOT EXISTS 幂等，不需升 schema 版本）
CREATE INDEX IF NOT EXISTS idx_pdb_runs_workspace ON runs(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_pdb_runs_session ON runs(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_pdb_runs_status ON runs(status, updated_at);
CREATE INDEX IF NOT EXISTS idx_pdb_tasks_parent ON tasks(parent_task_id);
CREATE INDEX IF NOT EXISTS idx_pdb_run_events_task ON run_events(task_id);
CREATE INDEX IF NOT EXISTS idx_pdb_usage_task ON usage_events(task_id);
CREATE INDEX IF NOT EXISTS idx_pdb_usage_route ON usage_events(provider, model, recorded_at);
CREATE INDEX IF NOT EXISTS idx_pdb_balance_time ON balance_snapshots(queried_at);
CREATE INDEX IF NOT EXISTS idx_pdb_approvals_run ON approvals(run_id, task_id);
CREATE INDEX IF NOT EXISTS idx_pdb_approvals_expiry ON approvals(expires_at);
CREATE INDEX IF NOT EXISTS idx_pdb_apply_grants_workspace ON apply_grants(workspace_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_pdb_audit_workspace ON audit_events(workspace_id, id);
CREATE INDEX IF NOT EXISTS idx_pdb_audit_session ON audit_events(session_id, id);

CREATE TABLE IF NOT EXISTS inventory_snapshots (
  workspace_id TEXT NOT NULL,
  group_id TEXT NOT NULL DEFAULT '*',
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, group_id, kind)
);
`

export function nowIso(now) {
  if (typeof now === 'function') return now()
  return now ?? new Date().toISOString()
}

export function json(value) {
  return value === undefined ? null : JSON.stringify(value)
}

export function idOr(prefix, supplied) {
  return supplied ? String(supplied) : `${prefix}-${crypto.randomUUID()}`
}

export function asInt(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

const EXTERNAL_REF_WORKSPACE = '__external_refs__'

/** 外部委托 run 可能尚未写入控制面 runs；usage/approval/run_event 引用它时补一条占位运行，保证 FK 且保留归因。 */
export function ensureRunRef(db, runId, now = null) {
  if (runId == null || runId === '') return null
  const id = String(runId)
  if (db.prepare('SELECT id FROM runs WHERE id = ?').get(id)) return id
  const at = nowIso(now)
  db.prepare('INSERT OR IGNORE INTO workspaces(id, root_path, created_at, updated_at) VALUES (?, ?, ?, ?)').run(EXTERNAL_REF_WORKSPACE, EXTERNAL_REF_WORKSPACE, at, at)
  db.prepare("INSERT OR IGNORE INTO runs(id, workspace_id, status, created_at, updated_at) VALUES (?, ?, 'external', ?, ?)").run(id, EXTERNAL_REF_WORKSPACE, at, at)
  return id
}

export function taskRefOrNull(db, taskId) {
  if (taskId == null || taskId === '') return null
  const id = String(taskId)
  return db.prepare('SELECT id FROM tasks WHERE id = ?').get(id) ? id : null
}

export function pluginDbPath(dataDir) {
  if (!dataDir) {
    throw wbError(CODES.CONTROL_DIR_UNSAFE, '插件控制面数据库需要 config.dataDir。', {
      hint: '把插件数据目录设在 DSH profile 下、工作区之外。',
    })
  }
  return path.join(path.resolve(String(dataDir)), PLUGIN_DB_FILE)
}

/**
 * 打开/创建插件控制面库。数据目录必须在工作区外（复用 control-plane 守卫）。
 * @param {{dataDir?: string, file?: string, readOnly?: boolean, roots?: string[], now?: string|Function}} opts
 */
export function openPluginDb({ dataDir = null, file = null, readOnly = false, roots = [], now = null } = {}) {
  const target = file ? path.resolve(String(file)) : pluginDbPath(dataDir)
  if (dataDir) {
    assertDataDirSafe({ dataDir: path.dirname(target), roots, label: '插件控制面数据库' })
  }
  if (readOnly && !fs.existsSync(target)) {
    throw wbError(CODES.NOT_FOUND, `插件控制面数据库不存在：${target}`)
  }
  const existedBefore = fs.existsSync(target)
  const db = openControlDatabase({ file: target, readOnly })
  try {
    if (!readOnly) {
      if (existedBefore && needsConstraintMigration(db)) backupPluginDbBeforeMigration(db, target)
      ensurePluginSchema(db, { now })
    } else assertPluginSchemaVersion(db)
    return db
  } catch (error) {
    closeControlDatabase(db)
    throw error
  }
}

export function closePluginDb(db) {
  closeControlDatabase(db)
}

export function pluginSchemaVersionOf(db) {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()
  return row ? Number(row.value) : 0
}

function assertPluginSchemaVersion(db) {
  const version = pluginSchemaVersionOf(db)
  if (version !== PLUGIN_DB_SCHEMA_VERSION) {
    throw wbError(
      CODES.SCHEMA_TOO_OLD,
      `插件控制面数据库版本是 ${version || '未知'}，要求 ${PLUGIN_DB_SCHEMA_VERSION}。`,
      { hint: '先运行插件控制面数据库迁移；不要用旧版本库直接恢复运行状态。' },
    )
  }
}

/** 创建 schema；版本不匹配时 fail closed，不自动改旧库。 */
/** v3: usage_events 增加父子/专家与价格归因列；旧库按 PRAGMA table_info 原地 ALTER，缺哪列补哪列。 */
function ensureUsageV3Columns(db) {
  const cols = new Set(db.prepare('PRAGMA table_info(usage_events)').all().map((row) => row.name))
  const defs = [
    ['pricing_model', 'TEXT'], ['parent_session_id', 'TEXT'], ['root_session_id', 'TEXT'],
    ['role', 'TEXT'], ['tier', 'TEXT'], ['currency', 'TEXT'],
    ['price_known', 'INTEGER'], ['official_list_price', 'INTEGER'], ['route_matched', 'INTEGER'],
    ['price_source', 'TEXT'], ['verified_at', 'TEXT'],
  ]
  for (const [name, type] of defs) {
    if (!cols.has(name)) db.exec(`ALTER TABLE usage_events ADD COLUMN ${name} ${type}`)
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_pdb_usage_tree ON usage_events(root_session_id, parent_session_id)')
}

/** 判断库里是否缺 v4 约束（FK/CHECK）或尚未打约束迁移标记。 */
function quoteIdent(name) { return '"' + String(name).replace(/"/g, '""') + '"' }
function tableSqlOf(db, name) {
  try { return db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name = ?").get(name)?.sql ?? '' } catch { return '' }
}

function needsConstraintMigration(db) {
  try {
    const marker = db.prepare("SELECT value FROM meta WHERE key = 'plugin_db_constraints_v4'").get()?.value
    if (marker !== '1') return true
  } catch { return true }
  const checks = {
    runs: ['CHECK (budget_tokens'],
    tasks: ['REFERENCES tasks', 'CHECK (attempts'],
    run_events: ['REFERENCES tasks'],
    usage_events: ['REFERENCES runs', 'CHECK (input_tokens'],
    approvals: ['REFERENCES runs'],
    cost_estimates: ['CHECK (low_cny'],
  }
  for (const [name, needles] of Object.entries(checks)) {
    const sql = tableSqlOf(db, name)
    if (!sql || !needles.every((needle) => sql.includes(needle))) return true
  }
  return false
}

function backupPluginDbBeforeMigration(db, target) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backup = `${target}.bak-${stamp}-${Math.random().toString(36).slice(2, 7)}`
  try {
    // VACUUM INTO 生成一致的单文件快照（包含 WAL 中已提交事务），不依赖复制主库/旁路文件。
    db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`)
  } catch (error) {
    throw wbError(CODES.INTERNAL_ERROR, `控制面数据库迁移前备份失败，已中止迁移：${error?.message ?? error}`, { hint: '原库未改动；请检查磁盘空间/权限后重试。' })
  }
  let check = null
  try {
    check = openControlDatabase({ file: backup, readOnly: true })
    const integrity = check.prepare('PRAGMA integrity_check').get()
    const value = integrity ? Object.values(integrity)[0] : 'unknown'
    if (String(value).toLowerCase() !== 'ok') throw new Error(`备份 integrity_check=${value}`)
  } catch (error) {
    throw wbError(CODES.INTERNAL_ERROR, `控制面数据库迁移前备份校验失败，已中止迁移：${error?.message ?? error}`, { hint: '已保留原库与备份文件供人工排查。' })
  } finally {
    if (check) { try { closeControlDatabase(check) } catch { /* ignore */ } }
  }
  return backup
}

function cleanOrphanOptionalRefs(db, oldTables) {
  const old = new Set(oldTables)
  const fix = (oldName, column, parentName) => {
    if (!old.has(oldName) || !old.has(parentName)) return
    try {
      db.exec(`UPDATE ${quoteIdent(oldName)} SET ${quoteIdent(column)} = NULL WHERE ${quoteIdent(column)} IS NOT NULL AND ${quoteIdent(column)} NOT IN (SELECT id FROM ${quoteIdent(parentName)})`)
    } catch { /* 旧表可能无该列 */ }
  }
  // 外部委托 run 的归因必须保留：先给孤儿 run_id 补占位 runs，再清理孤儿任务引用。
  const at = nowIso(null)
  const runIds = new Set()
  if (old.has('runs')) {
    for (const [table, column] of [['usage_events', 'run_id'], ['run_events', 'run_id'], ['approvals', 'run_id']]) {
      if (!old.has(table)) continue
      try { for (const row of db.prepare(`SELECT DISTINCT ${quoteIdent(column)} AS id FROM ${quoteIdent(table)} WHERE ${quoteIdent(column)} IS NOT NULL`).all()) runIds.add(String(row.id)) } catch { /* 旧表可能无该列 */ }
    }
    try { db.prepare('INSERT OR IGNORE INTO workspaces(id, root_path, created_at, updated_at) VALUES (?, ?, ?, ?)').run('__external_refs__', '__external_refs__', at, at) } catch { /* ignore */ }
    for (const id of runIds) {
      if (db.prepare('SELECT id FROM runs WHERE id = ?').get(id)) continue
      try { db.prepare("INSERT OR IGNORE INTO runs(id, workspace_id, status, created_at, updated_at) VALUES (?, ?, 'external', ?, ?)").run(id, '__external_refs__', at, at) } catch { /* ignore */ }
    }
  }
  // 占位失败时仍要保证外键可通过：兜底把残余孤儿 run_id 置 NULL（占位成功时不会命中）。
  fix('usage_events', 'run_id', 'runs')
  fix('run_events', 'run_id', 'runs')
  fix('approvals', 'run_id', 'runs')
  fix('tasks', 'parent_task_id', 'tasks')
  fix('run_events', 'task_id', 'tasks')
  fix('usage_events', 'task_id', 'tasks')
  fix('approvals', 'task_id', 'tasks')
}

function sanitizeOldConstraintValues(db, oldTables) {
  const old = new Set(oldTables)
  const updates = [
    ['runs', 'budget_tokens = 0 WHERE budget_tokens < 0'],
    ['runs', 'budget_cny = 0 WHERE budget_cny < 0'],
    ['tasks', 'attempts = 0 WHERE attempts < 0'],
    ['tasks', 'max_attempts = 3 WHERE max_attempts < 0'],
    ['usage_events', 'input_tokens = 0 WHERE input_tokens < 0'],
    ['usage_events', 'output_tokens = 0 WHERE output_tokens < 0'],
    ['usage_events', 'cache_read_tokens = 0 WHERE cache_read_tokens < 0'],
    ['usage_events', 'cache_write_tokens = 0 WHERE cache_write_tokens < 0'],
    ['usage_events', 'reasoning_tokens = 0 WHERE reasoning_tokens < 0'],
    ['usage_events', 'cost_estimate = NULL WHERE cost_estimate < 0'],
    ['cost_estimates', 'low_cny = NULL WHERE low_cny < 0'],
    ['cost_estimates', 'high_cny = NULL WHERE high_cny < 0'],
  ]
  for (const [table, clause] of updates) {
    if (!old.has(table)) continue
    try { db.exec(`UPDATE ${quoteIdent(table)} SET ${clause}`) } catch { /* 旧表可能无该列 */ }
  }
}

/** 把旧表整体重建为 DDL 定义（FK/CHECK 补齐）；数据按共同列原样搬迁，索引重建，孤儿可选外键先置 NULL。 */
function rebuildPluginTables(db) {
  const oldTables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((row) => String(row.name))
  if (oldTables.length === 0) { db.exec(DDL); return { rebuilt: false, tables: [] } }
  const oldNames = new Map(oldTables.map((name) => [name, `__wbmig_${name}`]))
  cleanOrphanOptionalRefs(db, oldTables)
  sanitizeOldConstraintValues(db, oldTables)
  for (const [name, tmp] of oldNames) db.exec(`ALTER TABLE ${quoteIdent(name)} RENAME TO ${quoteIdent(tmp)}`)
  db.exec(DDL)
  const newTables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((row) => String(row.name)))
  for (const [name, tmp] of oldNames) {
    if (!newTables.has(name)) continue
    const oldCols = new Set(db.prepare(`PRAGMA table_info(${quoteIdent(tmp)})`).all().map((row) => String(row.name)))
    const newCols = db.prepare(`PRAGMA table_info(${quoteIdent(name)})`).all().map((row) => String(row.name))
    const common = newCols.filter((col) => oldCols.has(col))
    if (common.length === 0) continue
    const colList = common.map(quoteIdent).join(', ')
    db.exec(`INSERT INTO ${quoteIdent(name)} (${colList}) SELECT ${colList} FROM ${quoteIdent(tmp)}`)
  }
  for (const tmp of oldNames.values()) db.exec(`DROP TABLE ${quoteIdent(tmp)}`)
  db.exec(DDL)
  return { rebuilt: true, tables: oldTables }
}

/** 创建/升级 schema；旧 v1/v2/v3/v4 库在事务内校验并迁移，未知新版本 fail closed。 */
export function ensurePluginSchema(db, { now = null } = {}) {
  const at = nowIso(now)
  const migrations = needsConstraintMigration(db)
  if (migrations) {
    db.exec('PRAGMA foreign_keys = OFF')
    try { db.exec('PRAGMA legacy_alter_table = ON') } catch { /* older SQLite */ }
  }
  try {
    withWriteTx(db, () => {
      db.exec(DDL)
      const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()
      const version = row ? Number(row.value) : 0
      if (version > PLUGIN_DB_SCHEMA_VERSION) {
        throw wbError(CODES.SCHEMA_TOO_OLD, `插件控制面数据库版本 ${version} 高于当前 ${PLUGIN_DB_SCHEMA_VERSION}，请升级插件，不要降级打开。`, { hint: '保留新库并换用匹配版本的插件。' })
      }
      if (version && version !== PLUGIN_DB_SCHEMA_VERSION && version < 1) {
        throw wbError(CODES.SCHEMA_TOO_OLD, `插件控制面数据库版本 ${version} 无法迁移。`)
      }
      ensureUsageV3Columns(db)
      if (version && version < 4) {
        for (const legacyTable of ['idempotency_keys', 'service_groups', 'settings']) {
          db.exec(`DROP TABLE IF EXISTS ${legacyTable}`)
        }
      }
      if (migrations) {
        rebuildPluginTables(db)
        ensureUsageV3Columns(db)
        const violations = db.prepare('PRAGMA foreign_key_check').all()
        if (violations.length > 0) {
          throw wbError(CODES.INTERNAL_ERROR, `插件控制面数据库迁移后外键检查未通过（${violations.length} 条）。`, { hint: '原库已备份；请保留现场并人工核对孤儿引用。', data: { violations: violations.slice(0, 10) } })
        }
        const integrity = db.prepare('PRAGMA integrity_check').get()
        const integrityValue = integrity ? Object.values(integrity)[0] : 'unknown'
        if (String(integrityValue).toLowerCase() !== 'ok') {
          throw wbError(CODES.INTERNAL_ERROR, `插件控制面数据库迁移后 integrity_check 未通过：${integrityValue}`, { hint: '原库已备份；请保留现场并人工核对。' })
        }
      }
      if (!version) {
        db.prepare("INSERT INTO meta(key, value) VALUES ('schema_version', ?)").run(String(PLUGIN_DB_SCHEMA_VERSION))
        db.prepare("INSERT INTO meta(key, value) VALUES ('created_at', ?)").run(at)
      } else if (version !== PLUGIN_DB_SCHEMA_VERSION) {
        db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(String(PLUGIN_DB_SCHEMA_VERSION))
        const key = `migrated_from_v${version}_at`
        db.prepare(`INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, at)
      }
      db.prepare("INSERT INTO meta(key, value) VALUES ('plugin_db_constraints_v4', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run()
      db.prepare("INSERT INTO meta(key, value) VALUES ('last_opened_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(at)
    })
  } finally {
    if (migrations) {
      try { db.exec('PRAGMA legacy_alter_table = OFF') } catch { /* ignore */ }
      try { db.exec('PRAGMA foreign_keys = ON') } catch { /* ignore */ }
    }
  }
}

/* ═══════════ optimizer 完成信号 / apply 控制面 ═══════════ */
