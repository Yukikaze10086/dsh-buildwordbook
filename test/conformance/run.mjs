#!/usr/bin/env node
// 全面黑盒 conformance harness：契约快照 + 全部 20 个全局工具 / 21 个面板动作 golden 行为基线。
// 用法：node test/conformance/run.mjs [--write-golden] [--report <相对路径>]
// 所有写操作只发生在隔离临时 V2 工作区；golden 是稳定归一化后的结构化观测值。
import '../../src/bootstrap.mjs'
import '../../src/bootstrap-services.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { checkContractSnapshot, canonicalize, findFirstDiff, snapshotText } from '../../scripts/generate-contracts-snapshot.mjs'
import { TOOL_CATALOG, PANEL_ACTIONS } from '../../src/kernel/contracts/index.mjs'
import { makeV2Workspace, bootV2Plugin, callTool, callPanel } from './support.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const CASES_DIR = path.join(HERE, 'cases')

export const CONTRACT_TOOLS = Object.freeze(TOOL_CATALOG.map((entry) => entry.tool))
export const CONTRACT_PANEL_ACTIONS = Object.freeze([...PANEL_ACTIONS])

async function loadCases() {
  const files = fs.existsSync(CASES_DIR)
    ? fs.readdirSync(CASES_DIR).filter((name) => name.endsWith('.mjs')).sort()
    : []
  const cases = []
  for (const file of files) {
    const mod = await import(pathToFileURL(path.join(CASES_DIR, file)).href)
    if (!mod || typeof mod.run !== 'function') throw new Error('conformance case 缺少 run()：' + file)
    if (typeof mod.id !== 'string' || !mod.id.trim()) throw new Error('conformance case 缺少 id：' + file)
    if (typeof mod.description !== 'string' || !mod.description.trim()) throw new Error('conformance case 缺少 description：' + file)
    if (!mod.covers || !Array.isArray(mod.covers.tools) || !Array.isArray(mod.covers.panelActions)) {
      throw new Error('conformance case 缺少 covers.tools / covers.panelActions：' + file)
    }
    cases.push({ ...mod, __file: file })
  }
  const ids = new Set()
  for (const entry of cases) {
    if (ids.has(entry.id)) throw new Error('conformance case id 重复：' + entry.id)
    ids.add(entry.id)
  }
  return cases
}

function normalizedPath(value) {
  return String(value ?? '').replace(/\\/g, '/')
}

function createCaseContext() {
  const replacements = []
  const workspaces = []
  const executed = { tools: new Set(), panelActions: new Set() }
  const addReplacement = (from, to) => {
    if (from === undefined || from === null) return
    const needle = normalizedPath(from)
    if (!needle) return
    replacements.push([needle, String(to)])
  }
  const ctx = {
    executed,
    async makeWorkspace(options = {}) {
      const ws = await makeV2Workspace(options)
      const index = workspaces.length
      workspaces.push(ws)
      addReplacement(ws.cwd, '<WS' + index + '>')
      addReplacement(ws.dataDir, '<WS' + index + '_DATA>')
      addReplacement(ws.base, '<WS' + index + '_TMP>')
      addReplacement(ws.sessionId, '<WS' + index + '_SESSION>')
      for (const [seedIndex, seed] of (ws.seeds ?? []).entries()) {
        if (seed.sid) addReplacement(seed.sid, '<WS' + index + '_SEED_SID_' + seedIndex + '>')
      }
      return ws
    },
    async boot(ws, options = {}) {
      const plugin = await bootV2Plugin(ws, options)
      const originalCall = plugin.call.bind(plugin)
      plugin.call = async (tool, args, at) => {
        executed.tools.add(tool)
        return originalCall(tool, args, at)
      }
      for (const route of plugin.panelRoutes ?? []) {
        const originalFetch = route.fetch.bind(route)
        route.fetch = async (request) => {
          const body = request?.body
          const action = body && typeof body === 'object' ? body.action : null
          if (action && CONTRACT_PANEL_ACTIONS.includes(action)) executed.panelActions.add(action)
          return originalFetch(request)
        }
      }
      return plugin
    },
    async tool(plugin, ws, tool, args = {}) {
      executed.tools.add(tool)
      return callTool(plugin, ws, tool, args)
    },
    async panel(ws, action, body = {}, options = {}) {
      if (CONTRACT_PANEL_ACTIONS.includes(action)) executed.panelActions.add(action)
      return callPanel(ws, action, body, options)
    },
    token(value, label) {
      if (value === undefined || value === null || value === '') return value
      addReplacement(value, '<' + label + '>')
      return '<' + label + '>'
    },
  }
  return { ctx, replacements, workspaces }
}

function isTimeKey(key) {
  return key === 'at' || /At$/.test(key) || /_at$/.test(key) || /^(?:mtime_ms|mtime|ctime_ms|ctime|timestamp|time|now|ts)$/.test(key)
}

