// 快速模式（light / quick）产物隔离、标记与收尾校验（2026-12-30）。
//
// 快速模式只允许宿主原生 write/edit/apply_patch，禁用 wb_* 写库与导出。
// 因此快速产物一律落在 <组>/工作区/快速产物/，每个 .md 首行必须带未校验标记；
// 这些文件不进入 设定/、成品/ 或设定.db，也不会被导出。
// 本轮结束（Host turn/end）时由 delegate 的 onRelease 回调执行一次轻量检查：
// 缺标记、空文件或没有任何产物 → 在同目录生成《警告书》并提示回退到全量运行。
import { portOf } from '../../ports/index.mjs'

export const QUICK_DIR_NAME = '快速产物'
export const QUICK_MARKER = '<!-- 世界全书助手:快速产物:未校验:仅预览 -->'
export const QUICK_MARKER_FILE = '快速产物.marker.json'
export const QUICK_WARNING_PREFIX = '警告书-'

const fsPort = portOf('fs')

function isoNow(now) {
  if (typeof now === 'function') return now()
  return now ?? new Date().toISOString()
}

export function quickDirOf(context) {
  const work = context?.dirs?.work
  return work ? fsPort.join(work, QUICK_DIR_NAME) : null
}

export function quickWarningFileOf(context, at = isoNow()) {
  const dir = quickDirOf(context)
  if (!dir) return null
  const stamp = String(at).replace(/[:.]/g, '-')
  return fsPort.join(dir, `${QUICK_WARNING_PREFIX}${stamp}.md`)
}

/** 委托成功发往快速任务前：创建隔离目录并写入本轮标记元数据。 */
export function markQuickRun(context, { runId = null, sessionId = null, taskPath = null, group = null, now = new Date().toISOString() } = {}) {
  const dir = quickDirOf(context)
  if (!dir) return null
  try {
    if (!fsPort.existsSync(dir)) fsPort.mkdirSync(dir, { recursive: true })
    const file = fsPort.join(dir, QUICK_MARKER_FILE)
    const payload = {
      kind: 'quick',
      verified: false,
      runId,
      sessionId,
      taskPath,
      group: group ? { gid: group.gid ?? null, name: group.name ?? null } : null,
      marker: QUICK_MARKER,
      createdAt: now,
    }
    const text = `${JSON.stringify(payload, null, 2)}\n`
    if (typeof fsPort.atomicWriteFile === 'function') fsPort.atomicWriteFile(file, text)
    else fsPort.writeFileSync(file, text, 'utf8')
    return { dir, markerFile: file, marker: QUICK_MARKER, runId }
  } catch {
    return null
  }
}

function listQuickFiles(dir) {
  try {
    return fsPort.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry && entry.isFile?.() !== false)
      .map((entry) => (typeof entry === 'string' ? entry : entry.name))
      .filter((name) => typeof name === 'string' && name.toLowerCase().endsWith('.md'))
      .sort()
  } catch {
    return []
  }
}

/** 只读检查快速目录；不写文件。 */
export function inspectQuickProducts(context) {
  const dir = quickDirOf(context)
  const empty = { dir, exists: false, verified: false, ok: true, products: [], issues: [], warningFiles: [] }
  if (!dir || !fsPort.existsSync(dir)) return empty
  const names = listQuickFiles(dir)
  const warningFiles = names.filter((name) => name.startsWith(QUICK_WARNING_PREFIX))
  const products = []
  const issues = []
  for (const name of names.filter((n) => !n.startsWith(QUICK_WARNING_PREFIX))) {
    let text = ''
    try { text = String(fsPort.readFileSync(fsPort.join(dir, name), 'utf8') ?? '') } catch { text = '' }
    const normalized = text.replace(/^\uFEFF/, '').trimStart()
    const hasMarker = normalized.startsWith(QUICK_MARKER)
    const body = hasMarker ? normalized.slice(QUICK_MARKER.length).trim() : normalized
    const hasHeading = /^#\s+\S/m.test(body)
    const problems = []
    if (!hasMarker) problems.push('首行缺少快速产物标记（可能不是快速模式产物，或已被改动）')
    if (body.length === 0) problems.push('正文为空')
    else if (!hasHeading) problems.push('缺少 Markdown 标题（# ...）')
    products.push({ file: fsPort.join(dir, name), name, chars: body.length, hasMarker, hasHeading, ok: problems.length === 0, problems })
    for (const problem of problems) issues.push({ file: name, problem })
  }
  if (products.length === 0) issues.push({ file: null, problem: '快速产物目录里还没有任何 .md 产物' })
  return { dir, exists: true, verified: false, ok: issues.length === 0, products, issues, warningFiles }
}

