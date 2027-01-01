// 面板独占通道（扫描 → 确认 → 任务书 → 导入）。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-panel-pipeline

import { portOf } from '../../ports/index.mjs'
import { VALID_ROLES, coercedRoleEntries, sourceKeyOf, sourcesFromEntries } from './manifest-sources.mjs'
import { QUICK_DIR_NAME, QUICK_MARKER } from './quick.mjs'
import { discoverCorpus, readLinksFile, estimateSources, SHARE_URL_RE, findSplitFiles, writeShareSession } from '../sources/index.mjs'
import { groupDirsOf, bindSession, listReleasedGroups } from '../workspace/index.mjs'
import { wbError, CODES } from '../../kernel/index.mjs'
import { RUN_MODES, resolveRunTier } from '../../domain/policy/index.mjs'
import { ledgerStatus, optimizerLedgerRelPath, readOptimizerLedger } from '../experts/index.mjs'
import { expertPanelList } from '../../domain/experts/index.mjs'
import {
  HISTORY_FILE,
  HISTORY_MD_FILE,
  classifySelection,
  composePrompt,
  countEntryRefs,
  draftAdviceLine,
  effectiveWindows,
  findHistoryMatch,
  loadHistory,
  loadPanelSettings,
  mergeIntoHistory,
  profileFile,
  promptLibrary,
  renderHistoryMarkdown,
  saveHistory,
  scanDrafts,
  settingsContract,
  honestyContract,
  statusForPanel,
} from './settings.mjs'
import { planSourceBudget } from '../../domain/sources/index.mjs'

const fsPort = portOf('fs')
const hashPort = portOf('hash')
const dbPort = portOf('db')
const pluginDbPort = portOf('pluginDb')
const workspacePort = portOf('workspace')
const extractionPort = portOf('extraction')
const { atomicWriteFile, escapeCell, fmtBytes, REPO_INBOX_NAME, relativeToWorkspace, groupDirsV2, FEATURE_ORDER, readFeatures } = fsPort
const { listGroupRowsV2, createGroupV2 } = workspacePort
const groupRowsV2 = (context, { includeArchived = false } = {}) => listGroupRowsV2(context, { includeArchived })
const dao = dbPort.dao
const { fileSizeOf, ingestShare, extractSourceText } = extractionPort


const INVENTORY_FILE = '清单.json'
export const MANIFEST_FILE = '来源清单.json'
export const GROUP_MAP_FILE = '来源分组.json'
const CHECKLIST_MD_FILE = '来源核对表.md'

const CHECKED_FILE = '清单勾选.json'

export { VALID_ROLES }

const LINK_NAMES_FILE = '链接名称.json'

function pipelinePaths(paths) {
  return {
    inventory: fsPort.join(paths.logs, INVENTORY_FILE),
    manifest: fsPort.join(paths.logs, MANIFEST_FILE),
    history: fsPort.join(paths.logs, HISTORY_FILE),
    historyMd: fsPort.join(paths.logs, HISTORY_MD_FILE),
    groupMap: fsPort.join(paths.logs, GROUP_MAP_FILE),
    checklist: fsPort.join(paths.logs, CHECKLIST_MD_FILE),
    linkNames: fsPort.join(paths.logs, LINK_NAMES_FILE),
    checked: fsPort.join(paths.logs, CHECKED_FILE),
    progress: fsPort.join(paths.logs, '进度.json'),
    task: paths.task,
  }
}

export function checkedKeyOf(entry) {
  if (!entry || typeof entry !== 'object') return null
  if (entry.kind === 'url') return `url:${entry.url ?? ''}`
  if (entry.kind === 'file') return `file:${entry.relPath ?? entry.path ?? ''}`
  return entry.id ?? null
}

export function saveChecked(context, { checked = [] } = {}) {
  const paths = pipelinePaths(context.paths)
  const map = {}
  for (const key of Array.isArray(checked) ? checked : []) {
    if (typeof key === 'string' && key.trim()) map[key.trim()] = true
  }
  const dbSaved = saveSessionCheckedToDb(context, map)
  writeJson(paths.checked, map)
  return { ok: true, saved: Object.keys(map).length, file: relativeToWorkspace(context.paths, paths.checked), sessionScoped: Boolean(dbSaved), checkedAt: dbSaved?.checkedAt ?? null }
}

