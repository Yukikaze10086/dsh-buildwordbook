#!/usr/bin/env node
// 统一测试入口。
//
//   node test/run.mjs                 # 跑全部套件
//   node test/run.mjs --batch R2      # 只跑某个批次
//   node test/run.mjs --suite graph   # 按套件名子串过滤
//   node test/run.mjs --list          # 只列套件
//   node test/run.mjs --strict        # 发布门禁：零断言套件/未豁免 skip 都失败
//
// 退出码（施工文件 R0 契约）：
//   0  全部通过
//   1  有失败（--strict 下零断言套件、未豁免 skip 也算失败）
//   3  选中的套件数为 0（不允许“空跑算绿”）
//
// 产物：仓库根 test-results.json，每个套件记录 name / layer / kind / batch / pass。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import '../src/bootstrap.mjs'
import '../src/bootstrap-services.mjs'
import { createRecorder } from './harness.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const SUITE_DIR = path.join(HERE, 'suites')
const RESULTS_FILE = path.join(ROOT, 'test-results.json')
const QUARANTINE_FILE = path.join(HERE, 'quarantine.json')

const VALID_LAYERS = new Set(['port', 'core', 'store', 'tools', 'panel', 'infra'])
const VALID_KINDS = new Set(['ported', 'rewritten', 'new', 'retire'])

export function parseArgs(argv) {
  const args = { batch: null, suite: null, list: false, quiet: false, bail: false, strict: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--batch') args.batch = argv[++i]
    else if (arg === '--suite') args.suite = argv[++i]
    else if (arg === '--list') args.list = true
    else if (arg === '--quiet') args.quiet = true
    else if (arg === '--bail') args.bail = true
    else if (arg === '--strict') args.strict = true
    else if (arg.startsWith('-')) throw new Error(`未知参数：${arg}`)
  }
  return args
}

function walk(dir) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (entry.isFile() && entry.name.endsWith('.mjs')) out.push(full)
  }
  return out.sort()
}

export async function loadSuites() {
  const suites = []
  for (const file of walk(SUITE_DIR)) {
    const mod = await import(pathToFileURL(file).href)
    const suite = mod.suite
    if (!suite) throw new Error(`套件文件没有导出 suite：${path.relative(ROOT, file)}`)
    if (typeof suite.run !== 'function') throw new Error(`套件缺 run(t)：${suite.name}`)
    if (!VALID_LAYERS.has(suite.layer)) throw new Error(`套件 ${suite.name} 的 layer 非法：${suite.layer}`)
    if (!VALID_KINDS.has(suite.kind)) throw new Error(`套件 ${suite.name} 的 kind 非法：${suite.kind}（RC-16 要求 ported/rewritten/new/retire）`)
    if (!suite.batch) throw new Error(`套件 ${suite.name} 缺 batch`)
    suites.push({ ...suite, file: path.relative(ROOT, file) })
  }
  return suites
}

function nowMsOf(now) {
  if (typeof now === 'number') return now
  if (now instanceof Date) return now.getTime()
  const parsed = Date.parse(String(now))
  return Number.isFinite(parsed) ? parsed : Date.now()
}

function expiryMsOf(value) {
  if (typeof value !== 'string' || !value.trim()) return NaN
  const text = value.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return Date.parse(`${text}T23:59:59.999Z`)
  return Date.parse(text)
}

/**
 * 读取 test/quarantine.json。豁免必须有 id / suite / label / reason / owner / expiresAt。
 * expiresAt 为日期时按 UTC 当日 23:59:59.999 失效；过期条目不会匹配 skip。
 */
export function readQuarantine(file = QUARANTINE_FILE, { now = Date.now() } = {}) {
  const empty = { version: 1, waivers: [], active: [], expired: [], file }
  if (!fs.existsSync(file)) return empty
  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`quarantine.json 无法解析：${error.message}`)
  }
  const nowMs = nowMsOf(now)
  const raw = Array.isArray(parsed?.waivers) ? parsed.waivers : Array.isArray(parsed) ? parsed : null
  if (!raw) throw new Error('quarantine.json 需要 waivers 数组')
  const waivers = []
  const seen = new Set()
  for (const item of raw) {
    for (const key of ['id', 'suite', 'label', 'reason', 'owner', 'expiresAt']) {
      if (typeof item?.[key] !== 'string' || !item[key].trim()) throw new Error(`quarantine 条目缺少字符串字段 ${key}`)
    }
    if (seen.has(item.id)) throw new Error(`quarantine 条目 id 重复：${item.id}`)
    seen.add(item.id)
    const expiresAtMs = expiryMsOf(item.expiresAt)
    if (!Number.isFinite(expiresAtMs)) throw new Error(`quarantine 条目 ${item.id} 的 expiresAt 无法解析：${item.expiresAt}`)
    waivers.push({ ...item, expiresAtMs, active: nowMs <= expiresAtMs })
  }
  return {
    version: Number(parsed?.version ?? 1),
    waivers,
    active: waivers.filter((item) => item.active),
    expired: waivers.filter((item) => !item.active),
    file,
  }
}

