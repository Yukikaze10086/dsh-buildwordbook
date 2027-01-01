// 「来源清单」的读取与判层解析器（2.1 补：面板的「提交确认」会写这份文件）。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-core-sources
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

import { portOf } from '../../ports/index.mjs'
import { wbError, CODES } from '../../kernel/index.mjs'
import { SOURCE_ROLES } from '../../domain/sources/index.mjs'
import { relPath } from '../workspace/index.mjs'

const fsPort = portOf('fs')
const hashPort = portOf('hash')
const pluginDbPort = portOf('pluginDb')
const extractionPort = portOf('extraction')
const buildRoleResolver = fsPort.buildRoleResolver
import { findTrustedHandoff, registerTrustedHandoff, rememberTrustedHandoff, buildManifestSnapshot } from '../experts/index.mjs'

export const MANIFEST_FILE = '来源清单.json'

export const DECLARATIONS_FILE = '声明意图.json'
const DECLARATION_ORIGINS = ['author', 'collaborator', 'ai', 'unknown']
const DECLARATION_INTENTS = ['assertion', 'proposal', 'question', 'rejection', 'supersession', 'protected_blank', 'unknown']
const DECLARATION_AUTHORITIES = ['provisional', 'disputed', 'superseded', 'unknown']

export function declarationsPath(paths) {
  return fsPort.join(paths.logs, DECLARATIONS_FILE)
}

function loadDeclarations(context) {
  try {
    const parsed = JSON.parse(fsPort.readFileSync(declarationsPath(context.paths), 'utf8'))
    return parsed && Array.isArray(parsed.items) ? parsed : { version: 1, items: [] }
  } catch {
    return { version: 1, items: [] }
  }
}