function readJson(file) {
  try {
    return JSON.parse(fsPort.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function writeJson(file, value) {
  return atomicWriteFile(file, `${JSON.stringify(value, null, 2)}\n`)
}

function inventoryOwners(entry) {
  const owners = Array.isArray(entry?.gids) && entry.gids.length > 0 ? entry.gids : [entry?.gid]
  return [...new Set(owners.filter(Boolean).map(String))]
}

function groupInventoryView(inventory, gid) {
  const entries = (inventory.entries ?? []).filter((entry) => inventoryOwners(entry).includes(String(gid)))
  const sections = (inventory.groups ?? []).map((section) => {
    const rows = entries.filter((entry) => inventoryOwners(entry).includes(String(section.gid)))
    return {
      ...section,
      entries: rows,
      count: rows.length,
      newCount: rows.filter((entry) => entry.status === 'new').length,
      historyCount: rows.filter((entry) => entry.status === 'history').length,
    }
  }).filter((section) => String(section.gid) === String(gid))
  return {
    ...inventory,
    group: { gid: String(gid), name: sections[0]?.name ?? null },
    entries,
    groups: sections,
    counts: {
      ...(inventory.counts ?? {}),
      files: entries.filter((entry) => entry.kind === 'file').length,
      urls: entries.filter((entry) => entry.kind === 'url').length,
      invalid: entries.filter((entry) => entry.kind === 'invalid').length,
      fresh: entries.filter((entry) => entry.status === 'new').length,
      historical: entries.filter((entry) => entry.status === 'history').length,
    },
    extraGids: Array.isArray(inventory.extraGids) ? inventory.extraGids.filter((value) => String(value) === String(gid)) : [],
  }
}

function withInventoryDb(context, callback) {
  const port = context?.ports?.pluginDb ?? pluginDbPort
  const dataDir = context?.config?.dataDir ?? context?.config?.data_dir ?? null
  if (!port?.openPluginDb || !dataDir) return null
  let db = null
  try {
    db = port.openPluginDb({ dataDir, roots: [context.cwd] })
    if (!db) return null
    const workspaceId = port.ensureWorkspace(db, { rootPath: context.cwd })
    return callback(db, workspaceId, port)
  } finally {
    if (db) { try { port.closePluginDb(db) } catch { /* ignore */ } }
  }
}

function saveInventorySnapshots(context, inventory) {
  if (!inventory || !Array.isArray(inventory.entries)) return false
  try {
    return Boolean(withInventoryDb(context, (db, workspaceId, port) => {
      const now = new Date().toISOString()
      port.saveInventorySnapshot(db, { workspaceId, groupId: '*', kind: 'candidates', payload: inventory, now })
      const gids = new Set([
        ...(inventory.groups ?? []).map((section) => String(section.gid)),
        ...inventory.entries.flatMap((entry) => inventoryOwners(entry)),
      ])
      for (const gid of gids) {
        port.saveInventorySnapshot(db, { workspaceId, groupId: gid, kind: 'group', payload: groupInventoryView(inventory, gid), now })
      }
      return true
    }))
  } catch {
    return false
  }
}

function saveSessionCheckedToDb(context, checked) {
  if (!context?.sessionId) return null
  try {
    return withInventoryDb(context, (db, workspaceId, port) => {
      if (typeof port.saveSessionChecked !== 'function') return null
      return port.saveSessionChecked(db, { sessionId: context.sessionId, cwd: context.cwd, workspaceId, checked })
    })
  } catch { return null }
}

function readSessionCheckedFromDb(context) {
  if (!context?.sessionId) return null
  try {
    return withInventoryDb(context, (db, workspaceId, port) => {
      if (typeof port.loadSessionChecked !== 'function') return null
      return port.loadSessionChecked(db, { sessionId: context.sessionId, cwd: context.cwd })
    })
  } catch { return null }
}

function applySessionChecked(context, inventory) {
  if (!inventory || !Array.isArray(inventory.entries)) return inventory
  const map = readSessionCheckedFromDb(context)
  if (!map) return inventory
  return { ...inventory, entries: inventory.entries.map((entry) => ({ ...entry, checked: map[checkedKeyOf(entry)] === true })) }
}

function saveSessionTaskbookToDb(context, { taskbookPath, taskbookSha256, groupId = null }) {
  if (!context?.sessionId) return null
  try {
    return withInventoryDb(context, (db, workspaceId, port) => {
      if (typeof port.saveSessionTaskbook !== 'function') return null
      return port.saveSessionTaskbook(db, { sessionId: context.sessionId, cwd: context.cwd, workspaceId, taskbookPath, taskbookSha256, groupId })
    })
  } catch { return null }
}

function readInventoryForContext(context, paths) {
  try {
    const snapshot = withInventoryDb(context, (db, workspaceId, port) => port.loadInventorySnapshot(db, { workspaceId, groupId: '*', kind: 'candidates' }))
    if (snapshot && Array.isArray(snapshot.entries)) return applySessionChecked(context, snapshot)
  } catch {
    /* fallback：旧工作区或控制面不可用时继续读兼容清单文件 */
  }
  return applySessionChecked(context, readJson(paths.inventory))
}

export { fmtBytes }

function normKey(file) {
  return fsPort.resolve(String(file ?? '')).replace(/\\/g, '/').toLowerCase()
}

function absKeyOf(cwd, file) {
  const raw = String(file ?? '')
  return fsPort.isAbsolute(raw) ? normKey(raw) : normKey(fsPort.join(cwd, raw))
}

function relOf(cwd, file) {
  return fsPort.relative(cwd, file).split(fsPort.sep).join('/')
}

export { sourceKeyOf }

export function loadGroupMap(file) {
  const parsed = readJson(file)
  const groups = parsed && typeof parsed.groups === 'object' && parsed.groups ? parsed.groups : {}
  return { version: 1, updatedAt: parsed?.updatedAt ?? null, groups }
}

function saveGroupMap(file, map) {
  const next = { ...map, version: 1, updatedAt: new Date().toISOString() }
  writeJson(file, next)
  return next
}

function groupOfFile(context, file, groupMap) {
  const rel = relOf(context.cwd, file).split('/')
  {
    const repoRel = relOf(context.cwd, context.paths.repo).split('/').filter(Boolean)
    const isUnderRepo = repoRel.every((part, index) => rel[index] === part)
    if (isUnderRepo && rel.length > repoRel.length + 1) {
      const sub = rel[repoRel.length]
      const rows = listGroupRowsV2(context, { includeArchived: false })
      const hit = rows.find((g) => g.dir && g.dir === sub)
      if (hit) return hit.gid
    }
  }
  const inboxAt = rel.indexOf(REPO_INBOX_NAME)
  if (inboxAt >= 0 && rel.length > inboxAt + 2) {
    const sub = rel[inboxAt + 1]
    const hit = groupRowsV2(context).find((g) => g.dir && g.dir === sub)
    if (hit) return hit.gid
  }
  const key = normKey(file)
  for (const [gid, group] of Object.entries(groupMap.groups ?? {})) {
    if (Array.isArray(group?.files) && group.files.some((f) => absKeyOf(context.cwd, f) === key)) return gid
  }
  return context.groupId
}

function groupOfUrl(context, url, groupMap) {
  const needle = String(url ?? '').trim()
  if (!needle) return context.groupId
  for (const [gid, group] of Object.entries(groupMap.groups ?? {})) {
    if (Array.isArray(group?.urls) && group.urls.some((item) => String(item ?? '').trim() === needle)) return gid
  }
  return context.groupId
}

export function scanSources(context, input = {}) {
  const paths = pipelinePaths(context.paths)
  const discovery = discoverCorpus(context.cwd, {}, context.ports?.fs)
  const groupMap = loadGroupMap(paths.groupMap)
  const history = loadHistory(paths.history)
  const groups = listGroupRowsV2(context, { includeArchived: false }).map(({ gid, name, dir, archived, temporary }) => ({ gid, name, dir, archived, temporary }))
  const baseDirs = { repo: context.paths.repo, studio: context.paths.studio }
  const linkSources = groups.map((g) => ({
    gid: g.gid,
    ...readLinksFile(context.cwd, { file: groupDirsV2(baseDirs, g).linksFile }, context.ports?.fs),
  }))

  /**
   * 文件属于哪个组（2026-12-04）：**按目录归属**，不再一律归到会话绑定的组。
   *
   * 智能导入会把文件写进 `大肥鱼仓库/<组目录>/投递/`；扫描时如果只认 `context.groupId`，
   * 第二组导进去的文件也会被记成组 00 —— 于是「提交确认里选的分组」和执行区的待执行组对不上，
   * 而且任务书的来源清单全是 00。
   */
  const repoRel = relOf(context.cwd, context.paths.repo).replace(/\\/g, '/').toLowerCase()
  const inboxRel = relOf(context.cwd, context.paths.repoInbox).replace(/\\/g, '/').toLowerCase()
  const dirToGid = new Map()
  for (const g of groups) {
    const dir = String(g.dir ?? '').trim().toLowerCase()
    if (dir) dirToGid.set(dir, g.gid)
  }
  const gidOfFile = (abs) => {
    const rel = relOf(context.cwd, abs).replace(/\\/g, '/')
    const lower = rel.toLowerCase()
    if (repoRel && lower.startsWith(repoRel + '/')) {
      const rest = rel.slice(repoRel.length + 1).split('/')
      if (rest.length >= 2) {
        const byDir = dirToGid.get(String(rest[0] ?? '').toLowerCase())
        if (byDir) return byDir
      }
      return context.groupId
    }
    if (!lower.startsWith(inboxRel + '/')) return context.groupId
    const rest = lower.slice(inboxRel.length + 1).split('/')
    if (rest.length < 2) return context.groupId // 直接丢在 投递/ 根下 = 当前组
    return dirToGid.get(rest[0]) ?? context.groupId
  }
  const warnings = []
  const entries = []

  for (const file of discovery.corpus.files) {
    let profile
    try {
      profile = profileFile(file)
    } catch (error) {
      warnings.push(`画像失败（已跳过）：${relOf(context.cwd, file)} —— ${error.message}`)
      continue
    }
    const previous = findHistoryMatch(history, { kind: 'file', path: file, fingerprint: profile.fingerprint, label: profile.name })
    entries.push({
      id: `file:${file}`,
      kind: 'file',
      label: profile.name,
      path: file,
      relPath: relOf(context.cwd, file),
      gid: gidOfFile(file),
      bytes: profile.bytes,
      size: fmtBytes(profile.bytes),
      fingerprint: profile.fingerprint,
      role: profile.suspected,
      confidence: profile.confidence,
      reasons: profile.reasons ?? [],
      warnings: profile.warnings ?? [],

      status: previous.entry ? 'history' : 'new',

      matchedBy: previous.by,
      times: previous.entry?.times ?? 0,
      renamedFrom: previous.by === 'fingerprint' ? previous.entry?.path ?? null : null,
      checked: false,
      selectable: profile.readable !== false,
    })
  }
  for (const file of discovery.corpus.skipped) {
    const rel = relOf(context.cwd, file)
    warnings.push(`不支持的文件格式（已跳过）：${rel}`)
  }

  const linkNames = readJson(paths.linkNames) ?? {}
  /**
   * 链接的归属组（2026-12-05 用户裁决：**链接与文件同组**）。
   *
   * 以前 url 条目没有 `gid`，确认时落到"当时会话绑定的组"—— 第一次确认在 00 就永远钉在 00，
   * 后面在第三组确认也改不回来，于是 agent 读清单看到"4 条链接在 00/01"。
   * 现在按「智能导入时把它放进哪个组」定：查 来源分组.json 的 urls 列表，找不到才回落当前组。
   */
  const urlOwnerGid = (url, fallbackGid = context.groupId) => {
    for (const [gid, bucket] of Object.entries(groupMap.groups ?? {})) {
      if (Array.isArray(bucket?.urls) && bucket.urls.includes(url)) return gid
    }
    return fallbackGid
  }
  const seenUrls = new Set()
  for (const linkSource of linkSources) {
    for (const url of linkSource.urls) {
      if (seenUrls.has(url)) continue
      seenUrls.add(url)
    const displayName = typeof linkNames[url] === 'string' && linkNames[url].trim() ? linkNames[url].trim() : url
    const previous = findHistoryMatch(history, { kind: 'url', url, label: displayName })
    entries.push({
      id: `url:${url}`,
      kind: 'url',
      label: displayName,
      url,
      gid: urlOwnerGid(url, linkSource.gid),
      relPath: null,
      bytes: null,
      size: '（未抓取）',
      fingerprint: null,
      role: /chat\.deepseek\.com\/share\//.test(url) ? 'share' : 'web-page',
      confidence: 'high',
      reasons: ['链接来源：角色由来源类型确定，不参与入库判定'],
      warnings: [],
      status: previous.entry ? 'history' : 'new',
      matchedBy: previous.by,
      times: previous.entry?.times ?? 0,
      renamedFrom: null,
      checked: false,
      selectable: true,
    })
    }
  }

  const invalidLines = new Map()
  for (const linkSource of linkSources) {
    for (const line of linkSource.invalid ?? []) {
      if (!invalidLines.has(line)) invalidLines.set(line, linkSource.gid)
    }
  }
  for (const [line, gid] of invalidLines) {
    entries.push({
      id: `invalid:${line}`,
      kind: 'invalid',
      label: line,
      gid,
      relPath: null,
      bytes: null,
      size: '—',
      fingerprint: null,
      role: 'unknown',
      confidence: 'low',
      reasons: [],
      warnings: ['这一行不是可识别的 http(s) 链接，已忽略'],
      status: 'new',
      matchedBy: null,
      times: 0,
      renamedFrom: null,
      checked: false,
      selectable: false,
    })
  }

  const refs = countEntryRefs({ docsDir: context.dirs.docs, files: discovery.corpus.files })
  warnings.push(...(refs.warnings ?? []))
  for (const entry of entries) {

    entry.refEntries = entry.refEntries ?? 0
    entry.refLocators = entry.refLocators ?? 0
    if (entry.kind !== 'file') continue
    const hit = refs.byPath?.get(normKey(entry.path))
    entry.refEntries = hit?.entries ?? 0
    entry.refLocators = hit?.locators ?? 0
  }

  const checkedMap = readSessionCheckedFromDb(context) ?? readJson(paths.checked) ?? {}
  for (const entry of entries) entry.checked = checkedMap[checkedKeyOf(entry)] === true

  const gidsByUrl = new Map()
  for (const [gid, group] of Object.entries(groupMap.groups ?? {})) {
    for (const item of Array.isArray(group?.urls) ? group.urls : []) {
      const key = String(item ?? '').trim()
      if (!key) continue
      const owners = gidsByUrl.get(key) ?? []
      if (!owners.includes(gid)) owners.push(gid)
      gidsByUrl.set(key, owners)
    }
  }
  for (const entry of entries) {
    if (entry.kind === 'file') entry.gid = groupOfFile(context, entry.path, groupMap)
    else if (entry.kind === 'url') {
      const owners = gidsByUrl.get(String(entry.url ?? '').trim()) ?? []
      entry.gids = owners.length > 0 ? owners : [context.groupId]
      entry.gid = entry.gids[0]
    } else entry.gid = context.groupId
  }
  for (const entry of entries) {
    if (entry.kind !== 'file' && entry.kind !== 'url') continue
    const bucket = groupMap.groups[entry.gid] ?? { name: groupNameOf(groups, entry.gid), files: [], urls: [] }
    bucket.name = bucket.name || groupNameOf(groups, entry.gid)
    if (entry.kind === 'file') {
      const list = Array.isArray(bucket.files) ? bucket.files : []
      if (!list.some((f) => absKeyOf(context.cwd, f) === normKey(entry.path))) list.push(relOf(context.cwd, entry.path))
      bucket.files = list
    } else {
      const urls = Array.isArray(bucket.urls) ? bucket.urls : []
      const url = String(entry.url ?? '').trim()
      if (url && !urls.includes(url)) urls.push(url)
      bucket.urls = urls
    }
    groupMap.groups[entry.gid] = bucket
  }
  saveGroupMap(paths.groupMap, groupMap)

  const previousInventory = readInventoryForContext(context, paths) ?? readJson(paths.inventory)
  const previousExtraGids = Array.isArray(previousInventory?.extraGids) ? previousInventory.extraGids : []
  const sections = buildGroupSections(entries, groups, context.groupId, previousExtraGids)
  for (const section of sections) {
    section.count = section.entries.length
    section.newCount = section.entries.filter((e) => e.status === 'new').length
    section.historyCount = section.entries.filter((e) => e.status === 'history').length
  }

  const primaryLinksFile = context.paths.linksFile
  const skippedReasons = discovery.corpus.skipped.map((f) => {
    const ext = fsPort.extname(f).toLowerCase()
    return {
      path: relOf(context.cwd, f),
      ext,
      reason: '不支持的文件格式',
    }
  })
  const urlEntryCount = entries.filter((e) => e.kind === 'url').length
  const invalidEntryCount = entries.filter((e) => e.kind === 'invalid').length
  const inventory = {
    version: 1,
    generatedAt: new Date().toISOString(),
    cwd: context.cwd,
    corpusDir: relativeToWorkspace(context.paths, discovery.corpus.dir),
    linksFile: relativeToWorkspace(context.paths, primaryLinksFile),
    linksFiles: linkSources.map((source) => relativeToWorkspace(context.paths, source.file)),
    counts: {
      files: discovery.corpus.files.length,
      urls: urlEntryCount,
      invalid: invalidEntryCount,
      fresh: entries.filter((e) => e.status === 'new').length,
      historical: entries.filter((e) => e.status === 'history').length,
    },
    skipped: discovery.corpus.skipped.map((f) => relOf(context.cwd, f)),
    skippedReasons,
    groups: sections,
    entries,

    extraGids: previousExtraGids.filter((gid) => groups.some((g) => g.gid === gid)),
  }
  writeJson(paths.inventory, inventory)
  saveInventorySnapshots(context, inventory)

  const settings = loadPanelSettings(context.paths).settings
  const windows = effectiveWindows(settings)

  const counted = entries.filter((e) => e.kind !== 'invalid')
  const allFiles = counted.filter((e) => e.kind === 'file').map((e) => e.path)
  const allUrls = counted.filter((e) => e.kind === 'url').map((e) => e.url)
  const estimate = estimateSources({
    extractor: { extractSourceText, fileSizeOf },
    files: allFiles,
    urls: allUrls,
    model: typeof input?.model === 'string' && input.model.trim() ? input.model.trim() : null,
    provider: typeof input?.provider === 'string' && input.provider.trim() ? input.provider.trim() : null,
    cacheHitRate: Number.isFinite(Number(input?.cacheHitRate)) ? Number(input.cacheHitRate) : 0,
    loopFactor: Number.isFinite(Number(input?.loopFactor)) ? Number(input.loopFactor) : 1,
  })
  const sourceBudget = planSourceBudget({
    contextWindow: Number(input?.contextWindow ?? context.config?.contextWindow) || undefined,
    sources: (estimate.items ?? []).filter((item) => item.kind !== 'url').map((item) => ({
      path: relOf(context.cwd, item.file),
      tokens: item.tokens ?? 0,
    })),
  })
  const offpeak = statusForPanel({ peakWindows: windows.peakWindows, holidays: windows.holidays })
  const byGroup = sections.map((section) => ({
    gid: section.gid,
    name: section.name,
    total: section.entries.filter((e) => e.kind !== 'invalid').length,
    fresh: section.entries.filter((e) => e.kind !== 'invalid' && e.status === 'new').length,
    historical: section.entries.filter((e) => e.kind !== 'invalid' && e.status === 'history').length,
    bytes: section.entries.filter((e) => e.kind === 'file').reduce((n, e) => n + (e.bytes ?? 0), 0),
  }))
  const fileStatus = {
    total: counted.length,
    fresh: counted.filter((e) => e.status === 'new').length,
    historical: counted.filter((e) => e.status === 'history').length,
    files: allFiles.length,
    urls: allUrls.length,

    currentGroupTotal: counted.filter((e) => e.gid === context.groupId).length,
    byGroup,
  }

  return {
    ok: true,
    estimate: { ...estimate, scope: 'all-groups' },
    sourceBudget,
    offpeak,
    fileStatus,

    settings,

    inventory,
    inventoryPath: relativeToWorkspace(context.paths, paths.inventory),
    warnings,
    next:
      entries.length === 0
        ? `还没有可采集的来源：把资料放进「${relativeToWorkspace(context.paths, discovery.corpus.dir)}」，链接写进「${relativeToWorkspace(context.paths, primaryLinksFile)}」。`
        : '逐条勾选要处理的来源，然后点同一个按钮「提交确认」。',
  }
}

function groupNameOf(groups, gid) {
  return groups.find((g) => g.gid === gid)?.name ?? (gid === '00' ? '未分组' : gid)
}

function buildGroupSections(entries, groups, currentGid, extraGids = []) {
  const byGid = new Map()
  for (const entry of entries) {

    const owners = Array.isArray(entry.gids) && entry.gids.length > 0 ? entry.gids : [entry.gid]
    for (const gid of owners) {
      if (!byGid.has(gid)) byGid.set(gid, [])
      byGid.get(gid).push(entry)
    }
  }

  const gids = [...new Set([currentGid, ...extraGids, ...byGid.keys()])]
  const ordered = gids.sort((a, b) => (a === currentGid ? -1 : b === currentGid ? 1 : String(a).localeCompare(String(b))))
  return ordered.map((gid) => ({
    gid,
    name: groupNameOf(groups, gid),
    dir: groups.find((g) => g.gid === gid)?.dir ?? '',
    entries: byGid.get(gid) ?? [],
  }))
}

export function confirmSelection(context, { selected = null, roles = {}, entries: incoming = null, replace = false, revoke = [], force = false, freezeManifest = false } = {}) {
  const paths = pipelinePaths(context.paths)
  const inventory = readInventoryForContext(context, paths)
  if (!inventory || !Array.isArray(inventory.entries)) {
    throw wbError(CODES.INVALID_CONTENT, '还没有清单，先点「生成清单」。', {
      hint: '清单在 <组>/工作区/清单.json；没有它就没得确认。',
    })
  }

  const wanted = Array.isArray(selected) ? new Set(selected) : null
  const useIncoming = Array.isArray(incoming) ? incoming : null
  const chosen = (useIncoming ?? inventory.entries).filter((entry) => {
    if (entry.selectable === false) return false
    if (wanted) return wanted.has(entry.id)

    const fromInventory = inventory.entries.find((e) => e.id === entry.id)
    return entry.checked === true || fromInventory?.checked === true
  })

  const revokeIds = new Set((Array.isArray(revoke) ? revoke : []).map(String))
  if (chosen.length === 0 && revokeIds.size === 0) {
    throw wbError(CODES.INVALID_CONTENT, '一条都没勾选，没什么可确认的。', {
      hint: '在清单里勾上要处理的来源（至少一条）再点「提交确认」。',
    })
  }
  {
    const foreign = chosen.filter((entry) => {
      const owners = Array.isArray(entry.gids) && entry.gids.length > 0 ? entry.gids : [entry.gid]
      return !owners.includes(context.groupId)
    })
    // 只选其他组（没有一条当前组来源）时，不能把清单写进当前组的工作区；
    // 当前组 + 其他组一起选是 r61 的显式「跨组清单 → 临时组」入口，保留。
    const ownerSets = chosen.map((entry) => inventoryOwners(entry))
    const ownerSet = new Set(ownerSets.flat())
    if (foreign.length === chosen.length && foreign.length > 0 && ownerSet.size === 1) {
      throw wbError(CODES.INVALID_CONTENT, `不能只把其他组的来源确认进当前组 ${context.groupId}：${foreign.length} 条不属于当前组。`, {
        hint: '先切换到目标组，再只勾选该组的来源；如需合并多组请连同当前组来源一起勾选。',
        data: { groupId: context.groupId, foreign: foreign.map((entry) => entry.id) },
      })
    }
  }

  const selectedSources = sourcesFromEntries(chosen, { roles, groupId: context.groupId })

  const coercedRoles = coercedRoleEntries(chosen, roles)

  const revokedKeys = new Set(
    (useIncoming ?? inventory.entries)
      .filter((entry) => revokeIds.has(String(entry.id)))
      .map((entry) => sourceKeyOf(context.cwd, entry, context.ports.fs))
      .filter(Boolean),
  )

  const previousManifest = replace === true ? null : readJson(paths.manifest)
  const previousSources = Array.isArray(previousManifest?.sources) ? previousManifest.sources : []
  const previousKeys = new Set(previousSources.map((source) => sourceKeyOf(context.cwd, source, context.ports.fs)).filter(Boolean))
  const byKey = new Map()
  for (const source of previousSources) {
    const key = sourceKeyOf(context.cwd, source, context.ports.fs)
    if (!key || revokedKeys.has(key)) continue
    byKey.set(key, source)
  }
  for (const source of selectedSources) {
    const key = sourceKeyOf(context.cwd, source, context.ports.fs)
    if (!key) continue
    byKey.set(key, source)
  }
  const sources = [...byKey.values()]
  if (sources.length === 0) {
    throw wbError(CODES.INVALID_CONTENT, '确认之后一条来源都不剩了。', {
      hint: '要清空来源清单请用 replace:true；只想撤掉某几条请用 revoke 并保留其余勾选。',
    })
  }
  const added = sources.filter((source) => !previousKeys.has(sourceKeyOf(context.cwd, source, context.ports.fs))).length
  const removed = previousSources.filter((source) => !byKey.has(sourceKeyOf(context.cwd, source, context.ports.fs))).length

  /**
   * 清单收缩保护（2026-12-05 用户裁决）。
   *
   * 起因：一次「替换」把 28 条已被条目引用的来源从清单里抹掉，于是那些条目的定位符全部变成 V9
   * 「匹配不到任何已确认来源」，导出被 63 个错误堵死。默认并集（不 replace）不会掉来源，
   * 只有显式 replace 才会 —— 所以这里挡的就是"用 replace 把正在被引用的来源一起清掉"。
   * 真要清空传 `force:true`；只想撤几条用 `revoke`。
   */
  if (replace === true) {
    const ledgerNow = loadHistory(paths.history)
    // replace 时 previousSources 被刻意清空（这是它的语义），所以要单独读盘上那份做对比
    const onDiskSources = readJson(paths.manifest)?.sources ?? []
    const normKey = (key) => {
      const text = String(key ?? '')
      if (!text) return ''
      if (text.startsWith('url:')) return text.toLowerCase()
      if (text.startsWith('file:')) return `file:${text.slice(5).replace(/\\/g, '/').toLowerCase()}`
      return text.toLowerCase()
    }
    const referenced = new Set(
      (ledgerNow.entries ?? []).filter((entry) => Number(entry?.times ?? 0) > 0).map((entry) => normKey(entry.key)),
    )
    const dropped = onDiskSources.filter((source) => {
      const key = sourceKeyOf(context.cwd, source, context.ports.fs)
      if (!key || byKey.has(key)) return false
      return referenced.has(normKey(key))
    })
    if (dropped.length > 0 && force !== true) {
      const labels = dropped.slice(0, 5).map((source) => source.path ?? source.url ?? '(未知)')
      throw wbError(CODES.INVALID_CONTENT, `这次替换会丢掉 ${dropped.length} 条「已被条目引用」的来源，已拒绝。`, {
        hint: `确认要清空就传 force:true；只想撤几条请用 revoke。会被丢掉的：${labels.join('、')}${dropped.length > 5 ? ' 等' : ''}`,
        data: { dropped: dropped.map((source) => source.path ?? source.url ?? null) },
      })
    }
  }

  const normKeyOf = (key) => {
    const text = String(key ?? '')
    if (!text) return ''
    if (text.startsWith('url:')) return text.toLowerCase()
    if (text.startsWith('file:')) return `file:${text.slice(5).replace(/\\/g, '/').toLowerCase()}`
    return text.toLowerCase()
  }
  const manifestSignature = (list) =>
    JSON.stringify(
      (Array.isArray(list) ? list : [])
        .map((source) => ({
          key: normKeyOf(sourceKeyOf(context.cwd, source, context.ports.fs)),
          role: String(source?.role ?? ''),
          confirmed: source?.confirmed === true,
          group: String(source?.group ?? context.groupId ?? ''),
          kind: String(source?.kind ?? ''),
          path: source?.path ?? null,
          url: source?.url ?? null,
          fingerprint: source?.fingerprint ?? null,
          label: source?.label ?? null,
        }))
        .sort((a, b) => a.key.localeCompare(b.key)),
    )
  // 2027-01-01：清单内容完全一致时不得刷新 generatedAt —— 否则优化/整理专家运行期间，
  // 用户在面板重复确认会改写来源清单快照，导致交接包 manifestSha256/finalize 快照门失败。
  const sameManifest =
    previousManifest &&
    Array.isArray(previousManifest.sources) &&
    previousManifest.cwd === context.cwd &&
    manifestSignature(previousSources) === manifestSignature(sources)
  if (freezeManifest === true && !sameManifest) {
    throw wbError(CODES.INVALID_CONTENT, '专家任务正在运行，来源清单快照已冻结，不能确认修改后的清单。', {
      hint: '请等本轮专家结束（或取消本轮）后再修改/确认来源清单；当前运行不会因这次确认而改变来源范围。',
    })
  }
  const manifest = sameManifest
    ? previousManifest
    : { version: 1, generatedAt: new Date().toISOString(), cwd: context.cwd, sources }
  if (!sameManifest) writeJson(paths.manifest, manifest)

  const confirmedInventory = { ...inventory, confirmedAt: manifest.generatedAt ?? inventory.confirmedAt ?? new Date().toISOString() }
  writeJson(paths.inventory, confirmedInventory)
  saveInventorySnapshots(context, confirmedInventory)

  const history = loadHistory(paths.history)

  const classified = classifySelection({ entries: chosen.map((e) => ({ ...e, checked: true })) }, history)

  const ledgerClassified = classifySelection(
    { entries: chosen.filter((e) => !previousKeys.has(sourceKeyOf(context.cwd, e, context.ports.fs))).map((e) => ({ ...e, checked: true })) },
    history,
  )
  const merged = mergeIntoHistory(history, ledgerClassified)
  saveHistory(paths.history, merged)
  atomicWriteFile(paths.historyMd, renderHistoryMarkdown({ classified, history: merged, title: '世界全书助手' }))

  const groupMap = loadGroupMap(paths.groupMap)
  const nextGroups = {}
  for (const [gid, group] of Object.entries(groupMap.groups ?? {})) {
    nextGroups[gid] = { name: group?.name ?? groupNameOf(groupRowsV2(context), gid), files: [], urls: [] }
  }
  for (const source of sources) {
    const gid = source.group ?? context.groupId
    nextGroups[gid] = nextGroups[gid] ?? { name: groupNameOf(groupRowsV2(context), gid), files: [], urls: [] }
    nextGroups[gid].name = nextGroups[gid].name || groupNameOf(groupRowsV2(context), gid)
    if (source.kind === 'file') nextGroups[gid].files.push(source.path)
    else if (source.kind === 'url') {
      const url = String(source.url ?? source.path ?? '').trim()
      if (url) nextGroups[gid].urls.push(url)
    }
  }
  saveGroupMap(paths.groupMap, { ...groupMap, groups: nextGroups })

  atomicWriteFile(
    paths.checklist,
    renderChecklist(manifest, context, {
      coercedKeys: new Set(
        coercedRoles
          .map((item) => {
            const entry = chosen.find((e) => e.id === item.id)
            return entry ? sourceKeyOf(context.cwd, entry, context.ports.fs) : ''
          })
          .filter(Boolean),
      ),
    }),
  )

  const checkedMap = {}
  for (const source of sources) {
    const key = checkedKeyOf(source)
    if (key) checkedMap[key] = true
  }
  saveChecked(context, { checked: Object.keys(checkedMap) })

  return {
    ok: true,
    group: { gid: context.groupId, name: context.group?.name ?? null },
    confirmed: chosen.length,
    total: sources.length,
    added,
    removed,
    counts: classified.counts,
    fresh: classified.fresh.map((i) => i.label),
    historical: classified.historical.map((i) => i.label),
    renamed: classified.renamed,

    coercedRoles,
    confirmedGroups: Object.entries(nextGroups).map(([gid, g]) => ({ gid, name: g.name, files: g.files.length })),
    manifestPath: relativeToWorkspace(context.paths, paths.manifest),
    historyPath: relativeToWorkspace(context.paths, paths.history),
    groupMapPath: relativeToWorkspace(context.paths, paths.groupMap),
  next: '在右侧选一种运行方案（轻量 / 全量 / 增量），点「委托并运行任务」或「生成并复制指令」。',
  }
}

const ONBOARDING_FILE = 'onboarding.json'

function onboardingFile(context) {
  const dataDir = context.config?.dataDir
  return dataDir ? fsPort.join(fsPort.resolve(dataDir), ONBOARDING_FILE) : fsPort.join(context.paths.logs, ONBOARDING_FILE)
}

function readOnboarding(context) {
  try {
    const parsed = JSON.parse(fsPort.readFileSync(onboardingFile(context), 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : { seen: false }
  } catch {
    return { seen: false }
  }
}

export function saveOnboarding(context, { seen = true } = {}) {
  const file = onboardingFile(context)
  fsPort.mkdirSync(fsPort.dirname(file), { recursive: true })
  const next = { version: 1, seen: Boolean(seen), at: new Date().toISOString() }
  fsPort.writeFileSync(file, JSON.stringify(next, null, 2), 'utf8')
  return { ...next, file: relativeToWorkspace(context.paths, file) }
}

export function regroupSources(context, { createGroup: createName = null, moves = [] } = {}) {
  const paths = pipelinePaths(context.paths)
  const inventory = readInventoryForContext(context, paths)
  if (!inventory || !Array.isArray(inventory.entries)) {
    throw wbError(CODES.INVALID_CONTENT, '还没有待确认清单，先点「生成清单」。', {
      hint: '清单在 <组>/工作区/清单.json；没有它就没有可重组的条目。',
    })
  }

  const created = []
  if (createName !== null && createName !== undefined && String(createName).trim() !== '') {
    const row = createGroupV2(context, { name: String(createName).trim() })
    created.push({ gid: row.gid, name: row.name, dir: row.dir })
  }

  const wanted = new Map()
  for (const move of Array.isArray(moves) ? moves : []) {
    if (!move || move.id === undefined || move.id === null) continue
    const gid = String(move.gid ?? '').trim()
    if (!gid) continue
    wanted.set(String(move.id), gid)
  }

  let moved = 0
  const entries = inventory.entries.map((entry) => {
    const gid = wanted.get(String(entry.id))
    if (!gid || gid === entry.gid) return entry
    moved += 1

    return { ...entry, gid, ...(Array.isArray(entry.gids) ? { gids: [gid] } : {}) }
  })

  const groups = groupRowsV2(context)
  const known = new Set(groups.map((g) => g.gid))
  const extraGids = [
    ...new Set([...(Array.isArray(inventory.extraGids) ? inventory.extraGids : []), ...created.map((c) => c.gid)]),
  ].filter((gid) => known.has(gid))

  const sections = buildGroupSections(entries, groups, context.groupId, extraGids)
  for (const section of sections) {
    section.count = section.entries.length
    section.newCount = section.entries.filter((e) => e.status === 'new').length
    section.historyCount = section.entries.filter((e) => e.status === 'history').length
  }

  const nextInventory = {
    ...inventory,
    entries,
    groups: sections,
    extraGids,
    regroupedAt: new Date().toISOString(),
  }
  writeJson(paths.inventory, nextInventory)
  saveInventorySnapshots(context, nextInventory)

  const manifest = readJson(paths.manifest)
  if (manifest && Array.isArray(manifest.sources) && manifest.sources.length > 0) {
    const gidByKey = new Map()
    for (const entry of inventory.entries) {
      const gid = wanted.get(String(entry.id))
      if (!gid) continue
      const relPath = String(entry.relPath ?? entry.path ?? '').replace(/[\\/]+/g, '/')
      const url = String(entry.url ?? '').trim()
      if (entry.kind === 'url' && url) gidByKey.set(`url:${url}`, gid)
      else if (relPath) gidByKey.set(`file:${relPath}`, gid)
    }
    const nextSources = manifest.sources.map((source) => {
      const gid =
        gidByKey.get(`file:${String(source.path ?? '').replace(/[\\/]+/g, '/')}`) ??
        gidByKey.get(`url:${String(source.url ?? '').trim()}`)
      return gid ? { ...source, group: gid } : source
    })
    writeJson(paths.manifest, { ...manifest, sources: nextSources })

    const groupMap = loadGroupMap(paths.groupMap)
    const nextGroups = {}
    for (const source of nextSources) {
      const gid = source.group ?? context.groupId
      if (source.kind !== 'file' && source.kind !== 'url') continue
      nextGroups[gid] = nextGroups[gid] ?? { name: groupNameOf(groups, gid), files: [], urls: [] }
      if (source.kind === 'file') nextGroups[gid].files.push(source.path)
      else {
        nextGroups[gid].urls = nextGroups[gid].urls ?? []
        const url = String(source.url ?? source.path ?? '').trim()
        if (url) nextGroups[gid].urls.push(url)
      }
    }
    saveGroupMap(paths.groupMap, { ...groupMap, groups: nextGroups })
  }

  return {
    ok: true,
    created,
    moved,
    groups: groups.map((g) => ({ gid: g.gid, name: g.name, dir: g.dir })),
    inventory: nextInventory,
    inventoryPath: relativeToWorkspace(context.paths, paths.inventory),
    next: created.length
      ? `已建组 ${created.map((c) => `${c.gid} · ${c.name}`).join('、')}；把条目拖到这个组上，或勾选后点组头的「全选」。`
      : moved
        ? '已按拖拽结果重新分组；确认无误就点「提交确认」。'
        : '没有变化。',
  }
}

function renderChecklist(manifest, context, { coercedKeys = new Set() } = {}) {
  const lines = [
    '# 来源核对表',
    '',
    `生成时间：${manifest.generatedAt}`,
    `共确认 ${manifest.sources.length} 项来源。**role 决定「用户原文」能不能用它**：`,
    '`user-material` / `conversation` 属用户侧，`assistant-output` / `assistant-restate` / `assistant-reasoning` 属 AI 侧，`exclude` 直接排除。',
    '',
    '| # | 来源 | 组 | role | 指纹 |',
    '|---|---|---|---|---|',
  ]
  manifest.sources.forEach((source, i) => {

    const mark = coercedKeys.has(sourceKeyOf(context.cwd, source, context.ports.fs)) ? ' ⚠' : ''
    lines.push(`| ${i + 1} | ${escapeCell(source.path)} | ${source.group ?? context.groupId} | ${source.role}${mark} | ${source.fingerprint ? '有' : '—'} |`)
  })
  if (coercedKeys.size > 0) {
    lines.push(
      '',
      `> ⚠ ${coercedKeys.size} 项来源的 role 不是人定的（原值 unknown / share / web-page），已按 \`user-material\` 记账。`,
      '> 这意味着它们的引用会被判成「用户原文」层 —— 若其中有 AI 转述，请手动把 role 改成 `assistant-restate` / `assistant-output`。',
    )
  }
  lines.push('', '> 想改角色就直接改这张表的 `role` 列，然后让 agent 按它写条目；', '> 面板下次「提交确认」会以勾选时选的角色为准覆盖本表。', '')
  return lines.join('\n')
}

const MODE_LABEL = Object.freeze({
  light: '轻量运行',
  full: '全量运行',
  incremental: '增量运行',
})

function applySettingsOverride(base, override) {
  if (!override || typeof override !== 'object') return base
  const out = { ...base }
  for (const [key, value] of Object.entries(override)) {
    if (typeof value === 'boolean' || typeof value === 'string' || Array.isArray(value)) out[key] = value
  }
  return out
}

/**
 * 单次运行的有效面板口径：专家任务锁定两段式/严格校验/引用，旧全局开关不能关闭。
 * 普通任务继续使用面板默认值。
 */
export function effectiveRunSettings(settings = {}, runPlan = {}) {
  const locked = Boolean(runPlan?.experts?.curator || runPlan?.experts?.optimizer)
  return locked
    ? { ...settings, twoPhase: true, strictValidate: true, citeEnabled: true }
    : { ...settings }
}

export function buildTask(context, { mode = 'full', group = null, settingsOverride = null, experts = null, manual = false } = {}) {  const normalized = String(mode ?? 'full')
  if (!RUN_MODES.includes(normalized)) {
    throw wbError(CODES.INVALID_CONTENT, `mode 只能是 light / full / incremental，收到：${normalized}`, {
      hint: '轻量=light，全量=full，增量=incremental。',
    })
  }
  const paths = pipelinePaths(context.paths)
  const runPlan = resolveRunTier({ mode: normalized, experts })
  const manualRunId = manual ? `manual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` : null
  const panelSettings = applySettingsOverride(loadPanelSettings(context.paths).settings, settingsOverride)
  // 2.2 专家契约是硬规则，不允许被旧全局开关关闭：专家任务固定两段式/严格校验/引用；
  // 旧 twoPhase/strictValidate/citeEnabled 只对非专家模板继续作为默认值。
  const effectiveSettings = effectiveRunSettings(panelSettings, runPlan)
  const manifest = readJson(paths.manifest)
  if (!manifest || !Array.isArray(manifest.sources) || manifest.sources.length === 0) {
    throw wbError(CODES.INVALID_CONTENT, '还没有确认过的来源清单，先点「生成清单 → 提交确认」。', {
      hint: '任务书要按「已确认来源」写；没有来源清单时生成等于让 agent 凭空发挥。',
    })
  }

  const groupIds = [...new Set((manifest.sources ?? []).map((s) => s.group).filter(Boolean))]
  const requested = typeof group === 'string' && group ? group : null
  let temporaryGroup = null
  let targetGid = requested ?? (groupIds.length === 1 ? groupIds[0] : context.groupId)
  if (!requested && groupIds.length > 1) {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '').replace(/^(\d{8})(\d{6})$/, '$1-$2')
    let name = `跨组产物-${stamp}`
    let created = null
    for (let i = 0; i < 5 && !created; i += 1) {
      try {
        created = createGroupV2(context, { name: i ? `${name}-${i}` : name, temporary: true })
      } catch {
        created = null
      }
    }
    if (!created) throw wbError(CODES.INTERNAL_ERROR, '无法为跨组来源创建临时组。')
    temporaryGroup = created
    targetGid = created.gid
  }
  if (requested && groupIds.length > 0 && !groupIds.includes(requested)) {
    throw wbError(CODES.INVALID_CONTENT, `组 ${requested} 里没有已确认的来源，没法出任务书。`, {
      hint: `已确认的来源属于：${groupIds.join('、')}。先在 ① 里切到那个组，或重新勾选。`,
    })
  }
  const targetGroup = temporaryGroup
    ? (listGroupRowsV2(context, { includeArchived: false }).find((g) => g.gid === targetGid) ?? { ...temporaryGroup, temporary: true })
    : (listGroupRowsV2(context, { includeArchived: false }).find((g) => g.gid === targetGid) ?? context.group)
  const targetDirs = groupDirsOf(context.paths, targetGroup)

  if (context.sessionId && context.sessionId !== null && targetGid !== context.groupId) {
    bindSession(context.config.dataDir, context.sessionId, targetGid)
  }
  const entries = temporaryGroup ? 0 : countEntries(context.db, targetGid)
  const hasProducts = temporaryGroup ? false : fsPort.existsSync(fsPort.join(targetDirs.results, '世界书.html'))
  const degraded = normalized === 'incremental' && (entries === 0 || !hasProducts)
  const effectiveMode = degraded ? 'full' : normalized
  const groupMap = loadGroupMap(paths.groupMap)

  const groupSources = temporaryGroup ? (manifest.sources ?? []) : (manifest.sources ?? []).filter((s) => !s.group || s.group === targetGid)
  const scopedManifest = { ...manifest, sources: groupSources }
  const fileSources = groupSources.filter((s) => s?.path)
  const sourceEstimate = estimateSources({ extractor: { extractSourceText, fileSizeOf }, files: fileSources.map((s) => fsPort.resolve(context.cwd, s.path)) })
  const tokenByAbs = new Map((sourceEstimate.items ?? []).map((item) => [fsPort.resolve(item.file), Number(item.tokens) || 0]))
  const sourceBudget = planSourceBudget({
    contextWindow: Number(context.config?.contextWindow) || undefined,
    sources: fileSources.map((s) => {
      const abs = fsPort.resolve(context.cwd, s.path)
      let lines = 0
      try {
        lines = extractSourceText(abs).split(/\r?\n/).length
      } catch {
        lines = 0
      }
      return { path: s.path, tokens: tokenByAbs.get(abs) ?? 0, lines }
    }),
  })
  /**
   * 任务书文件名带组前缀（2026-12-05 用户裁决）：不同组各写各的，谁也不覆盖谁。
   * 例：任务书-02-第三组.md
   */
  const taskFile = targetDirs.task
  const quickBase = targetDirs.work ?? targetDirs.logs ?? paths.logs ?? null
  const quickDir = quickBase ? fsPort.join(quickBase, QUICK_DIR_NAME) : null
  const manifestDigest = hashPort.sha256(JSON.stringify(groupSources.map((s) => s.path ?? s.url ?? ''))).slice(0, 8)

  const instruction = renderInstruction({
    context,
    mode: effectiveMode,
    manifest: scopedManifest,
    groupMap,
    inventory: readInventoryForContext(context, paths),
    entries,
    hasProducts,
    degraded,
    group: targetGroup,
    dirs: targetDirs,
    settings: effectiveSettings,
    features: readFeatures(context.paths.features).features,
    manifestDigest,
    taskFile,
    sourceBudget,
    quickDir,
  })

  const drafts = scanDrafts(context)
  const draftLine = draftAdviceLine(drafts)
  let taskBook = draftLine ? `${instruction}\n\n## 草稿与分批\n${draftLine}\n` : instruction
  if (runPlan.expertsLabel) {
    taskBook +=
      `\n\n## 专家与档位\n` +
      `- 档位：${runPlan.tierLabel}\n` +
      `- 专家：${runPlan.expertsLabel}\n` +
      (runPlan.experts.curator
        ? '- 设定整理专家从原始语料开始清洗、整理；清洗完成后再由设定优化专家基于已产出的设定文档工作。\n'
        : '- 本任务为独立优化任务：设定优化专家读取已有设定文档，不重新清洗原始语料。\n')
  }
  if (manual) {
    taskBook +=
      `\n\n## 手动轨道说明\n` +
      `- 本任务书由「生成并复制指令」生成，是 Host 委托失败时的兜底路径。\n` +
      `- 手动轨道不会自动启动 Host 专家子代理；请由当前会话按任务书直接执行。\n` +
      (runPlan.expertsLabel
        ? `- 本次面板勾选的专家（${runPlan.expertsLabel}）在手动轨道只会记录为意图，不会自动获得独立 preset；若当前会话本身已经是专家 preset，可按自身权限工作。\n`
        : '') +
      `- 来源清单、覆盖账本、引用与写入步骤仍按本任务书执行；处理不了的内容要申报，不要伪造来源。\n` +
      (manualRunId ? `- 轨道标记：${manualRunId}（Host 监控据此识别本次手动粘贴；请使用面板给出的执行指令，不要删掉这一行标记）。\n` : '')
  }
  if (temporaryGroup) {
    taskBook +=
      `\n\n## 临时组\n` +
      `- 已确认来源跨多个组；Host 已创建临时组 ${temporaryGroup.gid} · ${temporaryGroup.name}（标 temp），产物独立存放在临时组，不写入任何来源组。\n` +
      `- 任务完成后请询问用户是否将这个临时组转正（wb_groups{action:"promote",gid:"${temporaryGroup.gid}"}）；未转正则保留 temp 标记。\n`
  }
  atomicWriteFile(taskFile, taskBook)
  const taskRel = relativeToWorkspace(context.paths, taskFile)
  const taskSha256 = hashPort.sha256(taskBook)
  saveSessionTaskbookToDb(context, { taskbookPath: taskRel, taskbookSha256: taskSha256, groupId: targetGid })
  const manifestRel = relativeToWorkspace(context.paths, paths.manifest)
  const draftDirRel = relativeToWorkspace(context.paths, fsPort.join(targetDirs.tempDocs, '拆解'))

  return {
    ok: true,
    mode: normalized,
    effectiveMode,
    tier: runPlan.tier,
    tierLabel: runPlan.tierLabel,
    experts: runPlan.experts,
    expertsLabel: runPlan.expertsLabel,
    degraded,
    group: { gid: targetGid, name: targetGroup?.name ?? '' },
    temporaryGroup,
    dirs: {
      docs: relativeToWorkspace(context.paths, targetDirs.docs),
      results: relativeToWorkspace(context.paths, targetDirs.results),
    },
    modeLabel: MODE_LABEL[normalized],
    effectiveLabel: MODE_LABEL[effectiveMode],
    taskPath: taskRel,
    taskbookSha256: taskSha256,

    instruction: manualRunId
      ? `${clipboardInstruction({ taskRel, label: MODE_LABEL[effectiveMode] })}\n（世界全书助手手动轨道标记：${manualRunId}）`
      : clipboardInstruction({ taskRel, label: MODE_LABEL[effectiveMode] }),
    manualRunId,
    taskChars: taskBook.length,
    manifestPath: manifestRel,
    quickDir: quickDir ? relativeToWorkspace(context.paths, quickDir) : null,
    quickDirAbs: quickDir,
    quickMarker: runPlan.tier === 'quick' ? QUICK_MARKER : null,
    draftDir: draftDirRel,
    contract: {
      twoPhase: effectiveSettings.twoPhase !== false,
      strictValidate: effectiveSettings.strictValidate === true,
      citeEnabled: effectiveSettings.citeEnabled !== false,
    },
    sourceBudget,
    drafts: {
      total: drafts.total,
      totalTokens: drafts.totalTokens,
      advice: drafts.advice,
      adviceLabel: drafts.adviceLabel,
      oversized: drafts.oversized,
      entities: drafts.entities,
    },
    counts: { sources: groupSources.length, entries, hasProducts },
    taskGroups: Object.entries(groupMap.groups ?? {}).map(([gid, g]) => ({ gid, name: g.name ?? '', files: g.files?.length ?? 0 })),
  }
}

export function clipboardInstruction({ taskRel = '', label = '' } = {}) {
  const path = String(taskRel || '').trim()
  const mode = String(label || '').trim()
  const head = path ? `按 \`${path}\` 执行${mode ? `（${mode}）` : ''}。` : '按工作区里的任务书执行。'
  return [head, '先读任务书：来源清单、本次口径、诚实纪律都在里面。处理不了就停下说明原因，不要改写用户原文。'].join('\n')
}

function countEntries(db, gid) {
  if (!db) return 0
  try {
    return dao.countTopEntries(db, { groupId: gid })
  } catch {
    return 0
  }
}

function renderInstruction({ context, mode, manifest, groupMap, inventory = null, entries, hasProducts, degraded, group = null, dirs = null, settings = {}, features = null, manifestDigest = '', taskFile = null, sourceBudget = null, quickDir = null }) {
  const groupLines = Object.entries(groupMap.groups ?? {})
    .filter(([gid, groupEntry]) => String(gid) === String(group?.gid ?? '') || (groupEntry.files ?? []).length > 0)
    .map(([gid, groupEntry]) => `- 组 ${gid}（${groupEntry.name ?? ''}）：${(groupEntry.files ?? []).length} 份来源`)

  /**
   * 来源在最近一次「生成清单」里的状态（新增 / 历史）。
   *
   * 增量任务书原来让 agent "把标「新增」的来源找出来"，但清单里**从来没印过这个标**——
   * 它只存在 `工作日志/清单.json` 里，agent 得自己去翻另一份文件才对得上。
   * 现在直接印在来源清单行尾，口径与 `wb_status.pipeline.fresh/historical` 同源。
   */
  const statusByPath = new Map()
  for (const item of Array.isArray(inventory?.entries) ? inventory.entries : []) {
    const key = item?.relPath ?? item?.path ?? item?.url
    if (key) statusByPath.set(String(key), item?.status ?? null)
  }
  const markOf = (sourcePath) => {
    const status = statusByPath.get(String(sourcePath ?? ''))
    if (status === 'new') return '**【新增】**'
    if (status === 'history') return '历史'
    return '未入库'
  }
  const freshCount = (manifest.sources ?? []).filter((s) => statusByPath.get(String(s.path ?? '')) === 'new').length

  const advancedSteps = []
  const featureEnabled = (key) => !features || features[key] === true
  if (settings.graph === true && featureEnabled('graph')) advancedSteps.push('建关系并出图谱（`wb_graph_link{action:"link"}` → `wb_export_graph{action:"export"}`）')
  if (settings.evolution === true && featureEnabled('evolution')) advancedSteps.push('出演变时间线（`wb_lineage{sid}`）')
  if (settings.strictValidate === true && featureEnabled('validate')) advancedSteps.push('严格校验并按工单修到 0 错（`wb_validate{scope:"chapter"}`）')
  const doneLine = advancedSteps.length
    ? `5. 本次开启的高级能力：${advancedSteps.join('；')}。`
    : '5. 本次未启用高级步骤（图谱 / 演变史 / 严格校验）；按上面的「本次口径」执行，做完第 4 步就结束。'
  // 面板口径 vs 生效能力：两者不一致时必须在任务书里喊出来（2026-12-05 的误解就出在这）
  const capGap = ['mindmap', 'graph', 'evolution']
    .filter((key) => settings?.[key] === true && features?.[key] !== true)
    .concat(settings?.strictValidate === true && features?.validate !== true ? ['strictValidate'] : [])
  const capWarn = capGap.length
    ? `⚠ 面板口径里 ${capGap.join(' / ')} 是开的，但**生效能力是关的**（features.json 没同步）——先在面板设置里保存一次，再重新生成任务书。`
    : ''

  const head = [
    `# 世界书任务书 · ${MODE_LABEL[mode]}`,
    '',
    `生成时间：${new Date().toISOString()}`,
    `工作区：${context.cwd}`,
    `已确认来源：${manifest.sources.length} 项（清单：<组>/工作区/来源清单.json）`,
    `来源状态：新增 ${freshCount} 项 / 历史 ${manifest.sources.length - freshCount} 项（来自最近一次「生成清单」，增量只处理【新增】那几条）`,
    `现有条目：${entries} 篇`,
    group ? `目标组：${group.gid} · ${group.name ?? ''}` : '',
    dirs ? `条目写入：${relativeToWorkspace(context.paths, dirs.docs)}/` : '',
    dirs ? `成品输出：${relativeToWorkspace(context.paths, dirs.results)}/` : '',
    /**
     * 2026-12-05：把**生效能力**和**清单指纹**印进任务书。
     * 起因：agent 读数据目录里陈旧的 panel-settings.json，认定"功能全关"，
     * 于是把该做的导图/图谱/校验都跳过了；而面板其实是开的。
     * 现在任务书自己说清"这一轮到底能调什么"，以及"按哪一版清单生成"。
     */
    features ? `生效能力：${FEATURE_ORDER.map((key) => `${key}=${features[key] === true ? '开' : '关'}`).join(' · ')}` : '',
    manifestDigest ? `清单指纹：${manifestDigest}（本任务书按这一版清单生成；清单被别人重写后，指纹对不上就以任务书里的来源为准）` : '',
    taskFile ? `任务书：${relativeToWorkspace(context.paths, taskFile)}` : '',
    capWarn,
    degraded ? '⚠ 本地没有可增量的产物（条目为 0 或成品不存在）→ **本次按全量执行**。' : '',
    '',
    '## 分组',
    ...(groupLines.length ? groupLines : ['- （无）']),
    '',
    '## 来源清单',
    ...manifest.sources.map((s) => `- [${s.role}] ${markOf(s.path)} ${s.path}${s.group ? `（组 ${s.group}）` : ''}`),
    ...(sourceBudget?.large?.length
      ? [
          '',
          '## 大来源拆块（source-reader）',
          `上下文窗口约 ${sourceBudget.contextWindow}；单来源超过 ${Math.round(sourceBudget.ratios.split * 100)}% 即需拆块（${sourceBudget.thresholds.splitAboveTokens} tokens）。`,
          ...sourceBudget.large.map((item) => {
            const ranges = (item.chunks ?? []).map((c) => `${c.from}-${c.to}`).join('、') || '按 wb_sources 行区间自行分块'
            return `- ${item.path}（约 ${item.tokens} tokens${item.hardOver ? '，硬超限' : ''}）：先用 wb_expert_start({role:"source-reader", source:"${item.path}", from:<起>, to:<止>}) 拆块；建议范围 ${ranges}。reader 只写草稿，之后整理专家消费草稿并做覆盖校验。`
          }),
        ]
      : []),
    '',
    '## 本次口径（用户在面板设置里选的）',
    ...settingsContract(settings).map((line) => `- ${line}`),
    '',
    '## 诚实与工具纪律（插件侧的硬约束，不需要用户记住）',
    ...honestyContract().map((line) => `- ${line}`),
    '',
    ...(mode === 'light' ? [] : [
      '## 工作票（先领票再写；默认 strictTickets=true）',
      '- 写任何条目/草稿之前，先 `wb_ticket{action:"claim", targets:[{sid 或 name+category 或 kind:"draft"+name, op, fields, baseRev, summary}]}`；claim **只能带意图**（summary），不能带 markdown/text 正文。',
      '- 被占（queued / ticketId=null）的目标先停：不要为它生成正文，也不要重试写工具；只处理 granted 的目标，或等 Host 通知后重新读取最新内容。',
      '- 拿到 ticketId 后，写工具必须带 `ticketId`：wb_write（create/update/section/write-set/append/variant）、wb_move（move/alias/merge）、wb_delete、wb_restore、wb_draft_write' + (settings.graph === true && features?.graph === true ? '、wb_graph_link（link/unlink）' : '') + '。',
      '- 续票仅一次且必须带 progress（`wb_ticket{action:"renew", sid, progress:"已读最新 rev …"}`）；放弃用 `release`；意图变化用 `adjust`。',
      '- 领票会记录来源清单指纹；清单变化后再写会返回 `BASELINE_STALE`，必须重新读清单并重新 claim，不要沿用旧正文。',
      '',
    ]),
    '## 用户对这本书的要求（提示词）',
    composePrompt({ prompt: settings.prompt, promptTags: settings.promptTags }).text
      .split('\n')
      .filter(Boolean)
      .map((line) => `- ${line}`)
      .join('\n'),
    '',
    '## 怎么做',
  ].filter(Boolean)

  if (mode === 'light') {
    const quickRel = quickDir ? relativeToWorkspace(context.paths, quickDir) : '<组>/工作区/快速产物'
    head.push(
      `1. 只读上面这份清单里的来源；本档只允许宿主原生 write/edit/apply_patch 把**未校验的快速预览**写到 \`${quickRel}/\`，**不改设定库**。`,
      `2. 每个 .md 快速产物第一行必须是标记 \`${QUICK_MARKER}\`，紧接着写 Markdown 正文（至少一个 \`# 标题\`）。可按来源分文件。`,
      '3. 快速模式禁用 `wb_write` / `wb_move` / `wb_delete` / `wb_export_*` 等写库、导出工具；不要写 `设定/`、`成品/` 或 `设定.db`。',
      '4. 本轮结束（Host turn/end）会做一次轻量收尾检查：缺标记、空文件、缺标题或没有任何产物 → 自动在快速目录生成《警告书》并要求回退到全量运行。',
      '5. 目标是"先有东西可看"。**这一档不提供可靠性保证**；想要正式设定/导出成品，改用「全量运行」（或「增量运行」）并走 `wb_write` 正式流程。',
    )
  } else if (mode === 'full') {
    head.push(
      '1. 先看全景：`wb_search{mode:"index"}`；已有条目用 `wb_read{detail:"full", sid}` 拿 `rev`。',
      '2. 逐条写：新条目 `wb_write{action:"create"}`；改既有条目必须带 `baseRev`；每条都要写人话 `reason`。',
      '3. 写到 0 错：`wb_validate{scope:"chapter", strictness:"strict"}`，按 `workOrder` 逐条修。',
      `4. 出成品：\`wb_export_book{format:"html", outDir:"${dirs ? relativeToWorkspace(context.paths, dirs.results) : '大肥鱼工作室/成品'}"}\`（导图 / 图谱 / 时间线要不要出，看上面「本次口径」）。`,
      doneLine,
    )
  } else {
    head.push(
      '1. 先比对：只看上面来源清单里标 **【新增】** 的那几条，与现有条目一一对照，找出**没被任何条目覆盖**的部分。',
      '2. 只改受影响的条目：`wb_write{action:"update", baseRev, markdown, reason:"增量：<哪个来源的哪一段>"}`；',
      '3. 不要重写已经写好的条目正文，除非来源变了（标「历史」且内容没变就跳过）。',
      '4. 收尾同全量：`wb_validate` → `wb_export_book`（导图 / 图谱要不要出，看「本次口径」）。',
      '5. **导图 / 图谱必须跟着重生**：成品目录里已经有 `世界书思维导图.html` 或 `知识图谱.html` 的，',
      '   增量结束前各跑一次 `wb_export_mindmap{format:"html"}` / `wb_export_graph{action:"export"}`；',
      '   不重生就会留下"世界书是新的、导图是旧的"这种不一致（面板不会再替你重建）。',
      '',
      '> 增量只改**当前组**的世界书与设定文件；不要动别的组。',
    )
  }

  head.push(
    '',
    '## 边界',
    '- 不要用写文件的方式绕过工具改 `设定/`（会缺台账）。',
    '- 不要读成品 HTML/JSON（十万级 token，读了等于抄自己）。',

    '- 改名/换分类用 `wb_move{action:"move"}`，不要 create 重写一遍。',
    '',
  )
  return head.join('\n')
}

/** 当前组的任务书相对路径 + 固定名优化台账（native status 与 pipeline status 共用）。 */
export function statusPathsForContext(context) {
  const paths = pipelinePaths(context.paths)
  const statusGroup = listGroupRowsV2(context, { includeArchived: false }).find((g) => g.gid === context.groupId) ?? context.group
  const statusTaskFile = groupDirsOf(context.paths, statusGroup).task
  const taskRel = relativeToWorkspace(context.paths, statusTaskFile)
  const ledgerRel = optimizerLedgerRelPath(taskRel)
  let optimizerLedger = null
  try {
    const ledger = readOptimizerLedger(context.cwd ?? context.paths?.cwd, ledgerRel)
    if (ledger) {
      optimizerLedger = {
        path: ledgerRel,
        status: ledgerStatus(ledger),
        meta: ledger.meta ?? {},
        items: Array.isArray(ledger.items) ? ledger.items : [],
        updatedAt: ledger.updatedAt ?? null,
      }
    }
  } catch {
    optimizerLedger = null
  }
  return {
    taskRel,
    optimizerLedger: optimizerLedger ?? {
      path: ledgerRel,
      status: ledgerStatus(null),
      meta: {},
      items: [],
      updatedAt: null,
    },
  }
}

export function pipelineStatus(context) {
  const paths = pipelinePaths(context.paths)
  const manifest = readJson(paths.manifest)
  const inventory = readInventoryForContext(context, paths)
  const history = loadHistory(paths.history)
  const entries = countEntries(context.db, context.groupId)
  const hasProducts = fsPort.existsSync(fsPort.join(context.dirs.results, '世界书.html'))
  const confirmed = Array.isArray(manifest?.sources) ? manifest.sources.length : 0
  const ownEntries = Array.isArray(inventory?.entries)
    ? inventory.entries.filter((e) => e.gid === context.groupId || (Array.isArray(e.gids) && e.gids.includes(context.groupId)))
    : []
  const fresh = ownEntries.filter((e) => e.kind !== 'invalid' && e.status === 'new').length
  const historical = ownEntries.filter((e) => e.kind !== 'invalid' && e.status === 'history').length
  const settings = loadPanelSettings(context.paths).settings
  const windows = effectiveWindows(settings)
  const statusExtras = statusPathsForContext(context)
  return {
    ok: true,
    group: { gid: context.groupId, name: context.group?.name ?? '' },
    offpeak: statusForPanel({ peakWindows: windows.peakWindows, holidays: windows.holidays }),
    settings,
    promptLibrary: promptLibrary(),
    entries,
    hasProducts,
    confirmed,
    fresh,
    historical,
    ledger: (history.entries ?? []).length,
    hasInventory: Boolean(inventory) && !inventory?.confirmedAt,

    onboarding: { seen: Boolean(readOnboarding(context).seen) },
    inventory: inventory ?? null,
    hasManifest: confirmed > 0,
    inventoryAt: inventory?.generatedAt ?? null,
    manifestAt: manifest?.generatedAt ?? null,
    mapGroups: Object.entries(loadGroupMap(paths.groupMap).groups ?? {}).map(([gid, g]) => ({
      gid,
      name: g.name ?? '',
      files: g.files?.length ?? 0,
    })),
      paths: {
        inventory: relativeToWorkspace(context.paths, paths.inventory),
        manifest: relativeToWorkspace(context.paths, paths.manifest),
        history: relativeToWorkspace(context.paths, paths.history),
        task: statusExtras.taskRel,
      },
      optimizerLedger: statusExtras.optimizerLedger,
      experts: expertPanelList(),
      releasedGroups: listReleasedGroups(context),
    }
  }

export { normKey, relOf }

const MAX_IMPORT_BYTES = 12 * 1024 * 1024

function safeImportName(raw, fallback = '语料.txt') {
  const base = String(raw ?? '').split(/[\\/]/).pop() ?? ''
  const cleaned = base
    .replace(/[\u0000-\u001f:<>"|?*]/g, '')
    .replace(/\uFF5C/g, '')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
    .trim()
  const name = cleaned || fallback
  if (name.length <= 120) return name
  const ext = fsPort.extname(name).slice(0, 16)
  return name.slice(0, Math.max(1, 120 - ext.length)) + ext
}

function uniqueName(dir, name) {
  const ext = fsPort.extname(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  let candidate = name
  let n = 2
  while (fsPort.existsSync(fsPort.join(dir, candidate))) {
    candidate = `${stem}-${n}${ext}`
    n += 1
    if (n > 999) throw wbError(CODES.INVALID_NAME, `同名文件太多：${name}`)
  }
  return candidate
}

export async function importSources(context, input = {}) {
  const paths = pipelinePaths(context.paths)
  const inbox = context.paths.repoInbox
  fsPort.mkdirSync(inbox, { recursive: true })

  const imported = []
  const skipped = []
  const fileDuplicates = []
  const importedLinks = []
  const createdGroups = []
  const groupMap = loadGroupMap(paths.groupMap)

  /**
   * 内容指纹索引（2026-12-04，v2：**按组**去重）。
   *
   * v1 曾经在整个投递区建一张全局 hash 表 —— 结果"同一份语料导入第二组"被当成重复挡掉，
   * 用户看到的现象是"第二组/第三组只有链接进得去，文件全归了默认组"。
   *
   * 正确的边界是：**同一组里不许有内容重复的副本**（那是误操作），
   * 但同一份语料放进另一个组是合法用法（两批任务用同一份底稿）。
   * 所以索引键是 `gid|hash`，只在目标组自己的目录里查重。
   */
  const sha256 = (buf) => hashPort.sha256(buf)
  const groupsNow = groupRowsV2(context)
  const dirToGid = new Map()
  for (const g of groupsNow) {
    const dir = String(g.dir ?? '').trim().toLowerCase()
    if (dir) dirToGid.set(dir, g.gid)
    else dirToGid.set('(root)', g.gid)
  }
  const hashKey = (gid, hash) => `${gid}|${hash}`
  const inboxHashes = new Map()
  const indexInbox = (dir, gid) => {
    let list = []
    try {
      list = fsPort.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of list) {
      const abs = fsPort.join(dir, entry.name)
      if (entry.isDirectory()) {
        indexInbox(abs, gid)
        continue
      }
      try {
        const stat = fsPort.statSync(abs)
        if (!stat.isFile() || stat.size === 0 || stat.size > MAX_IMPORT_BYTES) continue
        inboxHashes.set(hashKey(gid, sha256(fsPort.readFileSync(abs))), relOf(context.cwd, abs))
      } catch {
        /* 读不了就不进索引 */
      }
    }
  }
  for (const g of groupsNow) indexInbox(groupDirsOf(context.paths, g).inbox, g.gid)

  const gidForGroup = (name) => {
    const clean = String(name ?? '').trim()
    if (!clean) return context.groupId
    const options = groupRowsV2(context)

    const byGid = options.find((g) => g.gid === clean)
    if (byGid) return byGid.gid
    const existing = options.find((g) => g.name === clean)
    if (existing) return existing.gid
    const created = createGroupV2(context, { name: clean })
    createdGroups.push(created)
    return created.gid
  }

  const writeOne = (file, gid) => {
    const rawData = String(file?.data ?? '')
    if (!rawData) {
      skipped.push({ name: file?.name ?? '（未命名）', reason: '没有内容' })
      return
    }
    const bytes = Buffer.from(rawData, 'base64')
    if (bytes.length === 0) {
      skipped.push({ name: file?.name ?? '（未命名）', reason: '内容为空' })
      return
    }
    if (bytes.length > MAX_IMPORT_BYTES) {
      skipped.push({ name: file?.name ?? '（未命名）', reason: `超过 ${Math.round(MAX_IMPORT_BYTES / 1024 / 1024)}MB 上限` })
      return
    }
    // 同一个组里内容重复就跳过（跨组允许：那是另一批任务用同一份底稿）
    const hash = sha256(bytes)
    const existing = inboxHashes.get(hashKey(gid, hash))
    if (existing) {
      fileDuplicates.push({ name: file?.name ?? '（未命名）', alreadyAt: existing, gid })
      skipped.push({ name: file?.name ?? '（未命名）', reason: `本组里已有内容完全相同的文件：${existing}` })
      return
    }
    const groupRow = groupRowsV2(context).find((g) => g.gid === gid) ?? null
    const targetDir = groupDirsOf(context.paths, groupRow ?? { gid, dir: '' }).inbox
    fsPort.mkdirSync(targetDir, { recursive: true })
    const name = uniqueName(targetDir, safeImportName(file?.name))
    const abs = fsPort.join(targetDir, name)
    fsPort.writeFileSync(abs, bytes)
    inboxHashes.set(hashKey(gid, hash), relOf(context.cwd, abs))
    imported.push({ name, relPath: relOf(context.cwd, abs), bytes: bytes.length, gid })
    const bucket = groupMap.groups[gid] ?? { name: groupNameOf(groupRowsV2(context), gid), files: [] }
    bucket.files = Array.isArray(bucket.files) ? bucket.files : []
    bucket.files.push(relOf(context.cwd, abs))
    groupMap.groups[gid] = bucket
  }

  const groups = Array.isArray(input.groups) ? input.groups : []
  for (const group of groups) {

    let gid
    try {
      gid = gidForGroup(group?.name)
    } catch (error) {
      skipped.push({ name: group?.name ?? '（未命名组）', reason: `建组失败：${error?.message ?? error}` })
      continue
    }
    for (const file of Array.isArray(group?.files) ? group.files : []) writeOne(file, gid)
  }

  const flatGid = typeof input.group === 'string' && input.group ? input.group : context.groupId
  for (const file of Array.isArray(input.files) ? input.files : []) writeOne(file, flatGid)

  const linksFile = context.paths.linksFile
  const existingText = fsPort.existsSync(linksFile) ? fsPort.readFileSync(linksFile, 'utf8') : ''
  const existingUrls = new Set(
    existingText
      .split(/\r?\n/)
      .map((line) => /https?:\/\/[^\s<>"'）)】]+/.exec(line)?.[0])
      .filter(Boolean),
  )
  const linkNames = readJson(paths.linkNames) ?? {}
  const appended = []
  const duplicateLinks = []
  for (const link of Array.isArray(input.links) ? input.links : []) {
    const url = String(link?.url ?? '').trim()
    if (!/^https?:\/\/[^\s<>"']+$/.test(url)) {
      skipped.push({ name: link?.name ?? url ?? '（未命名链接）', reason: '不是合法的 http(s) 链接' })
      continue
    }
    const display = String(link?.name ?? '').trim()

    if (display.includes('|') || display.includes('｜')) {
      skipped.push({ name: display, reason: '名称里不能有竖线 | / ｜（会和条目文件名的分隔符混在一起）' })
      continue
    }
    if (display) linkNames[url] = display

    let linkGid = flatGid
    if (link?.group) {
      try {
        linkGid = gidForGroup(link.group)
      } catch (error) {

        skipped.push({ name: display || url, reason: `归组失败（${link.group}）：${error?.message ?? error}` })
        continue
      }
    }

    const linkBucket = groupMap.groups[linkGid] ?? { name: groupNameOf(groupRowsV2(context), linkGid), files: [], urls: [] }
    linkBucket.urls = Array.isArray(linkBucket.urls) ? linkBucket.urls : []
    const inThisGroup = linkBucket.urls.includes(url)
    if (!inThisGroup) {
      linkBucket.urls.push(url)
      groupMap.groups[linkGid] = linkBucket
      /**
       * 同一个链接**只属于一个组**（2026-12-05）：导入到新组时，把它从别的组的 urls 里摘掉。
       * 否则一条链接在三份分组表里各出现一次，agent 会以为"这四条链接同时属于 00/01/02"。
       */
      for (const [otherGid, other] of Object.entries(groupMap.groups ?? {})) {
        if (otherGid === linkGid) continue
        if (Array.isArray(other?.urls) && other.urls.includes(url)) other.urls = other.urls.filter((item) => item !== url)
      }
      importedLinks.push({ url, name: display || url, gid: linkGid })
      if (!existingUrls.has(url)) {
        appended.push(url)
        existingUrls.add(url)
      }
    } else {
      duplicateLinks.push(url)
    }
  }
  if (appended.length > 0) {
    const nextText = `${existingText}${existingText && !existingText.endsWith('\n') ? '\n' : ''}${appended.join('\n')}\n`
    fsPort.writeFileSync(linksFile, nextText, 'utf8')
  }
  if (Object.keys(linkNames).length > 0) writeJson(paths.linkNames, linkNames)
  saveGroupMap(paths.groupMap, groupMap)

  const split = { created: [], existing: [], failed: [], skipped: false }
  const shareLinks = importedLinks.filter((link) => SHARE_URL_RE.test(link.url))
  if (shareLinks.length > 0) {

    const panelSettings = applySettingsOverride(loadPanelSettings(context.paths).settings, input?.settingsOverride)
    const splitLinks = panelSettings?.splitLinks
    if (splitLinks === false) {
      split.skipped = true
    } else {
      for (const link of shareLinks) {
        const url = link.url
        const targetGid = link.gid ?? flatGid
        try {

          const found = splitLinks === 'force' ? null : findSplitFiles({ outDir: inbox, url }, context.ports?.fs)
          const already = found ? Object.values(found).filter(Boolean) : []
          if (already.length > 0) {
            split.existing.push({ url, files: already.map((item) => relOf(context.cwd, item)) })
            continue
          }
          const session = await ingestShare(url)
          const written = writeShareSession({ session, outDir: inbox, sourceLabel: url }, context.ports?.fs)
          split.created.push({
            url,
            name: written.name,
            gid: targetGid,
            files: (written.written ?? []).map((item) => relOf(context.cwd, item.path)),
          })

          for (const item of written.written ?? []) {
            const bucket = groupMap.groups[targetGid] ?? { name: groupNameOf(groupRowsV2(context), targetGid), files: [] }
            bucket.files = Array.isArray(bucket.files) ? bucket.files : []
            const rel = relOf(context.cwd, item.path)
            if (!bucket.files.includes(rel)) bucket.files.push(rel)
            groupMap.groups[targetGid] = bucket
          }
        } catch (error) {
          split.failed.push({ url, reason: String(error?.message ?? error).slice(0, 200) })
        }
      }
      if (split.created.length > 0) saveGroupMap(paths.groupMap, groupMap)
    }
  }

  return {
    ok: true,
    imported,
    links: importedLinks,
    duplicates: duplicateLinks,
    duplicateFiles: fileDuplicates,
    split,
    skipped,
    createdGroups,
    counts: {
      files: imported.length,
      links: importedLinks.length,
      added: appended.length,
      duplicates: duplicateLinks.length,
      duplicateFiles: fileDuplicates.length,
      skipped: skipped.length,
      groups: createdGroups.length,
    },
    next:
      imported.length + importedLinks.length === 0
        ? '没有导入任何东西：把文件拖进虚线区，或在「填入链接」里粘贴链接。'
        : '导入完成。点「生成清单」把这些语料列成可勾选的清单。',
  }
}

function countRevisions(db, gid) {
  if (!db) return { total: 0, lastAt: null }
  try {
    const stats = dao.revisionStats(db, { groupId: gid })
    return { total: stats.count, lastAt: stats.latestAt }
  } catch {
    return { total: 0, lastAt: null }
  }
}

function mtimeOf(file) {
  try {
    return fsPort.statSync(file).mtimeMs
  } catch {
    return null
  }
}

export function progressOf(context) {
  const paths = pipelinePaths(context.paths)
  const inventory = readInventoryForContext(context, paths)
  const manifest = readJson(paths.manifest)
  const entries = countEntries(context.db, context.groupId)
  const revs = countRevisions(context.db, context.groupId)
  const now = Date.now()

  const productAt = Math.max(
    mtimeOf(fsPort.join(context.dirs.results, '世界书.html')) ?? 0,
    mtimeOf(fsPort.join(context.dirs.results, '世界书.json')) ?? 0,
    mtimeOf(fsPort.join(context.dirs.results, '世界书思维导图.html')) ?? 0,
  ) || null
  const lastWriteAt = revs.lastAt ? Date.parse(revs.lastAt) : null
  const FRESH_MS = 90_000
  const writing = Number.isFinite(lastWriteAt) && now - lastWriteAt < FRESH_MS

  const progressFile = readJson(paths.progress)
  const reported = Array.isArray(progressFile?.events) ? progressFile.events.slice(-8) : []
  const confirmed = Array.isArray(manifest?.sources) ? manifest.sources.length : 0
  const ownInventoryCount = Array.isArray(inventory?.entries)
    ? inventory.entries.filter((e) => e.gid === context.groupId || (Array.isArray(e.gids) && e.gids.includes(context.groupId))).length
    : 0

  const settings = loadPanelSettings(context.paths).settings
  const windows = effectiveWindows(settings)
  const offpeak = statusForPanel({ peakWindows: windows.peakWindows, holidays: windows.holidays })

  const milestones = []
  milestones.push({ key: 'workspace', label: '工作区就绪', state: 'done' })
  milestones.push({
    key: 'inventory',
    label: inventory ? `清单已生成（本组 ${ownInventoryCount} 项）` : '生成清单',
    state: inventory ? 'done' : 'pending',
  })
  milestones.push({
    key: 'confirm',
    label: confirmed > 0 ? `来源已确认（${confirmed} 项）` : '提交确认',
    state: confirmed > 0 ? 'done' : inventory ? 'pending' : 'pending',
  })
  milestones.push({
    key: 'write',
    label: entries > 0 ? `条目 ${entries} 篇` : 'agent 写条目',
    state: writing ? 'active' : entries > 0 ? 'done' : confirmed > 0 ? 'pending' : 'pending',
  })
  if (writing) {
    const seconds = Math.max(1, Math.round((now - lastWriteAt) / 1000))
    milestones.push({ key: 'write-now', label: `agent 正在写条目（${seconds} 秒前还在写）`, state: 'active' })
  }
  milestones.push({
    key: 'export',
    label: productAt ? `成品已导出` : '导出成品',
    state: productAt && (!lastWriteAt || productAt >= lastWriteAt) ? 'done' : 'pending',
  })

  let headline = '等待生成清单'
  if (writing) headline = 'agent 正在写条目'
  else if (entries > 0 && productAt && productAt >= (lastWriteAt ?? 0)) headline = '成品已导出，可继续增量或收工'
  else if (entries > 0) headline = '已有条目，等待继续'
  else if (confirmed > 0) headline = '来源已确认，等待 agent 开始写'
  else if (inventory) headline = '清单已生成，等待提交确认'
  else if (!inventory) headline = '等待生成清单'

  return {
    ok: true,
    headline,
    nowMs: now,
    offpeak,
    milestones,
    counts: { entries, revisions: revs.total },
    lastWriteAt: lastWriteAt ? new Date(lastWriteAt).toISOString() : null,
    productAt: productAt ? new Date(productAt).toISOString() : null,
    writing,
    confirmed,
    hasInventory: Boolean(inventory) && !inventory?.confirmedAt,

    onboarding: { seen: Boolean(readOnboarding(context).seen) },
    inventory: inventory ?? null,

    reported,
    progressPath: relativeToWorkspace(context.paths, paths.progress),
  }
}