function normalizeValue(value, replacements) {
  if (Array.isArray(value)) return value.map((item) => normalizeValue(item, replacements))
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      const item = value[key]
      if (isTimeKey(key) && (typeof item === 'number' || typeof item === 'string') && item !== '') out[key] = '<TIME>'
      else out[key] = normalizeValue(item, replacements)
    }
    return out
  }
  if (typeof value !== 'string') return value
  let text = normalizedPath(value)
  for (const [from, to] of replacements) {
    if (from) text = text.split(from).join(to)
  }
  // 稳定归一化：时间戳、未显式登记的票号（随机）一律换成占位符。
  text = text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, '<TIMESTAMP>')
  text = text.replace(/\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{3})?Z/g, '<TIMESTAMP>')
  text = text.replace(/\bt-[0-9a-z]+-[0-9a-z]+\b/g, '<TICKET>')
  text = text.replace(/\bdecl-[0-9a-z]+-[0-9a-z]+\b/g, '<DECL_ID>')
  text = text.replace(/\bbulk-[0-9a-z]+-[0-9a-z]+\b/g, '<BATCH_ID>')
  text = text.replace(/\bws-[0-9a-f]{8}-[0-9a-f-]{27,}\b/g, '<WORKSPACE_ID>')
  text = text.replace(/\bag-[0-9a-f]{8}-[0-9a-f-]{27,}\b/g, '<GRANT_ID>')
  text = text.replace(/\bab-[0-9a-f]{8}-[0-9a-f-]{27,}\b/g, '<BATCH_ID>')
  return text
}

function sortedReplacements(replacements) {
  return [...replacements].sort((a, b) => String(b[0]).length - String(a[0]).length)
}

async function runCase(entry) {
  const { ctx, replacements, workspaces } = createCaseContext()
  let result
  let error = null
  try {
    result = await entry.run(ctx)
  } catch (caught) {
    error = String(caught?.stack ?? caught?.message ?? caught)
  } finally {
    for (const ws of workspaces) {
      try { ws.cleanup() } catch { /* 清理失败不影响断言 */ }
    }
  }
  if (error) return { error, executed: { tools: [...ctx.executed.tools].sort(), panelActions: [...ctx.executed.panelActions].sort() } }
  const normalized = canonicalize(normalizeValue(result, sortedReplacements(replacements)))
  return { normalized, executed: { tools: [...ctx.executed.tools].sort(), panelActions: [...ctx.executed.panelActions].sort() } }
}

function checkCoverage(cases, results) {
  const declaredTools = new Set()
  const declaredPanels = new Set()
  const executedTools = new Set()
  const executedPanels = new Set()
  const caseProblems = []
  for (const entry of cases) {
    const res = results.get(entry.id)
    const declaredT = [...new Set(entry.covers.tools)].sort()
    const declaredP = [...new Set(entry.covers.panelActions)].sort()
    for (const tool of declaredT) declaredTools.add(tool)
    for (const action of declaredP) declaredPanels.add(action)
    const executedT = res?.executed?.tools ?? []
    const executedP = res?.executed?.panelActions ?? []
    for (const tool of executedT) executedTools.add(tool)
    for (const action of executedP) executedPanels.add(action)
    const declaredNotRunT = declaredT.filter((tool) => !executedT.includes(tool))
    const undeclaredRunT = executedT.filter((tool) => !declaredT.includes(tool))
    const declaredNotRunP = declaredP.filter((action) => !executedP.includes(action))
    const undeclaredRunP = executedP.filter((action) => !declaredP.includes(action))
    if (declaredNotRunT.length || declaredNotRunP.length) {
      caseProblems.push({
        id: entry.id,
        declaredNotRunTools: declaredNotRunT,
        undeclaredRunTools: undeclaredRunT,
        declaredNotRunPanelActions: declaredNotRunP,
        undeclaredRunPanelActions: undeclaredRunP,
      })
    }
  }
  const missingTools = CONTRACT_TOOLS.filter((tool) => !declaredTools.has(tool) || !executedTools.has(tool))
  const extraTools = [...new Set([...declaredTools, ...executedTools])].filter((tool) => !CONTRACT_TOOLS.includes(tool)).sort()
  const missingPanels = CONTRACT_PANEL_ACTIONS.filter((action) => !declaredPanels.has(action) || !executedPanels.has(action))
  const extraPanels = [...new Set([...declaredPanels, ...executedPanels])].filter((action) => !CONTRACT_PANEL_ACTIONS.includes(action)).sort()
  const ok = missingTools.length === 0 && extraTools.length === 0 && missingPanels.length === 0 && extraPanels.length === 0 && caseProblems.length === 0
  return {
    ok,
    tools: {
      total: CONTRACT_TOOLS.length,
      covered: CONTRACT_TOOLS.length - missingTools.length,
      declared: [...declaredTools].sort(),
      executed: [...executedTools].sort(),
      missing: missingTools,
      unexpected: extraTools,
    },
    panelActions: {
      total: CONTRACT_PANEL_ACTIONS.length,
      covered: CONTRACT_PANEL_ACTIONS.length - missingPanels.length,
      declared: [...declaredPanels].sort(),
      executed: [...executedPanels].sort(),
      missing: missingPanels,
      unexpected: extraPanels,
    },
    caseProblems,
  }
}