function saveDeclarations(context, data) {
  const file = declarationsPath(context.paths)
  fsPort.mkdirSync(fsPort.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  fsPort.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  fsPort.renameSync(tmp, file)
  // EX-01：同步到控制面 DB 的可查询镜像（失败不阻断工作区文件台账）。
  try {
    const dataDir = context?.config?.dataDir
    if (dataDir && pluginDbPort?.openPluginDb) {
      const db = pluginDbPort.openPluginDb({ dataDir, roots: [context.cwd] })
      try {
        const workspaceId = pluginDbPort.ensureWorkspace(db, { rootPath: context.cwd })
        for (const item of Array.isArray(data.items) ? data.items : []) pluginDbPort.saveDeclaration(db, { workspaceId, groupId: context.groupId ?? null, item })
      } finally { try { pluginDbPort.closePluginDb(db) } catch { /* ignore */ } }
    }
  } catch { /* DB 镜像失败不阻断声明记录 */ }
}

/** EX-01 第一阶段：记录来源声明级意图/权威元数据（不写 canon；工具不能自报 confirmed）。 */
export function declareSource(context, { path = null, from = null, to = null, origin = 'unknown', intent = 'unknown', authority = 'provisional', scope = 'global', target = null, supersedes = null, note = '', reason = '' } = {}) {
  const sourcePath = String(path ?? '').trim()
  if (!sourcePath) throw wbError(CODES.INVALID_CONTENT, 'declare 需要来源 path。', { hint: 'path 必须是已确认来源清单里的相对路径。' })
  if (!SOURCE_ROLES?.length) { /* 角色表由 sources 模块内部使用 */ }
  const manifest = loadManifest(context.paths)
  const source = manifest?.sources?.find((item) => String(item.path ?? '') === sourcePath)
  if (!source) throw wbError(CODES.NOT_FOUND, `来源「${sourcePath}」不在已确认来源清单里。`, { hint: '先在面板生成清单并提交确认，再记录声明意图。' })
  const originValue = String(origin ?? 'unknown').trim()
  if (!DECLARATION_ORIGINS.includes(originValue)) throw wbError(CODES.INVALID_CONTENT, `origin 只能是 ${DECLARATION_ORIGINS.join(' / ')}`, { data: { origin: originValue } })
  const intentValue = String(intent ?? 'unknown').trim()
  if (!DECLARATION_INTENTS.includes(intentValue)) throw wbError(CODES.INVALID_CONTENT, `intent 只能是 ${DECLARATION_INTENTS.join(' / ')}`, { data: { intent: intentValue } })
  const authorityValue = String(authority ?? 'provisional').trim()
  if (authorityValue === 'confirmed') throw wbError(CODES.INVALID_CONTENT, '工具不能把声明标为 confirmed：confirmed 只由用户裁决/面板确认，AI 不得自报确认者。', { hint: '先用 provisional / disputed / superseded / unknown 记录，再请用户裁决/确认。' })
  if (!DECLARATION_AUTHORITIES.includes(authorityValue)) throw wbError(CODES.INVALID_CONTENT, `authority 只能是 ${DECLARATION_AUTHORITIES.join(' / ')}（confirmed 仅用户可给）`, { data: { authority: authorityValue } })
  const fromLine = from === null || from === undefined ? null : Number(from)
  const toLine = to === null || to === undefined ? null : Number(to)
  if (fromLine !== null && (!Number.isInteger(fromLine) || fromLine < 1)) throw wbError(CODES.INVALID_CONTENT, 'from 必须是 ≥1 的整数行号。')
  if (toLine !== null && (!Number.isInteger(toLine) || toLine < 1)) throw wbError(CODES.INVALID_CONTENT, 'to 必须是 ≥1 的整数行号。')
  if (fromLine !== null && toLine !== null && toLine < fromLine) throw wbError(CODES.INVALID_CONTENT, 'to 不能小于 from。')
  const data = loadDeclarations(context)
  if (supersedes && !(data.items ?? []).some((row) => String(row?.id ?? '') === String(supersedes).trim())) {
    throw wbError(CODES.NOT_FOUND, `supersedes 指向的声明不存在：${supersedes}`)
  }
  const now = new Date().toISOString()
  const manifestDigest = hashPort.sha256(JSON.stringify((manifest.sources ?? []).map((s) => s.path ?? s.url ?? ''))).slice(0, 8)
  const item = {
    id: `decl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    path: sourcePath,
    from: fromLine,
    to: toLine,
    origin: originValue,
    intent: intentValue,
    authority: authorityValue,
    scope: String(scope ?? 'global').trim() || 'global',
    target: String(target ?? '').trim().slice(0, 300) || null,
    supersedes: String(supersedes ?? '').trim().slice(0, 120) || null,
    confirmation: null,
    evidence: { sourceRole: source.role ?? null, manifestDigest },
    note: String(note ?? '').slice(0, 500),
    reason: String(reason ?? '').slice(0, 300),
    createdAt: now,
  }
  data.version = 1
  data.items.unshift(item)
  data.updatedAt = now
  saveDeclarations(context, data)
  return { ok: true, declared: item, total: data.items.length, note: '声明意图已记录为未确认元数据；不写 canon，confirmed 只能由用户确认。' }
}

/** EX-01 用户确认/驳回（只由面板 owner 动作调用；agent 工具不暴露此入口）。 */
export function decideDeclaration(context, { id = null, decision = 'confirm', basis = '' } = {}) {
  const declId = String(id ?? '').trim()
  if (!declId) throw wbError(CODES.INVALID_CONTENT, '面板声明决定需要 id。')
  const choice = String(decision ?? '').trim().toLowerCase()
  if (!['confirm', 'reject'].includes(choice)) throw wbError(CODES.INVALID_CONTENT, 'decision 只能是 confirm / reject。')
  const data = loadDeclarations(context)
  const item = data.items.find((row) => String(row.id) === declId)
  if (!item) throw wbError(CODES.NOT_FOUND, `找不到声明记录 ${declId}。`)
  const at = new Date().toISOString()
  if (choice === 'confirm') {
    item.authority = 'confirmed'
    item.confirmation = { by: 'user', at, source: 'panel', decision: 'confirmed', basis: String(basis ?? '').slice(0, 300) }
    delete item.status
  } else {
    item.confirmation = { by: 'user', at, source: 'panel', decision: 'rejected', basis: String(basis ?? '').slice(0, 300) }
    item.status = 'rejected'
  }
  item.updatedAt = at
  if (choice === 'confirm' && item.supersedes) {
    const old = data.items.find((row) => String(row?.id ?? '') === String(item.supersedes))
    if (old && old !== item) { old.authority = 'superseded'; old.status = 'superseded'; old.supersededBy = item.id; old.updatedAt = at }
  }
  data.updatedAt = at
  saveDeclarations(context, data)
  return { decided: item, total: data.items.length, note: choice === 'confirm' ? '声明已由用户确认（confirmed）。' : '声明已被用户驳回。' }
}
/** 列出声明意图台账（可按 path 过滤）。 */
export function listDeclarations(context, { path = null } = {}) {
  const data = loadDeclarations(context)
  const wanted = String(path ?? '').trim()
  const items = wanted ? data.items.filter((item) => String(item.path ?? '') === wanted) : data.items
  return { ok: true, items, total: items.length, file: relPath(context, declarationsPath(context.paths)), note: '这是 EX-01 声明意图台账（origin/intent/authority/scope）；工具只记 provisional 等未确认状态，confirmed 需用户裁决。' }
}
export function manifestPath(paths) {
  return fsPort.join(paths.logs, MANIFEST_FILE)
}

function loadManifest(paths) {
  try {
    const parsed = JSON.parse(fsPort.readFileSync(manifestPath(paths), 'utf8'))
    return parsed && Array.isArray(parsed.sources) ? parsed : null
  } catch {
    return null
  }
}

function activeFrozenHandoff(context, manifestSha256) {
  const cutDir = fsPort.join(context.dirs?.work ?? context.cwd, '交接')
  if (!fsPort.existsSync(cutDir)) return null
  const readJson = (file) => {
    try { return JSON.parse(fsPort.readFileSync(file, 'utf8')) } catch { return null }
  }
  for (const name of fsPort.listNames(cutDir)) {
    if (!name.startsWith('交接-') || !name.endsWith('.json')) continue
    const abs = fsPort.join(cutDir, name)
    const handoff = readJson(abs)
    if (!handoff) continue
    if (String(handoff.group?.gid ?? '') !== String(context.groupId)) continue
    if (handoff.manifestSha256 !== manifestSha256) continue
    const report = handoff.curatorReportPath ? readJson(fsPort.resolve(context.cwd, handoff.curatorReportPath)) : null
    const dataDir = context.config?.dataDir ?? context.dataDir ?? null
    const rel = fsPort.relative(context.cwd, abs).replace(/\\/g, '/')
    const trusted = dataDir ? findTrustedHandoff(dataDir, rel) : null
    const handoffSha256 = hashPort.sha256(fsPort.readFileSync(abs))
    const trustedValid = Boolean(trusted && trusted.handoffSha256 === handoffSha256)
    if (report?.finalized !== true) return { file: name, abs, handoff, dataDir, trusted, trustedValid, stage: 'curator' }
    if (handoff.experts?.optimizer) {
      const opt = handoff.optimizerWorkbookPath ? readJson(fsPort.resolve(context.cwd, handoff.optimizerWorkbookPath)) : null
      if (opt?.finalized !== true) return { file: name, abs, handoff, dataDir, trusted, trustedValid, stage: 'optimizer' }
    }
  }
  return null
}

/**
 * 历史台账里的来源键（2026-12-05 用户裁决：引用判定要**认历史**）。
 *
 * 场景：清单被重写/精简后，条目里「用户原文」指向的来源不在当前清单里 —— 旧版一律报 V9
 * 「匹配不到任何已确认来源」，成片报错把导出堵死，而那条来源其实在台账里被引用过。
 * 现在：只要台账里有（`引用历史.json` 的 entries），V9 降级为警告，判层按"历史来源"放行。
 */
function historyKeySet(context) {
  const keys = new Set()
  const history = loadHistorySafely(context)
  for (const entry of history.entries ?? []) {
    if (entry?.url) {
      keys.add(`url:${entry.url}`)
      continue
    }
    const raw = entry?.path
    if (typeof raw !== 'string' || !raw.trim()) continue
    const abs = fsPort.isAbsolute(raw) ? fsPort.resolve(raw) : fsPort.resolve(context.cwd, raw)
    keys.add(`file:${normalizePath(abs).toLowerCase()}`)
  }
  return keys
}

export function roleResolverFor(context) {
  const manifest = loadManifest(context.paths)
  const absolute = manifest
    ? {
        ...manifest,
        sources: manifest.sources.map((source) => ({
          ...source,
          path: typeof source.path === 'string' && source.path && !fsPort.isAbsolute(source.path)
            ? fsPort.resolve(context.cwd, source.path)
            : source.path,
        })),
      }
    : null
  const base = buildRoleResolver({
    manifest: absolute,
    cwd: context.cwd,
    repoDir: context.paths.repo,
    port: fsPort,
  })
  const known = historyKeySet(context)
  return Object.assign(base, {
    /** 这条定位符是否在历史台账里（用于把 V9 降级成警告，而不是当假溯源）。 */
    historyKnown(raw) {
      const text = String(raw ?? '').trim()
      if (!text) return false
      if (/^https?:\/\//i.test(text)) return known.has(`url:${text}`)
      const abs = fsPort.isAbsolute(text) ? fsPort.resolve(text) : fsPort.resolve(context.cwd, text)
      return known.has(`file:${normalizePath(abs).toLowerCase()}`)
    },
  })
}

export function listSources(context, { limit = 200, offset = 0 } = {}) {
  const manifest = loadManifest(context.paths)
  const history = loadHistorySafely(context)
  const fileKey = (p) => `file:${normalizePath(p).toLowerCase()}`
  const byKey = new Map()
  for (const entry of history.entries ?? []) {
    if (entry?.key) byKey.set(entry.key, entry)
    if (entry?.url) byKey.set(`url:${entry.url}`, entry)
    if (entry?.path) {
      const abs = fsPort.isAbsolute(entry.path) ? fsPort.resolve(entry.path) : fsPort.resolve(context.cwd, entry.path)
      byKey.set(fileKey(abs), entry)
      byKey.set(fileKey(fsPort.relative(context.cwd, abs)), entry)
    }
  }
  const rows = (manifest?.sources ?? []).map((source) => {
    const relPath = normalizePath(source.path)
    const absPath = fsPort.resolve(context.cwd, relPath)
    const hit = byKey.get(fileKey(absPath))
      ?? byKey.get(fileKey(relPath))
      ?? byKey.get(`url:${source.url ?? relPath}`)
      ?? null
    const times = Number(hit?.times ?? 0)
    return {
      path: relPath,
      url: source.url ?? null,
      label: source.label ?? relPath,
      role: source.role ?? 'user-material',
      group: source.group ?? null,
      kind: source.kind ?? 'file',

      bytes: source.bytes ?? null,
      size: source.size ?? null,

      status: times > 0 ? 'historical' : 'new',
      times,
      firstSeenAt: hit?.firstSeenAt ?? null,
      lastSeenAt: hit?.lastSeenAt ?? null,
    }
  })
  const start = Math.max(0, Number(offset) || 0)
  const max = Math.max(1, Math.min(100000, Number(limit) || 200))
  const sources = rows.slice(start, start + max)
  return {
    ok: true,

    hasManifest: Boolean(manifest) && rows.length > 0,
    generatedAt: manifest?.generatedAt ?? null,
    total: rows.length,
    counts: {
      files: rows.filter((row) => row.kind !== 'url').length,
      urls: rows.filter((row) => row.kind === 'url').length,
      fresh: rows.filter((row) => row.status === 'new').length,
      historical: rows.filter((row) => row.status === 'historical').length,
    },
    offset: start,
    limit: max,
    nextOffset: start + max < rows.length ? start + max : null,
    sources,
    hint: manifest ? null : '还没有确认过的来源：先在面板「载入」里生成清单并提交确认。',
  }
}

/**
 * 父代理修正单条已确认来源的 role 标签（不增删来源）。
 * 写入来源清单并保留审计记录；只改 role，不改 label/content/path/group。
 */
export function relabelSource(context, { path: rawPath = null, role = null, reason = '', actor = 'parent-agent' } = {}) {
  const wanted = normalizePath(rawPath)
  if (!wanted) throw wbError(CODES.INVALID_CONTENT, 'relabel 需要 path。', { hint: '传来源清单里的相对路径或 URL。' })
  const nextRole = String(role ?? '').trim()
  const allowed = new Set(Object.values(SOURCE_ROLES))
  if (!allowed.has(nextRole) || nextRole === SOURCE_ROLES.EXCLUDE) {
    throw wbError(CODES.INVALID_NAME, `来源 role 不合法：${nextRole || '（空）'}`, { hint: `可用：${[...allowed].filter((r) => r !== SOURCE_ROLES.EXCLUDE).join(' / ')}` })
  }
  const manifest = loadManifest(context.paths)
  if (!manifest) throw wbError(CODES.NOT_FOUND, '还没有已确认来源清单，无法修正 role 标签。')
  const manifestFile = manifestPath(context.paths)
  const manifestSha256 = hashPort.sha256(fsPort.readFileSync(manifestFile))
  const frozen = activeFrozenHandoff(context, manifestSha256)
  if (frozen) {
    const started = Array.isArray(frozen.trusted?.startedRoles) ? frozen.trusted.startedRoles : []
    if (!frozen.trusted || !frozen.trustedValid || started.length > 0 || frozen.stage !== 'curator') {
      throw wbError(CODES.INVALID_CONTENT, `来源清单已被未完成的专家任务冻结（${frozen.file}，${frozen.stage} 阶段）。`, {
        hint: '冻结后不能直接改 role；请先完成或显式作废该轮，再重新委托。',
        data: { frozenBy: frozen.file, stage: frozen.stage, startedRoles: started },
      })
    }
  }
  const matches = manifest.sources.filter((source) => {
    const display = normalizePath(source.path || source.url || '')
    return display === wanted
  })
  if (matches.length !== 1) {
    throw wbError(CODES.NOT_FOUND, matches.length > 1 ? `来源标签匹配到 ${matches.length} 条，请用更精确的路径。` : `来源清单里没有：${wanted}`, {
      data: { path: wanted, matches: matches.length },
    })
  }
  const source = matches[0]
  const before = source.role ?? 'user-material'
  if (before === nextRole) return { ok: true, changed: false, path: wanted, role: nextRole, source: listSources(context).sources.find((row) => row.path === wanted || row.url === wanted) ?? null }
  source.role = nextRole
  manifest.updatedAt = new Date().toISOString()
  const file = manifestFile
  const tmp = `${file}.tmp-${process.pid}`
  fsPort.writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  fsPort.renameSync(tmp, file)
  // W01：预检阶段（专家尚未启动）的合法 relabel 由 Host 事务性重封交接包；
  // 已启动/已进入后续阶段则上面的 frozen 分支已经拒绝，绝不只改清单不重封。
  if (frozen) {
    const rel = fsPort.relative(context.cwd, manifestFile).replace(/\\/g, '/')
    const snapshot = buildManifestSnapshot({ cwd: context.cwd, manifestPath: rel, groupId: context.groupId })
    frozen.handoff.manifestPath = snapshot.manifestPath
    frozen.handoff.manifestSha256 = snapshot.manifestSha256
    frozen.handoff.manifestDigest = snapshot.manifestDigest
    frozen.handoff.sources = snapshot.sources
    frozen.handoff.updatedAt = new Date().toISOString()
    const nextText = `${JSON.stringify(frozen.handoff, null, 2)}\n`
    const handoffTmp = `${frozen.abs}.tmp-${process.pid}`
    fsPort.writeFileSync(handoffTmp, nextText, 'utf8')
    fsPort.renameSync(handoffTmp, frozen.abs)
    const handoffSha256 = hashPort.sha256(fsPort.readFileSync(frozen.abs))
    rememberTrustedHandoff(frozen.abs, handoffSha256)
    if (frozen.dataDir) {
      registerTrustedHandoff(frozen.dataDir, {
        handoffPath: fsPort.relative(context.cwd, frozen.abs).replace(/\\/g, '/'),
        handoffSha256,
        runId: frozen.handoff.runId ?? null,
        group: frozen.handoff.group ?? null,
        taskPath: frozen.handoff.taskPath ?? null,
        ownerSessionId: frozen.handoff.sessionId ?? null,
        source: 'relabel-reseal',
      })
    }
  }
  const audit = {
    at: new Date().toISOString(),
    actor,
    path: wanted,
    oldRole: before,
    newRole: nextRole,
    reason: String(reason ?? '').trim() || '(父代理修正 role 标签)',
  }
  const auditFile = fsPort.join(context.paths.logs, '来源角色修正记录.jsonl')
  try {
    fsPort.mkdirSync(context.paths.logs, { recursive: true })
    fsPort.appendFileSync(auditFile, `${JSON.stringify(audit)}\n`, 'utf8')
  } catch {
    /* 审计失败不回滚已写入的 role */
  }
  return { ok: true, changed: true, path: wanted, oldRole: before, role: nextRole, audit, auditFile: normalizePath(fsPort.relative(context.cwd, auditFile)) }
}

export function checkSource(context, { path: rawPath = null } = {}) {
  const wanted = normalizePath(rawPath)
  if (!wanted) throw wbError(CODES.INVALID_CONTENT, 'check 需要 path。', { hint: '传相对工作区的路径，例如 大肥鱼仓库/<组>/投递/示例稿.txt' })
  const listed = listSources(context, { limit: 100000 })
  const hit = listed.sources.find((source) => normalizePath(source.path) === wanted || normalizePath(source.url) === wanted)
  if (hit) return { ok: true, found: true, source: hit, counts: listed.counts }
  return {
    ok: true,
    found: false,
    path: wanted,

    candidates: listed.sources
      .filter((source) => normalizePath(source.path).endsWith(fsPort.basename(wanted)))
      .slice(0, 10)
      .map((source) => source.path),
    hint: listed.hasManifest ? '这个路径不在已确认清单里：要么写错了，要么它没被确认过。' : '还没有确认过的来源。',
  }
}

function normalizePath(value) {
  return String(value ?? '')
    .replace(/[\\/]+/g, '/')
    .replace(/^\.\//, '')
    .trim()
}

function inside(root, target) {
  const base = fsPort.resolve(root)
  const abs = fsPort.resolve(target)
  const rel = fsPort.relative(base, abs)
  return rel === '' || (!rel.startsWith('..') && !fsPort.isAbsolute(rel))
}

function loadHistorySafely(context) {
  try {
    const file = fsPort.join(context.paths.logs, '引用历史.json')
    if (!fsPort.existsSync(file)) return { entries: [] }
    const parsed = JSON.parse(fsPort.readFileSync(file, 'utf8'))
    return parsed && Array.isArray(parsed.entries) ? parsed : { entries: [] }
  } catch {
    return { entries: [] }
  }
}

export function resolveSource(context, rawPath) {
  const rel = normalizePath(rawPath)
  if (!rel) return null
  if (/^https?:\/\//i.test(rel) || fsPort.isAbsolute(rel) || /^[A-Za-z]:[\\/]/.test(rel)) return null
  const segments = rel.split('/')
  if (segments.some((part) => part === '..' || part === '')) return null
  const manifest = loadManifest(context.paths)
  if (!manifest) return null
  const matches = manifest.sources.filter((source) => {
    if (source?.kind === 'url' || source?.url) return false
    const sourcePath = normalizePath(source?.path)
    if (!sourcePath || sourcePath !== rel) return false
    const group = source?.group == null ? null : String(source.group)
    return group === String(context.groupId)
  })
  if (matches.length !== 1) return null
  const abs = fsPort.resolve(context.cwd, rel)
  if (!inside(context.cwd, abs) || !inside(context.paths.repo, abs)) return null
  let real
  let realCwd
  let realRepo
  try {
    real = fsPort.realpathSync(abs)
    realCwd = fsPort.realpathSync(context.cwd)
    realRepo = fsPort.realpathSync(context.paths.repo)
  } catch {
    return null
  }
  if (!inside(realCwd, real) || !inside(realRepo, real)) return null
  try {
    if (!fsPort.statSync(real).isFile()) return null
  } catch {
    return null
  }
  const ext = fsPort.extname(abs).toLowerCase()
  return {
    abs,
    file: fsPort.relative(context.cwd, abs).split(fsPort.sep).join('/'),
    kind: ext === '.docx' ? 'docx' : ext === '.doc' ? 'doc' : ext === '.zip' ? 'zip' : ext === '.zstd' ? 'zstd' : ext === '.html' || ext === '.htm' ? 'html' : 'text',
    read() {
      return extractionPort.extractSourceText(abs)
    },
  }
}

export function sourceText(context, { path: rawPath = null, from = null, to = null, maxChars = 12000, fromChar = 0 } = {}) {
  const resolved = resolveSource(context, rawPath)
  if (!resolved) {
    throw wbError(CODES.NOT_FOUND, `读不到来源文件：${rawPath ?? '(未给 path)'}`, {
      hint: '路径相对工作区；先 wb_sources{action:"list"} 看已确认来源的 path。',
      data: { tried: [rawPath].filter(Boolean) },
    })
  }
  let text
  try {
    text = resolved.read()
  } catch (error) {
    throw wbError(CODES.INVALID_CONTENT, `来源正文抽取失败：${rawPath ?? resolved.file} —— ${error?.message ?? error}`, {
      hint: '确认文件没有损坏；旧版 Word 可在 Word 中另存为 .docx 后重试。',
      data: { path: resolved.file, kind: resolved.kind },
    })
  }
  const lines = text.split(/\r?\n/)
  const start = from === null || from === undefined ? 1 : Math.max(1, Number(from))
  const end = to === null || to === undefined ? lines.length : Math.min(lines.length, Number(to))
  const fullSlice = lines.slice(start - 1, Math.max(start, end)).join('\n')
  const charStart = Math.max(0, Number(fromChar) || 0)
  const slice = fullSlice.slice(charStart)
  const limit = Math.max(200, Math.min(60000, Number(maxChars) || 12000))
  const clipped = slice.length > limit
  return {
    ok: true,
    path: normalizePath(rawPath),
    file: resolved.file,
    kind: resolved.kind,
    totalLines: lines.length,
    range: `${start}-${Math.max(start, end)}`,
    chars: text.length,
    text: clipped ? slice.slice(0, limit) : slice,
    truncated: clipped,
    nextRange: clipped ? `${start + slice.slice(0, limit).split('\n').length - 1}-${Math.max(start, end)}` : null,
    nextChar: clipped ? charStart + limit : null,

    note: '行号以本工具返回的 range 为准；正文缓存只在会话内有效。',
  }
}
