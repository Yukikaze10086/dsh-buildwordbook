#!/usr/bin/env node
// D4 人工恢复入口：默认 dry-run；--apply 才把 apply-journal 目标恢复为 before。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { listPendingApplyRecovery, inspectApplyRecovery, recoverApplyBatch } from '../src/application/apply/recovery.mjs'
import { nodeFilePort, nodeHashPort } from '../src/infrastructure/fs/index.mjs'
import * as pluginDb from '../src/infrastructure/plugin-db/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
function parse(argv) {
  const out = { apply: false, json: false, dataDir: null, workspace: null, batch: null }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--apply') out.apply = true
    else if (arg === '--json') out.json = true
    else if (arg === '--dataDir' || arg === '--data-dir') out.dataDir = argv[++i] ?? null
    else if (arg === '--workspace' || arg === '--cwd') out.workspace = argv[++i] ?? null
    else if (arg === '--batch' || arg === '--batchId') out.batch = argv[++i] ?? null
    else if (arg === '--help' || arg === '-h') out.help = true
  }
  return out
}

const args = parse(process.argv.slice(2))
if (args.help) {
  console.log('用法：node scripts/recover-apply.mjs --dataDir <插件数据目录> [--workspace <工作区>] [--batch <batchId>] [--apply] [--json]')
  console.log('不带 --batch：列出待恢复批次。带 --batch：默认 dry-run 对账；--apply 才恢复 before。')
  process.exit(0)
}
if (!args.dataDir) {
  console.error('缺少 --dataDir（插件数据目录，位于工作区之外）')
  process.exit(2)
}
const dataDir = path.resolve(args.dataDir)
const workspace = args.workspace ? path.resolve(args.workspace) : null
const ports = { fs: nodeFilePort, hash: nodeHashPort, pluginDb }
try {
  let result
  if (!args.batch) {
    result = { ok: true, pending: listPendingApplyRecovery({ dataDir, cwd: workspace, ports }) }
  } else if (!args.apply) {
    result = { ok: true, dryRun: true, inspection: inspectApplyRecovery({ dataDir, batchId: args.batch, ports }) }
  } else {
    result = recoverApplyBatch({ dataDir, batchId: args.batch, apply: true, ports })
  }
  if (args.json) console.log(JSON.stringify(result, null, 2))
  else if (!args.batch) {
    const pending = result.pending ?? []
    console.log(pending.length ? `待恢复批次 ${pending.length} 个：` : '没有待恢复的 apply 批次。')
    for (const item of pending) console.log(`- ${item.batchId} · ${item.status} · ${item.source} · 可恢复=${item.recoveryAvailable} · 目标 ${item.targetCount} · ${item.cwd ?? ''}`)
    if (pending.some((item) => item.recoveryAvailable)) console.log('下一步：对可恢复批次先 dry-run，再 --apply：node scripts/recover-apply.mjs --dataDir <dir> --batch <id> --apply')
    else if (pending.length) console.log('这些批次没有持久 journal，只能按 docs/runbooks/apply-recovery.md 人工核对目标文件/DB/台账，勿宣称自动恢复。')
  } else {
    console.log(JSON.stringify(result, null, 2))
  }
  process.exit(result.ok === false ? 1 : 0)
} catch (error) {
  console.error(String(error?.message ?? error))
  process.exit(1)
}
