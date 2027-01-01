// 释放内容组（2026-12-22）：只释放大肥鱼仓库里的输入组；工作室产物保留原地并备份。
// - 仓库来源文件移到默认组（同哈希覆盖，不同哈希加“来源组”后缀并记录）；
// - 工作室组产物生成产物包.zip + 重建清单.json，原目录不删除；
// - 更新来源清单/来源分组.json；移除活跃注册表记录，写入已释放审计；
// - 默认组 00 不可释放；当前会话绑定到被释放组时回落到 00。
import { portOf } from '../../ports/index.mjs'
import { wbError, CODES } from '../../kernel/index.mjs'
import { bindSession } from './context.mjs'

const fsPort = portOf('fs')
const hashPort = portOf('hash')
const dbPort = portOf('db')
const workspacePort = portOf('workspace')
const extractionPort = portOf('extraction')
const { groupDirsV2, DEFAULT_GROUP_DIR, layoutBase } = fsPort
const { openStore, closeStore } = dbPort
const { readRegistry, writeRegistry, registryGet } = workspacePort
const { writeZip } = extractionPort
const dao = dbPort.dao

const RELEASED_FILE = 'released-groups.json'
const DEFAULT_GID = '00'

function sha256(file) {
  try {
    return hashPort.sha256(fsPort.readFileSync(file))
  } catch {
    return null
  }
}

function relOf(cwd, abs) {
  return fsPort.relative(cwd, abs).replace(/\\/g, '/')
}

function walkFiles(root) {
  const out = []
  const walk = (dir, prefix = '') => {
    if (!fsPort.existsSync(dir)) return
    for (const entry of fsPort.readdirSync(dir, { withFileTypes: true })) {
      const abs = fsPort.join(dir, entry.name)
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(abs, rel)
      else if (entry.isFile()) out.push({ abs, rel })
    }
  }
  walk(root)
  return out
}