function renderWarning({ dir, runId, products, issues, at, warningFiles }) {
  const lines = [
    '# 世界全书助手 · 快速产物校验警告书',
    '',
    `生成时间：${at}`,
    runId ? `运行：${runId}` : '',
    `目录：${dir}（快速产物只隔离在这里）`,
    '',
    '## 检查结果',
    `- 产物 ${products.length} 个，问题 ${issues.length} 项；本次快速产物没有通过收尾检查。`,
    ...issues.map((issue) => `- ${issue.file ? `\`${issue.file}\`：` : ''}${issue.problem}`),
    '',
    products.length ? '## 现有文件' : '',
    ...products.map((p) => `- ${p.ok ? '可用（仍是未校验预览）' : '有问题'}：${p.name}（正文 ${p.chars} 字）`),
    '',
    '## 边界（重要）',
    '- 快速产物是**未校验预览**：隔离在本目录，不进入 `设定/`、`成品/` 或设定库，也不会被导出。',
    '- 它不是正式设定；全量/增量运行不会自动收编它，仍需要按正式任务书用 `wb_write` 写条目并完成校验与导出。',
    '',
    '## 全量回退',
    '1. 在面板把运行方案切换为「全量运行」（需要增量可改用「增量运行」）。',
    '2. 重新生成任务书并点「委托并运行任务」；正式流程会使用 `wb_write`、两阶段/引用校验与导出。',
    '3. 如需复用这里的文字，请先人工核对，再在正式任务中通过 `wb_write` 写入对应条目；不要直接复制到 `设定/`。',
    '',
  ].filter((line) => line !== '')
  if (warningFiles?.length) lines.push(`（本目录已有 ${warningFiles.length} 份警告书，以最新一份为准。）`, '')
  return lines.join('\n')
}

/** 收尾校验：有问题就在快速目录写警告书；返回结果（不抛）。 */
export function validateQuickProducts(context, { runId = null, now = new Date().toISOString() } = {}) {
  const at = isoNow(now)
  const report = inspectQuickProducts(context)
  if (!report.dir) return { ...report, warningFile: null }
  if (report.ok) return { ...report, warningFile: null }
  let warningFile = null
  try {
    if (!fsPort.existsSync(report.dir)) fsPort.mkdirSync(report.dir, { recursive: true })
    warningFile = quickWarningFileOf(context, at)
    const text = renderWarning({ ...report, runId, at })
    if (typeof fsPort.atomicWriteFile === 'function') fsPort.atomicWriteFile(warningFile, text)
    else fsPort.writeFileSync(warningFile, text, 'utf8')
  } catch {
    warningFile = null
  }
  return { ...report, warningFile, checkedAt: at }
}

/** 面板 status 用的只读摘要。 */
export function quickProductsOf(context) {
  const report = inspectQuickProducts(context)
  return {
    dir: report.dir,
    exists: report.exists,
    ok: report.ok,
    productCount: report.products.length,
    issueCount: report.issues.length,
    issues: report.issues.slice(0, 20),
    warningFiles: report.warningFiles,
    verified: false,
  }
}