function waiverFor(activeWaivers, suiteName, label) {
  return activeWaivers.find((item) => item.suite === suiteName && item.label === label) ?? null
}

/**
 * D2 门禁判定：纯函数，便于测试。records 来自 run.mjs 的套件结果。
 * - 非 strict：沿用旧口径（失败才非 0）；豁免/过期只做可见提示
 * - strict：零断言套件失败；存在未豁免 skip 失败
 */
export function evaluateRun(records = [], { strict = false, quarantine = null, now = Date.now() } = {}) {
  const activeWaivers = Array.isArray(quarantine?.active) ? quarantine.active : []
  const issues = []
  const annotated = []
  let waivedTotal = 0
  let unwaivedTotal = 0
  let zeroAssertionSuites = 0
  for (const record of records) {
    const skips = Array.isArray(record.skips) ? record.skips : []
    const waivedSkips = []
    const unwaivedSkips = []
    for (const skip of skips) {
      const match = waiverFor(activeWaivers, record.name, skip.label)
      if (match) waivedSkips.push({ ...skip, waiverId: match.id })
      else unwaivedSkips.push(skip)
    }
    // 老记录的 skip 数可能大于 skips 明细数：多出的部分按未豁免处理
    const accounted = waivedSkips.length + unwaivedSkips.length
    const missingDetails = Math.max(0, Number(record.skip ?? 0) - accounted)
    for (let i = 0; i < missingDetails; i += 1) unwaivedSkips.push({ label: '(未记录 skip label)', reason: '(legacy record)' })
    const zeroAssertions = Number(record.pass ?? 0) + Number(record.fail ?? 0) === 0
    if (zeroAssertions) zeroAssertionSuites += 1
    waivedTotal += waivedSkips.length
    unwaivedTotal += unwaivedSkips.length
    const item = {
      ...record,
      skipped: waivedSkips.length + unwaivedSkips.length,
      waivedSkips,
      unwaivedSkips,
      zeroAssertions,
      ...(strict && zeroAssertions ? { strictFailed: true } : {}),
    }
    annotated.push(item)
    if (strict && zeroAssertions) {
      issues.push({ code: 'ZERO_ASSERTIONS', suite: record.name, message: `套件零断言（pass=0 fail=0）；strict 门禁不允许空跑` })
    }
    if (strict && unwaivedSkips.length > 0) {
      issues.push({
        code: 'UNAWIVED_SKIPS',
        suite: record.name,
        message: `${unwaivedSkips.length} 条 skip 未豁免：${unwaivedSkips.map((s) => s.label).join(' / ')}`,
      })
    }
  }
  const failedSuites = annotated.filter((r) => r.status === 'error' || r.status === 'fail').length
  const skippedSuites = annotated.filter((r) => r.status === 'skipped').length
  const totals = {
    suites: annotated.length,
    passed: annotated.filter((r) => r.status === 'pass').length,
    failed: failedSuites,
    skippedSuites,
    skipped: annotated.reduce((sum, r) => sum + Number(r.skip ?? 0), 0),
    waived: waivedTotal,
    unwaived: unwaivedTotal,
    zeroAssertionSuites,
    strictFailures: issues.length,
    assertions: annotated.reduce((sum, r) => sum + Number(r.pass ?? 0) + Number(r.fail ?? 0), 0),
  }
  const exitCode = failedSuites > 0 ? 1 : strict && issues.length > 0 ? 1 : 0
  return { records: annotated, totals, issues, exitCode }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const all = await loadSuites()

  const selected = all.filter((suite) => {
    if (args.batch && suite.batch !== args.batch) return false
    if (args.suite && !suite.name.includes(args.suite)) return false
    return true
  })

  if (args.list) {
    for (const suite of selected) console.log(`${String(suite.batch).padEnd(3)} ${String(suite.layer).padEnd(6)} ${String(suite.kind).padEnd(10)} ${suite.name}`)
    console.log(`\n共 ${selected.length} 个套件（全仓 ${all.length}）`)
    return 0
  }

  if (selected.length === 0) {
    const scope = [args.batch ? `batch=${args.batch}` : null, args.suite ? `suite≈${args.suite}` : null].filter(Boolean).join(' ')
    console.error(`没有选中任何套件${scope ? `（${scope}）` : ''}。空跑不算通过 → 退出 3。`)
    const empty = { generatedAt: new Date().toISOString(), batch: args.batch, strict: args.strict, totals: { suites: 0, passed: 0, failed: 0, skipped: 0, waived: 0, unwaived: 0, zeroAssertionSuites: 0, strictFailures: 0, assertions: 0 }, suites: [] }
    fs.writeFileSync(RESULTS_FILE, JSON.stringify(empty, null, 2) + '\n', 'utf8')
    return 3
  }

  const quarantine = readQuarantine()
  for (const item of quarantine.expired) {
    console.log(`⚠ 豁免已过期：${item.id}（suite=${item.suite}；owner=${item.owner}；expiresAt=${item.expiresAt}）`)
  }

  // 只跑 --list / 空跑时不动旧结果；真要跑全量了才删（见文件头说明）
  fs.rmSync(RESULTS_FILE, { force: true })

  const startedAt = Date.now()
  const records = []

  for (const suite of selected) {
    const { t, state } = createRecorder(suite.name)
    const started = Date.now()
    let status = 'pass'
    let error = null
    try {
      await suite.run(t)
    } catch (err) {
      status = 'error'
      error = err?.stack || String(err)
    }
    const durationMs = Date.now() - started
    if (status !== 'error' && state.failed > 0) status = 'fail'
    if (status !== 'error' && status !== 'fail' && state.skipped > 0 && state.passed === 0) status = 'skipped'

    records.push({
      name: suite.name,
      layer: suite.layer,
      kind: suite.kind,
      batch: suite.batch,
      status,
      pass: state.passed,
      fail: state.failed,
      skip: state.skipped,
      durationMs,
      file: suite.file,
      skips: state.skips,
      ...(error ? { error } : {}),
      ...(state.notes.length ? { notes: state.notes } : {}),
    })

    if (!args.quiet) {
      const mark = status === 'pass' ? '✓' : status === 'skipped' ? '·' : '✗'
      console.log(`${mark} ${suite.name} — ${state.passed} passed${state.failed ? `, ${state.failed} failed` : ''}${state.skipped ? `, ${state.skipped} skipped` : ''} (${durationMs}ms)`)
      if (status === 'error') console.log(`  ! ${String(error).split('\n').slice(0, 6).join('\n  ! ')}`)
      for (const failure of state.failures.slice(0, 12)) console.log(`  ✗ ${failure.label || '(no label)'} :: ${failure.message}`)
      if (state.failures.length > 12) console.log(`  …另有 ${state.failures.length - 12} 条失败`)
      for (const note of state.notes) console.log(`  · ${note}`)
    }
    if (args.bail && status !== 'pass' && status !== 'skipped') break
  }

  const evaluated = evaluateRun(records, { strict: args.strict, quarantine, now: Date.now() })
  const { totals, issues } = evaluated
  const durationMs = Date.now() - startedAt
  const payload = {
    generatedAt: new Date().toISOString(),
    batch: args.batch ?? 'all',
    strict: args.strict,
    node: process.version,
    quarantine: {
      waivers: quarantine.active.length,
      expired: quarantine.expired.map((item) => ({ id: item.id, suite: item.suite, owner: item.owner, expiresAt: item.expiresAt })),
    },
    totals: { ...totals, durationMs },
    issues,
    suites: evaluated.records,
  }
  fs.writeFileSync(RESULTS_FILE, JSON.stringify(payload, null, 2) + '\n', 'utf8')

  console.log('')
  console.log(`${totals.passed}/${totals.suites} 套件通过，${totals.assertions} 条断言，${durationMs}ms`)
  if (totals.skipped > 0) {
    console.log(`⚠ ${totals.skipped} 条断言被跳过（已豁免 ${totals.waived}，未豁免 ${totals.unwaived}）：跳过不是通过，--strict 下未豁免会失败`)
  }
  if (args.strict) console.log(`strict 门禁：${issues.length === 0 ? '通过' : `失败（${issues.length} 项）`}`)
  for (const issue of issues) console.log(`  ✗ strict ${issue.code} · ${issue.suite}：${issue.message}`)
  const notPassed = evaluated.records.filter((record) => record.status !== 'pass')
  if (notPassed.length > 0) {
    console.log(`非通过套件（${notPassed.length}）：`)
    for (const record of notPassed) console.log(`  · ${record.status} · ${record.name}`)
  }
  console.log(`结果已写入 ${path.relative(ROOT, RESULTS_FILE)}`)
  return evaluated.exitCode
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ''
const thisPath = path.resolve(fileURLToPath(import.meta.url))
if (invokedPath && (invokedPath === thisPath || (process.platform === 'win32' && invokedPath.toLowerCase() === thisPath.toLowerCase()))) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error('runner 崩溃：', err)
      process.exit(1)
    })
}
