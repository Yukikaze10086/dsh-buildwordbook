// A01：对一个组库做在线备份（VACUUM INTO）并校验逐表不变量；默认写入 <store>.bak-<timestamp>。
import fs from 'node:fs'
import path from 'node:path'
import { openStore, closeStore, backupStoreOnline } from '../src/infrastructure/sqlite/index.mjs'

function arg(name) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] ?? '' : '' }
const store = arg('--store')
if (!store) { console.error('用法：node scripts/backup-store.mjs --store <组库路径> [--out <备份路径>]'); process.exit(2) }
const source = path.resolve(store)
if (!fs.existsSync(source)) { console.error('源库不存在：' + source); process.exit(2) }
const out = arg('--out') ? path.resolve(arg('--out')) : source + '.bak-' + new Date().toISOString().replace(/[:.]/g, '-')
let db = null
try {
  db = openStore({ file: source, readOnly: false, create: false })
  const result = backupStoreOnline(db, { target: out, fsPort: fs, dbPort: { openStore, closeStore } })
  console.log(JSON.stringify({ ok: result.ok, target: result.target, bytes: result.bytes, method: result.method, tables: result.tables, counts: result.counts, invariants: result.invariants.checks }, null, 2))
} catch (error) {
  console.error('在线备份失败：' + String(error?.message ?? error))
  process.exitCode = 1
} finally {
  try { if (db) closeStore(db) } catch { /* ignore */ }
}
