#!/usr/bin/env node
// 2.2.1 架构边界检查（ADR-004）：只扫 src/**.mjs，按目标分层规则拦新增违规；
// 历史遗留可通过 test/conformance/boundary-baseline.json 的 allowlist 过渡，逐条燃尽。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const DEFAULT_BASELINE = path.join(ROOT, 'test', 'conformance', 'boundary-baseline.json')

const LAYER_NAMES = ['kernel', 'ports', 'domain', 'application', 'infrastructure', 'interface']

export const RULES = Object.freeze({
  kernel:         { layers: ['kernel'], builtins: ['node:crypto'], bare: false },
  ports:          { layers: ['kernel', 'ports'], builtins: [], bare: false },
  domain:         { layers: ['kernel', 'domain'], builtins: ['node:crypto', 'node:zlib'], bare: false },
  application:    { layers: ['kernel', 'domain', 'ports', 'application'], builtins: [], bare: false },
  infrastructure: { layers: ['kernel', 'domain', 'ports', 'infrastructure'], builtins: '*', bare: true },
  interface:      { layers: ['kernel', 'domain', 'ports', 'application', 'interface'], builtins: [], bare: false },
})

function stripComments(source) {
  return String(source ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
}

function isPureFacade(source) {
  let rest = stripComments(source)
  rest = rest.replace(/\bimport\s+[\s\S]*?\bfrom\s+['"][^'"]+['"]\s*;?/g, '')
  rest = rest.replace(/\bimport\s+['"][^'"]+['"]\s*;?/g, '')
  rest = rest.replace(/\bexport\s*\{[\s\S]*?\}\s*;?/g, '')
  rest = rest.replace(/\bexport\s*\*\s*from\s+['"][^'"]+['"]\s*;?/g, '')
  return rest.replace(/[;\s]/g, '') === ''
}

function parseSpecifiers(source) {
  const clean = stripComments(source)
  const out = []
  const add = (match) => { const spec = match[1] || match[2] || match[3]; if (spec) out.push(spec) }
  let match
  const importFrom = /^[ \t]*import\s+[^'\"\n]*?\s+from\s+['\"]([^'\"]+)['\"]/gm
  while ((match = importFrom.exec(clean))) out.push(match[1])
  const sideEffect = /^[ \t]*import\s+['\"]([^'\"]+)['\"]/gm
  while ((match = sideEffect.exec(clean))) out.push(match[1])
  const reexport = /^[ \t]*export\s+[^'\"\n]*?\s+from\s+['\"]([^'\"]+)['\"]/gm
  while ((match = reexport.exec(clean))) out.push(match[1])
  // 多行命名 import/export（旧正则只认同行说明符，会漏掉整段依赖）
  const multiImport = /^[ \t]*import\s+(?:[A-Za-z_$][\w$]*\s*,\s*)?\{[\s\S]*?\}\s+from\s+['"]([^'"]+)['"]/gm
  while ((match = multiImport.exec(clean))) out.push(match[1])
  const multiReexport = /^[ \t]*export\s+\{[\s\S]*?\}\s+from\s+['"]([^'"]+)['"]/gm
  while ((match = multiReexport.exec(clean))) out.push(match[1])
  const dynamic = /\bimport\s*\(\s*['\"]([^'\"]+)['\"]\s*\)/g
  while ((match = dynamic.exec(clean))) out.push(match[1])
  return [...new Set(out)]
}

function layerOf(rel) {
  const local = String(rel).replace(/^src\//, '')
  if (local === 'bootstrap.mjs' || local === 'bootstrap-services.mjs') return 'bootstrap'
  const first = local.split('/')[0]
  return LAYER_NAMES.includes(first) ? first : 'unknown'
}

function contextOf(rel) {
  const parts = String(rel).replace(/^src\//, '').split('/')
  if (parts.length >= 3 && LAYER_NAMES.includes(parts[0])) return parts[1]
  return null
}

function hasOwnContextRoot(rel) {
  const parts = String(rel).replace(/^src\//, '').split('/')
  return parts.length === 3 && LAYER_NAMES.includes(parts[0]) && parts[2] === 'index.mjs'
}

function isInside(layer, targetLayer) {
  return RULES[layer]?.layers?.includes(targetLayer) ?? false
}

export function analyzeSource({ relFile, source }) {
  const violations = []
  const layer = layerOf(relFile)
  if (layer === 'bootstrap') return violations
  const rule = RULES[layer]
  const sourceContext = contextOf(relFile)
  for (const spec of parseSpecifiers(source)) {
    if (spec.startsWith('.')) {
      const targetAbs = path.posix.normalize(path.posix.join(path.posix.dirname(relFile), spec))
      if (!targetAbs.startsWith('src/')) {
        violations.push({ rule: 'OUTSIDE_SRC_IMPORT', specifier: spec, message: '不得从 src 目标层相对导入包外/scripts 文件' })
        continue
      }
      const targetRel = targetAbs.slice('src/'.length)
      const targetLayer = layerOf(targetRel)
      if (targetLayer === 'bootstrap') {
        violations.push({ rule: 'FORBIDDEN_BOOTSTRAP_IMPORT', specifier: spec, message: '只有入口/组合根可依赖 bootstrap，其他层不得反向导入' })
        continue
      }
      if (!isInside(layer, targetLayer)) {
        violations.push({ rule: 'FORBIDDEN_LAYER_DEPENDENCY', specifier: spec, message: `${layer} 不得依赖 ${targetLayer}` })
        continue
      }
      const targetContext = contextOf(targetRel)
      const sameContext = Boolean(sourceContext && targetContext && sourceContext === targetContext && layer === targetLayer)
      if (!sameContext && targetContext) {
        if (!hasOwnContextRoot(targetRel)) {
          violations.push({ rule: 'DEEP_CROSS_CONTEXT_IMPORT', specifier: spec, message: `跨上下文/跨层只能从 ${targetLayer}/${targetContext}/index.mjs 公共入口导入` })
        }
      }
    } else if (spec.startsWith('node:')) {
      const allowed = rule.builtins === '*' || rule.builtins.includes(spec)
      if (!allowed) violations.push({ rule: 'FORBIDDEN_NODE_BUILTIN', specifier: spec, message: `${layer} 不允许直接依赖 Node 内置 ${spec}` })
    } else {
      if (!rule.bare) violations.push({ rule: 'FORBIDDEN_EXTERNAL_DEPENDENCY', specifier: spec, message: `${layer} 不允许直接依赖外部包/宿主 SDK（由 bootstrap 注入）` })
    }
  }
  return violations
}

function walk(dir) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (entry.isFile() && (entry.name.endsWith('.mjs') || entry.name.endsWith('.js'))) out.push(full)
  }
  return out.sort()
}

function keyOf(v) { return `${v.file}|${v.specifier}|${v.rule}` }

export function checkBoundaries({ root = ROOT, baselineFile = DEFAULT_BASELINE } = {}) {
  let allowed = []
  if (fs.existsSync(baselineFile)) {
    const parsed = JSON.parse(fs.readFileSync(baselineFile, 'utf8'))
    allowed = Array.isArray(parsed?.allowed) ? parsed.allowed : []
  }
  const allowKeys = new Set(allowed.map((item) => typeof item === 'string' ? item : keyOf(item)))
  const srcRoot = path.join(root, 'src')
  const files = walk(srcRoot)
  const violations = []
  const baselined = []
  for (const abs of files) {
    const relFile = 'src/' + path.relative(srcRoot, abs).split(path.sep).join('/')
    const source = fs.readFileSync(abs, 'utf8')
    for (const raw of analyzeSource({ relFile, source })) {
      const item = { file: relFile, ...raw }
      if (allowKeys.has(keyOf(item))) baselined.push(item)
      else violations.push(item)
    }
  }
  return {
    ok: violations.length === 0,
    files: files.length,
    violations,
    baselined,
    baselineFile: path.relative(root, baselineFile).split(path.sep).join('/'),
  }
}

function main() {
  const result = checkBoundaries()
  if (!result.ok) {
    console.error(`✗ 架构边界检查失败：${result.violations.length} 条新增违规（基线 ${result.baselined.length} 条已豁免）`)
    for (const v of result.violations.slice(0, 80)) console.error(`  ✗ ${v.file} -> ${v.specifier}  [${v.rule}] ${v.message}`)
    process.exit(1)
  }
  console.log(`✓ 架构边界检查通过（扫描 ${result.files} 个模块；基线豁免 ${result.baselined.length} 条，未新增违规）`)
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ''
const thisPath = path.resolve(fileURLToPath(import.meta.url))
if (invokedPath && (invokedPath === thisPath || (process.platform === 'win32' && invokedPath.toLowerCase() === thisPath.toLowerCase()))) main()