function safeName(name) {
  return String(name ?? '组').replace(/[\\/:*?"<>|]+/g, '_').replace(/[. ]+$/g, '').slice(0, 60) || '组'
}

function timestamp(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

function mergeLinks(sourceFile, targetFile) {
  const read = (file) => (fsPort.existsSync(file) ? fsPort.readFileSync(file, 'utf8') : '')
  const sourceText = read(sourceFile)
  const targetText = read(targetFile)
  const lines = targetText ? targetText.split(/\r?\n/) : []
  const seen = new Set(lines.map((line) => line.trim()).filter((line) => line && !line.startsWith('#')))
  const additions = []
  for (const line of sourceText.split(/\r?\n/)) {
    const clean = line.trim()
    if (!clean || clean.startsWith('#')) continue
    if (seen.has(clean)) continue
    seen.add(clean)
    additions.push(clean)
  }
  if (targetText || additions.length) {
    const base = targetText || '# 世界全书助手 · 网页链接\n# 一行一个链接；以 # 开头的行会被忽略。\n'
    fsPort.mkdirSync(fsPort.dirname(targetFile), { recursive: true })
    fsPort.writeFileSync(targetFile, `${base.replace(/\s*$/, '')}${additions.length ? `\n${additions.join('\n')}` : ''}\n`, 'utf8')
  }
  if (fsPort.existsSync(sourceFile)) fsPort.unlinkSync(sourceFile)
  return { merged: additions.length }
}

function moveOne(sourceFile, targetFile, gid, transfer) {
  fsPort.mkdirSync(fsPort.dirname(targetFile), { recursive: true })
  let dest = targetFile
  let action = 'moved'
  if (fsPort.existsSync(targetFile)) {
    const same = sha256(sourceFile) && sha256(sourceFile) === sha256(targetFile)
    if (same) {
      action = 'overwritten-same-hash'
    } else {
      const parsed = fsPort.parse(targetFile)
      let n = 0
      do {
        dest = fsPort.join(parsed.dir, `${parsed.name} (来源组 ${gid})${n ? `-${n}` : ''}${parsed.ext}`)
        n += 1
      } while (fsPort.existsSync(dest))
      action = 'renamed-different-hash'
    }
  }
  fsPort.copyFileSync(sourceFile, dest)
  fsPort.unlinkSync(sourceFile)
  transfer.push({ from: sourceFile, to: dest, action })
  return dest
}

function updateManifestFiles(context, group, defaultGroup, dirs, defaultDirs, transfer) {
  const work = dirs.work
  const manifestFile = fsPort.join(work, '来源清单.json')
  const groupMapFile = fsPort.join(work, '来源分组.json')
  const oldManifest = fsPort.existsSync(manifestFile) ? JSON.parse(fsPort.readFileSync(manifestFile, 'utf8')) : null
  const oldGroupMap = fsPort.existsSync(groupMapFile) ? JSON.parse(fsPort.readFileSync(groupMapFile, 'utf8')) : null
  const moved = new Map(transfer.filter((item) => item.from !== item.to).map((item) => [relOf(context.cwd, item.from), relOf(context.cwd, item.to)]))
  if (oldManifest && Array.isArray(oldManifest.sources)) {
    for (const source of oldManifest.sources) {
      const sourcePath = String(source.path ?? '')
      if (sourcePath) {
        const rel = relOf(context.cwd, fsPort.isAbsolute(sourcePath) ? sourcePath : fsPort.resolve(context.cwd, sourcePath))
        if (moved.has(rel)) source.path = moved.get(rel)
      }
      if (source.group === group.gid || source.gid === group.gid) {
        source.group = DEFAULT_GID
        if ('gid' in source) source.gid = DEFAULT_GID
      }
    }
    oldManifest.updatedAt = new Date().toISOString()
    fsPort.writeFileSync(manifestFile, `${JSON.stringify(oldManifest, null, 2)}\n`, 'utf8')
  }
  if (oldGroupMap && oldGroupMap.groups) {
    const fromBucket = oldGroupMap.groups[group.gid] ?? null
    const toBucket = oldGroupMap.groups[DEFAULT_GID] ?? { name: '未分组', files: [], urls: [] }
    if (fromBucket) {
      const files = Array.isArray(fromBucket.files) ? fromBucket.files : []
      const nextFiles = files.map((file) => {
        const rel = relOf(context.cwd, fsPort.isAbsolute(file) ? file : fsPort.resolve(context.cwd, file))
        return moved.get(rel) ?? rel
      })
      toBucket.files = [...new Set([...(Array.isArray(toBucket.files) ? toBucket.files : []), ...nextFiles])]
      toBucket.urls = [...new Set([...(Array.isArray(toBucket.urls) ? toBucket.urls : []), ...(Array.isArray(fromBucket.urls) ? fromBucket.urls : [])])]
      oldGroupMap.groups[DEFAULT_GID] = toBucket
      delete oldGroupMap.groups[group.gid]
      fsPort.writeFileSync(groupMapFile, `${JSON.stringify(oldGroupMap, null, 2)}\n`, 'utf8')
    }
  }
  return { manifestFile, groupMapFile, oldManifest, oldGroupMap }
}

function readEntries(dbFile, gid) {
  try {
    if (!fsPort.existsSync(dbFile)) return { entries: [], error: null }
    const db = openStore({ file: dbFile, readOnly: true, create: false })
    try {
      const rows = dao.listEntries(db, { groupId: gid, includeDeleted: true }) ?? []
      return {
        entries: rows.map((row) => ({
          sid: row.sid ?? row.entryKey ?? null,
          name: row.name ?? null,
          file: row.file ?? row.path ?? null,
          category: row.category ?? row.categoryId ?? null,
          rev: row.rev ?? null,
        })),
        error: null,
      }
    } finally {
      closeStore(db)
    }
  } catch (error) {
    return { entries: [], error: String(error?.message ?? error) }
  }
}

/**
 * @param {{context: object, gid: string, now?: Date, reason?: string}} options
 */
export function releaseGroup({ context, gid, now = new Date(), reason = '' } = {}) {
  const cwd = context?.cwd ?? context?.paths?.cwd
  const paths = context?.paths
  if (!cwd || !paths) throw wbError(CODES.WORKSPACE_UNRESOLVED, '释放组需要工作区上下文。')
  const target = String(gid ?? '').trim()
  if (!target) throw wbError(CODES.INVALID_CONTENT, '缺少要释放的组 gid。')
  if (target === DEFAULT_GID) throw wbError(CODES.INVALID_CONTENT, '默认组 00 不能释放。')
  if (!paths.wb) {
    throw wbError(CODES.INVALID_CONTENT, '当前工作区缺少 V2 组注册表目录（.wb），无法释放组。')
  }
  const wsPort = context.ports.workspace
      const registry = wsPort.readRegistry(paths)
  const row = wsPort.registryGet(registry, target)
  if (!row) throw wbError(CODES.NOT_FOUND, `没有找到组 ${target}。`)
  if (row.archivedAt) throw wbError(CODES.INVALID_CONTENT, `组 ${target} 已释放/归档。`)
  const group = { gid: row.gid, name: row.name, dir: row.dir }
  const defaultRow = wsPort.registryGet(registry, DEFAULT_GID)
  const defaultGroup = { gid: DEFAULT_GID, name: defaultRow?.name ?? '未分组', dir: defaultRow?.dir ?? DEFAULT_GROUP_DIR }
  const base = { repo: paths.repo, studio: paths.studio }
  const dirs = groupDirsV2(base, group)
  const defaultDirs = groupDirsV2(base, defaultGroup)
  const transfers = []
  const movedSources = []

  // A02：先把可达恢复点落盘并校验，再开始任何搬移。备份含工作室产物 ZIP、
  // 释放前清单/分组映射与仓库输入文件副本；备份失败就中止，不改任何活跃文件。
  const archiveDir = fsPort.join(paths.studio, '回收站', `已释放组-${safeName(group.name)}-${timestamp(now)}`)
  fsPort.mkdirSync(archiveDir, { recursive: true })
  const manifestFile = fsPort.join(dirs.work, '来源清单.json')
  const groupMapFile = fsPort.join(dirs.work, '来源分组.json')
  const preManifest = fsPort.existsSync(manifestFile) ? JSON.parse(fsPort.readFileSync(manifestFile, 'utf8')) : null
  if (fsPort.existsSync(manifestFile)) fsPort.copyFileSync(manifestFile, fsPort.join(archiveDir, '来源清单-释放前.json'))
  if (fsPort.existsSync(groupMapFile)) fsPort.copyFileSync(groupMapFile, fsPort.join(archiveDir, '来源分组-释放前.json'))
  const repoBackupDir = fsPort.join(archiveDir, '来源备份')
  for (const file of walkFiles(dirs.repoRoot)) {
    const dst = fsPort.join(repoBackupDir, file.rel)
    fsPort.mkdirSync(fsPort.dirname(dst), { recursive: true })
    fsPort.copyFileSync(file.abs, dst)
    if (sha256(file.abs) !== sha256(dst)) throw wbError(CODES.INTERNAL_ERROR, `释放组前来源备份校验失败：${file.rel}`)
  }
  const studioFiles = walkFiles(dirs.studioRoot)
  const zipFile = fsPort.join(archiveDir, '产物包.zip')
  const zipFiles = studioFiles.map((file) => ({ name: file.rel, data: fsPort.readFileSync(file.abs) }))
  const zipResult = writeZip({ files: zipFiles, outFile: zipFile, now })
  if (!fsPort.existsSync(zipFile) || !fsPort.statSync(zipFile).isFile() || fsPort.statSync(zipFile).size === 0 || zipResult.files !== zipFiles.length) {
    throw wbError(CODES.INTERNAL_ERROR, '释放组前产物备份未完整落盘，中止释放且不移动任何文件。', {
      data: { backup: relOf(cwd, zipFile), expected: zipFiles.length, written: zipResult.files },
    })
  }
  const originalCorpus = (preManifest?.sources ?? []).map((source) => {
    const raw = String(source.path ?? '')
    const abs = raw ? (fsPort.isAbsolute(raw) ? raw : fsPort.resolve(cwd, raw)) : null
    return {
      path: raw,
      label: source.label ?? null,
      role: source.role ?? 'user-material',
      group: source.group ?? null,
      kind: source.kind ?? 'file',
      sha256: abs && fsPort.existsSync(abs) ? sha256(abs) : null,
    }
  })
  for (const file of walkFiles(dirs.repoRoot)) {
    const rel = fsPort.relative(dirs.repoRoot, file.abs).replace(/\\/g, '/')
    if (rel === '分享链接/链接清单.txt') {
      mergeLinks(file.abs, fsPort.join(defaultDirs.repoRoot, rel))
      movedSources.push({ from: relOf(cwd, file.abs), to: relOf(cwd, fsPort.join(defaultDirs.repoRoot, rel)), action: 'merged-links' })
      continue
    }
    const dest = fsPort.join(defaultDirs.repoRoot, rel)
    const final = moveOne(file.abs, dest, group.gid, transfers)
    movedSources.push({ from: relOf(cwd, file.abs), to: relOf(cwd, final), action: transfers.at(-1)?.action ?? 'moved' })
  }

  const manifestResult = updateManifestFiles(context, group, defaultGroup, dirs, defaultDirs, transfers)
  const oldManifest = manifestResult.oldManifest
  const entries = readEntries(dirs.store, group.gid)
  const rebuild = {
    version: 1,
    group: { ...group },
    releasedAt: now.toISOString(),
    reason: String(reason ?? '').trim() || '用户释放分组',
    originalCorpus,
    confirmedManifestSnapshot: oldManifest,
    entries: entries.entries,
    entriesError: entries.error,
    studioProducts: studioFiles.map((file) => ({ path: file.rel, sha256: sha256(file.abs), bytes: fsPort.statSync(file.abs).size })),
    movedRepoFiles: movedSources,
    defaultGroup,
    backup: { file: relOf(cwd, zipFile), bytes: fsPort.existsSync(zipFile) ? fsPort.statSync(zipFile).size : 0, originalDirKept: relOf(cwd, dirs.studioRoot) },
    notes: '工作室原产物目录保留原地；本包为释放时的备份。重建组时可用来源清单快照、originalCorpus 与搬运记录重新对齐。',
  }
  const rebuildFile = fsPort.join(archiveDir, '重建清单.json')
  fsPort.writeFileSync(rebuildFile, `${JSON.stringify(rebuild, null, 2)}\n`, 'utf8')

  delete registry.groups[group.gid]
  wsPort.writeRegistry(paths, registry)
  const releasedFile = fsPort.join(paths.wb, RELEASED_FILE)
  let released = []
  try {
    const parsed = JSON.parse(fsPort.readFileSync(releasedFile, 'utf8'))
    released = Array.isArray(parsed?.groups) ? parsed.groups : []
  } catch {
    released = []
  }
  const record = {
    gid: group.gid,
    name: group.name,
    dir: group.dir,
    releasedAt: now.toISOString(),
    reason: rebuild.reason,
    archiveDir: relOf(cwd, archiveDir),
    backup: relOf(cwd, zipFile),
    rebuildManifest: relOf(cwd, rebuildFile),
    studioDirKept: relOf(cwd, dirs.studioRoot),
  }
  released.push(record)
  fsPort.writeFileSync(releasedFile, `${JSON.stringify({ version: 1, groups: released }, null, 2)}\n`, 'utf8')

  // 当前会话如果正绑在被释放组，回落到 00，避免悬空绑定。
  try {
    if (context.sessionId && context.groupId === group.gid) bindSession(context.dataDir, context.sessionId, DEFAULT_GID)
  } catch {
    /* ignore */
  }
  return {
    ok: true,
    released: record,
    movedRepoFiles: movedSources,
    backup: record.backup,
    rebuildManifest: record.rebuildManifest,
    studioDirKept: record.studioDirKept,
    entries: entries.entries.length,
    entriesError: entries.error,
    sourceManifestUpdated: Boolean(manifestResult.oldManifest),
    groupMapUpdated: Boolean(manifestResult.oldGroupMap),
  }
}

export function listReleasedGroups(context) {
  const cwd = context?.cwd ?? context?.paths?.cwd
  const file = context?.paths?.wb ? fsPort.join(context.paths.wb, RELEASED_FILE) : null
  if (!file || !fsPort.existsSync(file)) return []
  try {
    const parsed = JSON.parse(fsPort.readFileSync(file, 'utf8'))
    return Array.isArray(parsed?.groups) ? parsed.groups : []
  } catch {
    return []
  }
}

/** 读取当前工作区尚未在会话轮末提示过的已释放组（workspace 存储）。 */
export function pendingCleanupWarnings(cwd, { repoDir = '大肥鱼仓库', studioDir = '大肥鱼工作室' } = {}) {
  try {
    const base = layoutBase({ cwd, repoDir, studioDir })
    const file = fsPort.join(base.wb, RELEASED_FILE)
    if (!fsPort.existsSync(file)) return []
    const parsed = JSON.parse(fsPort.readFileSync(file, 'utf8'))
    return (Array.isArray(parsed?.groups) ? parsed.groups : []).filter((group) => !group.noticeDeliveredAt)
  } catch {
    return []
  }
}

/** 会话轮结束时已由 Host 注入提示；仍保留在工作区审计，执行概览持续警告。 */
export function markCleanupNoticesDelivered(cwd, { repoDir = '大肥鱼仓库', studioDir = '大肥鱼工作室', gids = [] } = {}, at = new Date().toISOString()) {
  try {
    const base = layoutBase({ cwd, repoDir, studioDir })
    const file = fsPort.join(base.wb, RELEASED_FILE)
    if (!fsPort.existsSync(file)) return 0
    const parsed = JSON.parse(fsPort.readFileSync(file, 'utf8'))
    const groups = Array.isArray(parsed?.groups) ? parsed.groups : []
    const wanted = new Set(gids.map(String))
    let changed = 0
    for (const group of groups) {
      if ((wanted.size === 0 || wanted.has(String(group.gid))) && !group.noticeDeliveredAt) {
        group.noticeDeliveredAt = at
        changed += 1
      }
    }
    if (changed > 0) fsPort.writeFileSync(file, `${JSON.stringify({ version: 1, groups }, null, 2)}\n`, 'utf8')
    return changed
  } catch {
    return 0
  }
}
