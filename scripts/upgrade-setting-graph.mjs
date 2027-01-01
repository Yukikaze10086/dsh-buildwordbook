#!/usr/bin/env node
// schema v6 -> v7 / 旧 relations -> setting_graph 升级脚本（2026-12-21）。
//
// 用法：
//   node scripts/upgrade-setting-graph.mjs --workspace <工作区> [--studio 大肥鱼工作室] [--apply] [--rebuild]
//   node scripts/upgrade-setting-graph.mjs --db <某个 设定.db/设定条目.db> [--apply] [--rebuild]
//
// 默认 dry-run（只读，不打开写连接）；--apply 才迁移。
// --apply 通过 openStore 触发 ensureSchema：v6 自动建 setting_graph 并从旧 relations 灌入载荷。
// --rebuild 额外用当前 relations 刷新 setting_graph 的 setting-relation 部分（保留框架节点/边/标注）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { openStore, closeStore } from '../src/infrastructure/sqlite/index.mjs'
import { SCHEMA_VERSION } from '../src/infrastructure/sqlite/index.mjs'
import {
  ensureSettingGraph,
  rebuildSettingGraphFromLegacy,
  settingGraphSummary,
} from '../src/infrastructure/sqlite/index.mjs'

const STORE_NAMES = new Set(['设定.db', '设定条目.db'])

function parseArgs(argv) {
  const args = { workspace: null, studio: '大肥鱼工作室', dbs: [], apply: false, rebuild: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--workspace' || arg === '-w') args.workspace = argv[++i] ?? null
    else if (arg === '--studio') args.studio = argv[++i] ?? '大肥鱼工作室'
    else if (arg === '--db') args.dbs.push(argv[++i] ?? null)
    else if (arg === '--apply') args.apply = true
    else if (arg === '--rebuild') args.rebuild = true
    else if (arg === '--help' || arg === '-h') args.help = true
  }
  args.dbs = args.dbs.filter(Boolean)
  return args
}

/** 在 studio 目录下查找工作库（排除 成品/_store 快照和备份）。 */
export function findWorkspaceDbs(workspace, { studio = '大肥鱼工作室' } = {}) {
  const root = path.resolve(String(workspace ?? ''), studio)
  const out = []
  if (!root || !fs.existsSync(root)) return out
  const walk = (dir) => {
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === '成品' || entry.name === '_store' || entry.name.startsWith('.') || entry.name.includes('.bak')) continue
        walk(abs)
        continue
      }
      if (entry.isFile() && STORE_NAMES.has(entry.name)) out.push(abs)
    }
  }
  walk(root)
  return out.sort()
}

function inspectReadOnly(file) {
  let db = null
  try {
    db = new DatabaseSync(file, { readOnly: true })
    const version = db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value ?? null
    const hasGraph = Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='setting_graph'").get())
    const hasRelations = Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='relations'").get())
    const relations = hasRelations ? Number(db.prepare('SELECT COUNT(*) AS n FROM relations').get()?.n ?? 0) : 0
    let graph = null
    if (hasGraph) {
      const row = db.prepare("SELECT rev, payload FROM setting_graph WHERE graph_key='setting-graph' ORDER BY rev DESC LIMIT 1").get()
      if (row) {
        let payload = null
        try {
          payload = JSON.parse(row.payload)
        } catch {
          payload = null
        }
        graph = {
          rev: Number(row.rev),
          nodes: Array.isArray(payload?.nodes) ? payload.nodes.length : 0,
          edges: Array.isArray(payload?.edges) ? payload.edges.length : 0,
          tags: Array.isArray(payload?.tags) ? payload.tags.length : 0,
        }
      }
    }
    return { version: version === null ? null : Number(version), hasGraph, hasRelations, relations, graph }
  } catch (error) {
    return { error: error?.message ?? String(error) }
  } finally {
    try {
      db?.close()
    } catch {
      /* ignore */
    }
  }
}

/**
 * 对单个组库执行升级/重建。apply=false 时只读检查。
 * @returns {{file:string, action:string, before:object, after?:object}}
 */
export function upgradeOne(file, { apply = false, rebuild = false } = {}) {
  const before = inspectReadOnly(file)
  if (!apply) return { file, action: 'dry-run', before }
  const db = openStore({ file, create: false })
  try {
    let action = 'ensure-schema'
    if (rebuild) {
      rebuildSettingGraphFromLegacy(db, { actor: 'upgrade-script', reason: 'upgrade-setting-graph --rebuild' })
      action = 'rebuild-setting-graph'
    } else {
      const current = settingGraphSummary(db)
      if (!current.exists) {
        ensureSettingGraph(db, { actor: 'upgrade-script', reason: 'upgrade-setting-graph --apply' })
        action = 'seed-setting-graph'
      }
    }
    return { file, action, before, after: settingGraphSummary(db) }
  } finally {
    closeStore(db)
  }
}

export function upgradeSettingGraphs({ workspace = null, studio = '大肥鱼工作室', dbs = [], apply = false, rebuild = false } = {}) {
  const files = [...new Set([
    ...(workspace ? findWorkspaceDbs(workspace, { studio }) : []),
    ...(Array.isArray(dbs) ? dbs : []).map((file) => path.resolve(file)),
  ])]
  const results = []
  for (const file of files) {
    try {
      results.push(upgradeOne(file, { apply, rebuild }))
    } catch (error) {
      results.push({ file, action: 'error', error: error?.message ?? String(error) })
    }
  }
  return results
}

function fmt(value) {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  if (args.help) {
    console.log('用法：node scripts/upgrade-setting-graph.mjs --workspace <工作区> [--studio 大肥鱼工作室] [--apply] [--rebuild]')
    console.log('  或：node scripts/upgrade-setting-graph.mjs --db <设定.db> [--apply] [--rebuild]')
    console.log(`  schema 目标：v${SCHEMA_VERSION}（setting_graph 表 + relations 迁移）`)
    console.log('  默认 dry-run；--apply 才写库；--rebuild 用当前 relations 重建 setting-relation 边（保留框架/标注）')
    return 0
  }
  if (!args.workspace && args.dbs.length === 0) {
    console.error('缺少 --workspace 或 --db。用 --help 看用法。')
    return 2
  }
  if (args.rebuild && !args.apply) {
    console.error('--rebuild 需要同时加 --apply（否则是 dry-run，不做任何写操作）。')
    return 2
  }
  const results = upgradeSettingGraphs({
    workspace: args.workspace,
    studio: args.studio,
    dbs: args.dbs,
    apply: args.apply,
    rebuild: args.rebuild,
  })
  if (results.length === 0) {
    console.log('没有找到组库（检查 --workspace/--studio 或改用 --db）。')
    return 4
  }
  let failed = 0
  for (const result of results) {
    if (result.error) {
      failed += 1
      console.log(`✗ ${result.file}\n  ${result.error}`)
      continue
    }
    console.log(`${result.action === 'dry-run' ? '·' : '✓'} ${result.file} [${result.action}]`)
    console.log(`  升级前：${fmt(result.before)}`)
    if (result.after) console.log(`  升级后：${fmt(result.after)}`)
  }
  return failed > 0 ? 1 : 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