export async function runConformance({ writeGolden = false, reportPath = null } = {}) {
  const cases = await loadCases()
  const report = {
    generatedAt: new Date().toISOString(),
    node: process.version,
    mode: writeGolden ? 'record-golden' : 'check',
    contracts: null,
    cases: [],
    coverage: null,
    ok: false,
  }
  if (!writeGolden) {
    const contracts = await checkContractSnapshot()
    report.contracts = { ok: contracts.ok, reason: contracts.reason ?? null }
  } else {
    report.contracts = { ok: true, reason: 'golden 记录模式跳过快照比对' }
  }

  const results = new Map()
  let casesOk = true
  for (const entry of cases) {
    const run = await runCase(entry)
    results.set(entry.id, { executed: run.executed })
    if (run.error) {
      casesOk = false
      report.cases.push({ id: entry.id, description: entry.description, covers: entry.covers, ok: false, error: run.error })
      continue
    }
    const actual = run.normalized
    const goldenFile = path.join(HERE, 'golden', entry.id + '.json')
    if (writeGolden) {
      fs.mkdirSync(path.dirname(goldenFile), { recursive: true })
      fs.writeFileSync(goldenFile, snapshotText({ id: entry.id, description: entry.description, normalized: actual }), 'utf8')
      report.cases.push({ id: entry.id, description: entry.description, covers: entry.covers, ok: true, recorded: true })
      continue
    }
    let expected = null
    try { expected = JSON.parse(fs.readFileSync(goldenFile, 'utf8'))?.normalized ?? null } catch { expected = null }
    let firstDiff = null
    if (!expected) firstDiff = '缺少 golden：' + path.relative(ROOT, goldenFile)
    else firstDiff = findFirstDiff(actual, expected, '$')
    const caseOk = !firstDiff
    if (!caseOk) casesOk = false
    report.cases.push({ id: entry.id, description: entry.description, covers: entry.covers, ok: caseOk, ...(firstDiff ? { firstDiff } : {}) })
  }

  report.coverage = checkCoverage(cases, results)
  const contractsOk = report.contracts?.ok !== false
  report.ok = Boolean(contractsOk && casesOk && report.coverage.ok)
  if (reportPath) {
    const target = path.resolve(ROOT, reportPath)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, JSON.stringify(report, null, 2) + '\n', 'utf8')
  }
  return report
}

async function main() {
  const argv = process.argv.slice(2)
  const writeGolden = argv.includes('--write-golden')
  const reportIndex = argv.indexOf('--report')
  const reportPath = reportIndex >= 0 ? argv[reportIndex + 1] : null
  const report = await runConformance({ writeGolden, reportPath })
  if (!report.contracts?.ok) console.error('✗ 契约快照检查失败：' + (report.contracts?.reason ?? '未知'))
  for (const item of report.cases) {
    if (item.ok) {
      console.log((writeGolden ? '↺ 记录' : '✓ 通过') + ' conformance：' + item.id + (item.description ? ' — ' + item.description : ''))
    } else {
      console.error('✗ 差异 conformance：' + item.id + ' — ' + (item.error ?? item.firstDiff))
    }
  }
  const cov = report.coverage
  if (cov) {
    console.log('覆盖：工具 ' + cov.tools.covered + '/' + cov.tools.total + '；面板动作 ' + cov.panelActions.covered + '/' + cov.panelActions.total)
    if (!cov.ok) {
      if (cov.tools.missing.length) console.error('✗ 未覆盖工具：' + cov.tools.missing.join(', '))
      if (cov.tools.unexpected.length) console.error('✗ 未知工具覆盖：' + cov.tools.unexpected.join(', '))
      if (cov.panelActions.missing.length) console.error('✗ 未覆盖面板动作：' + cov.panelActions.missing.join(', '))
      if (cov.panelActions.unexpected.length) console.error('✗ 未知面板动作覆盖：' + cov.panelActions.unexpected.join(', '))
      for (const problem of cov.caseProblems) console.error('✗ 用例覆盖声明与实际执行不一致：' + JSON.stringify(problem))
    }
  }
  if (!report.ok) {
    console.error('conformance 失败：公共契约、覆盖门禁或行为基线与 golden 不一致')
    return 1
  }
  console.log('✓ conformance ' + (writeGolden ? 'golden 已记录' : '通过') + '（' + report.cases.length + ' 个用例；工具 ' + report.coverage.tools.covered + '/' + report.coverage.tools.total + ' + 面板动作 ' + report.coverage.panelActions.covered + '/' + report.coverage.panelActions.total + ' 精确覆盖' + (report.contracts?.ok ? '；契约快照一致' : '') + '）')
  return 0
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ''
const thisPath = path.resolve(fileURLToPath(import.meta.url))
if (invokedPath && (invokedPath === thisPath || (process.platform === 'win32' && invokedPath.toLowerCase() === thisPath.toLowerCase()))) {
  main().then((code) => process.exit(code)).catch((error) => { console.error('conformance 失败：', error); process.exit(1) })
}