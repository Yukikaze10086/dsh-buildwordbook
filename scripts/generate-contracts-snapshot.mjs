#!/usr/bin/env node
// 公共契约快照（G0/WP-00）：从当前运行时导出生成；任何漂移都让 conformance/verify 失败。
// 用法：node scripts/generate-contracts-snapshot.mjs --check | --write
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const SNAPSHOT_FILE = path.join(ROOT, 'test', 'conformance', 'contracts.snapshot.json')

export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key])
    return out
  }
  return value
}

export function snapshotText(value) {
  return JSON.stringify(canonicalize(value), null, 2) + '\n'
}

export async function buildContractSnapshot(root = ROOT) {
  const load = (rel) => import(pathToFileURL(path.join(root, rel)).href)
  // WP-01：公共契约从 kernel/domain 单一来源读取；实现层复用同一对象由 r1-kernel-contracts 守护。
  const { TOOL_CATALOG, PANEL_TOOL, CATEGORIES, PANEL_ACTIONS, PIPELINE_ALIASES, READONLY_PANEL_ACTIONS, FEATURE_ORDER } = await load('src/kernel/contracts/index.mjs')
  const { CODES, WARNING_CODES } = await load('src/kernel/errors.mjs')
  const { RUN_MODES, TIERS, TOOL_POLICY_LABELS } = await load('src/domain/policy/index.mjs')
  return {
    snapshotVersion: 1,
    source: 'runtime exports; WP-00 baseline; 2.2.1',
    toolsCount: TOOL_CATALOG.length,
    tools: TOOL_CATALOG.map((entry) => ({
      tool: entry.tool,
      category: entry.category,
      feature: entry.feature ?? null,
      actions: entry.actions ?? null,
      schema: entry.schema,
      summary: entry.summary,
      desc: entry.desc,
    })),
    panelActionsCount: PANEL_ACTIONS.length,
    panelActions: PANEL_ACTIONS,
    pipelineAliases: PIPELINE_ALIASES,
    readonlyPanelActions: [...READONLY_PANEL_ACTIONS].sort(),
    errorCodes: Object.keys(CODES).sort(),
    warningCodes: Object.keys(WARNING_CODES).sort(),
    featureOrder: FEATURE_ORDER,
    runModes: RUN_MODES,
    tiers: TIERS,
    toolPolicyLabels: TOOL_POLICY_LABELS,
    categories: CATEGORIES,
    panelTool: PANEL_TOOL,
    // 历史元数据缺口（wb_lineage.timeline / wb_groups.promote）已补齐；保留可读说明，避免旧检查误判为漂移。
    knownMetadataDrift: ['wb_lineage.actions 已含 timeline；wb_groups.actions 已含 promote（无已知元数据漂移）'],
  }
}

export function findFirstDiff(actual, expected, at = '$') {
  if (actual === expected) return null
  if (Array.isArray(actual) && Array.isArray(expected)) {
    if (actual.length !== expected.length) return `${at}.length: ${actual.length} != ${expected.length}`
    for (let i = 0; i < actual.length; i += 1) {
      const diff = findFirstDiff(actual[i], expected[i], `${at}[${i}]`)
      if (diff) return diff
    }
    return null
  }
  if (actual && expected && typeof actual === 'object' && typeof expected === 'object') {
    const ka = Object.keys(actual).sort()
    const ke = Object.keys(expected).sort()
    for (const key of new Set([...ka, ...ke])) {
      if (!(key in actual)) return `${at}.${key}: 缺失（快照有）`
      if (!(key in expected)) return `${at}.${key}: 多出（快照无）`
      const diff = findFirstDiff(actual[key], expected[key], `${at}.${key}`)
      if (diff) return diff
    }
    return null
  }
  return `${at}: 运行值=${JSON.stringify(actual)?.slice(0,160)} 快照值=${JSON.stringify(expected)?.slice(0,160)}`
}

export async function checkContractSnapshot(root = ROOT, snapshotFile = SNAPSHOT_FILE) {
  const actual = canonicalize(await buildContractSnapshot(root))
  let expected
  try { expected = JSON.parse(fs.readFileSync(snapshotFile, 'utf8')) } catch (error) {
    return { ok: false, reason: `读不到或无法解析契约快照：${error.message}`, actual, expected: null }
  }
  const diff = findFirstDiff(actual, expected)
  if (diff) return { ok: false, reason: `契约快照不一致：${diff}`, actual, expected, firstDiff: diff }
  return { ok: true, actual, expected }
}

async function main() {
  const write = process.argv.includes('--write')
  if (write) {
    const snapshot = await buildContractSnapshot(ROOT)
    fs.mkdirSync(path.dirname(SNAPSHOT_FILE), { recursive: true })
    fs.writeFileSync(SNAPSHOT_FILE, snapshotText(snapshot), 'utf8')
    console.log(`✓ 契约快照已写入（${snapshot.tools.length} 工具 / ${snapshot.panelActions.length} 面板动作）`)
    return 0
  }
  const result = await checkContractSnapshot(ROOT, SNAPSHOT_FILE)
  if (!result.ok) { console.error(`✗ ${result.reason}`); return 1 }
  const snapshot = result.actual
  console.log(`✓ 契约快照一致（${snapshot.tools.length} 工具 / ${snapshot.panelActions.length} 面板动作 / ${snapshot.errorCodes.length} 错误码）`)
  return 0
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ''
const thisPath = path.resolve(fileURLToPath(import.meta.url))
if (invokedPath && (invokedPath === thisPath || (process.platform === 'win32' && invokedPath.toLowerCase() === thisPath.toLowerCase()))) {
  main().then((code) => process.exit(code)).catch((error) => { console.error('contract snapshot failed:', error); process.exit(1) })
}