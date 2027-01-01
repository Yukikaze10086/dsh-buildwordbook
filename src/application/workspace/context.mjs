// 工作区上下文：把「会话 → 工作区 → 组 → 路径 → 库」这条链一次算清。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-core-context

import { portOf } from '../../ports/index.mjs'
import { groupDirsOf, DEFAULT_GROUP } from './groups.mjs'
import { wbError, CODES } from '../../kernel/index.mjs'

const fsPort = portOf('fs')
const hashPort = portOf('hash')
const dbPort = portOf('db')
const workspacePort = portOf('workspace')
const runtimePort = portOf('runtime')
const pluginDbPort = portOf('pluginDb')
const { layoutBase, groupDirsV2, readFeatures, assertDataDirSafe } = fsPort
const { emptyRegistry, ensureRegistry, registryFileOf, registryGet, registryList } = workspacePort
const { openStoreCached, openStore, closeStore, closeAllStores, withWriteTx, appendRevision, ensureServiceGroup, countEntriesReadOnly } = dbPort

/** 宿主可信的会话信息。工具侧来自 `exec.agent.session.header`（2.0 实测过）。 */
function sessionInfoOf(exec) {
  const header = exec?.agent?.session?.header ?? exec?.session?.header ?? null
  const id = header?.id ?? header?.sessionId ?? exec?.agent?.session?.id ?? null
  const cwd = header?.cwd ?? exec?.agent?.session?.cwd ?? null
  const parentSession = header?.parentSession ?? null
  return {
    id: id ? String(id) : null,
    cwd: cwd ? String(cwd) : null,
    parentSession: parentSession ? String(parentSession) : null,
  }
}

/** 2.2+ 只支持工作区布局 v2（book-v2）。旧 V1 布局不再由运行时读取，必须先用离线迁移转换。 */
function legacyLayoutFingerprint(cwd, config = {}) {
  const root = fsPort.resolve(cwd)
  const studio = fsPort.join(root, config.studioDir || '大肥鱼工作室')
  const legacyStudio = ['创作台', '成品库', '设定条目', '工作区'].filter((name) => fsPort.existsSync(fsPort.join(studio, name)))
  const legacyRepoFlat = fsPort.existsSync(fsPort.join(root, config.repoDir || '大肥鱼仓库', '投递'))
  return [...legacyStudio.map((name) => '大肥鱼工作室/' + name), ...(legacyRepoFlat ? ['大肥鱼仓库/投递'] : [])]
}

function isV2Layout(cwd, config = {}) {
  if (config.layout === 'legacy' || config.layout === 'v1') return false
  try {
    const studio = fsPort.join(fsPort.resolve(cwd), config.studioDir || '大肥鱼工作室')
    if (fsPort.existsSync(fsPort.join(studio, '.wb', 'layout.json'))) return true
    // 没有 V2 标记：存在任何旧布局指纹就拒绝；完全空目录按 V2 初始化。
    return legacyLayoutFingerprint(cwd, config).length === 0
  } catch {
    return false
  }
}

/**
 * @param {{cwd: string, config?: object, subject?: object, group?: string, mode?: 'ro'|'rw', now?: Function}} options
 */
export function layoutModeOf(cwd, config = {}) {
  return isV2Layout(cwd, config) ? 'v2' : 'legacy'
}

export function createContext({ cwd, config = {}, subject = null, group = null, mode = 'rw', now, autoAlign = false, allowUnbound = false } = {}) {
  if (!cwd) {
    throw wbError(CODES.WORKSPACE_UNRESOLVED, '拿不到会话工作区目录。', { hint: '先让会话在一个工作区里打开（面板顶部可切换）。' })
  }
  if (!isV2Layout(cwd, config)) {
    const found = config.layout === 'legacy' || config.layout === 'v1' ? ['config.layout=' + config.layout] : legacyLayoutFingerprint(cwd, config)
    throw wbError(CODES.LEGACY_LAYOUT_UNSUPPORTED, `检测到 V1 旧工作区布局（${found.join('、') || '未知'}）；2.2 及以后版本不再提供运行时兼容层。`, {
      hint: '请先用离线迁移工具把工作区转换为 book-v2 布局（例如 scripts/relayout-v2.mjs / scripts/migrate-2.1.0.mjs）；迁移完成后再打开本会话。数据库 schema 升级仍由插件自动兼容。',
      data: { legacyFingerprints: found },
    })
  }
  const built = createContextV2({ cwd, config, subject, group, mode, now, autoAlign, allowUnbound })
  // 对齐/自动绑定之后把实际内容组写进会话服务组；子代理仍保留 parentSession。
  try {
    runtimePort.ensureServiceGroup({
      dataDir: config.dataDir,
      cwd,
      sessionId: built.sessionId,
      parentSession: subject?.parentSession ?? null,
      contentGroup: built.groupId,
      now,
    })
  } catch {
    /* 服务组刷新失败不阻断上下文 */
  }
  return built
}

/** 布局 v2：组优先、每组件一个库。 */
function createContextV2({ cwd, config = {}, subject = null, group = null, mode = 'rw', now, autoAlign = false, allowUnbound = false } = {}) {
  const base = layoutBase({ cwd, repoDir: config.repoDir, studioDir: config.studioDir })
  const registry =
    mode === 'ro' && !fsPort.existsSync(registryFileOf(base))
      ? emptyRegistry()
      : ensureRegistry(base)

  const explicit = group === null || group === undefined || String(group).trim() === '' ? null : String(group).trim()
  let bound = subject?.boundGid ?? null
  let autoBound = false
  if (subject && !bound && autoAlign) {
    let pick = null
    const candidates = registryList(registry, { includeArchived: false })
    if (explicit) pick = candidates.find((row) => row.gid === explicit) ?? null
    if (!pick && candidates.length > 0) {
      let best = -1
      for (const row of candidates) {
        let count = 0
        try {
          const dirs = groupDirsV2(base, row)
          if (fsPort.existsSync(dirs.store)) {
            count = countEntriesReadOnly({ file: dirs.store, groupId: row.gid })
          }
        } catch {
          count = 0
        }
        if (count > best || (count === best && row.gid === '00')) {
          best = count
          pick = row
        }
      }
    }
    if (pick) {
      subject.bind(pick.gid)
      bound = pick.gid
      autoBound = true
    }
  }
  if (explicit && bound && explicit !== bound) {
    throw wbError(CODES.GROUP_FORBIDDEN, `本会话绑定的是组 ${bound}，不能访问组 ${explicit}。`, {
      hint: '换绑（面板「切换组」）或让另一个会话去处理那个组。',
      data: { bound, target: explicit },
    })
  }
  const gid = explicit ?? bound ?? ((subject && !allowUnbound) ? null : '00')
  if (!gid) {
    throw wbError(CODES.GROUP_REQUIRED, '当前会话还没有绑定组；多组/未绑定会话不会偷偷写入默认组 00。', {
      hint: '先在面板里打开/刷新一次（自动对齐活跃组），或让主人在「② 执行」选目标组并重新生成任务书。',
      data: { options: Object.values(registry.groups ?? {}) },
    })
  }
  const row = registryGet(registry, gid)
  if (!row) {
    throw wbError(CODES.GROUP_REQUIRED, `组 ${gid} 不在注册表里。`, {
      hint: '在面板里选一个组（或建一个）；绑定是每个会话一次的动作。',
      data: { options: Object.values(registry.groups) },
    })
  }
  if (row.archivedAt) {
    throw wbError(CODES.GROUP_FORBIDDEN, `组 ${gid} 已归档，不能再读写。`, {
      hint: '换绑到一个没归档的组。',
      data: { gid },
    })
  }

  const dirs = groupDirsV2(base, row)
  const storeExists = fsPort.existsSync(dirs.store)
  const db = storeExists || mode === 'rw' ? openStoreCached({ file: dirs.store, now }) : null
  if (db) {
    try {
      const current = db.prepare('SELECT dir, name FROM groups WHERE gid = ?').get(row.gid)
      if (!current || current.dir !== row.dir || current.name !== row.name) {
        db.prepare('UPDATE groups SET dir = ?, name = ? WHERE gid = ?').run(row.dir, row.name, row.gid)
      }
    } catch {
      /* 老库没有 groups 表时由 ensureSchema 负责 */
    }
  }

  const { features, exists: featuresExists, broken: featuresBroken } = readFeatures(base.features)
  const paths = {
    ...base,
    ...dirs,
    // 兼容旧字段名
    repoInbox: dirs.inbox,
    linksDir: dirs.links,
    workbench: dirs.studioRoot,
    exportFiles: fsPort.join(dirs.results, '导出文件'),
    aiLibrary: fsPort.join(dirs.results, '导出文件', 'AI文库'),
    resultsBookHtml: fsPort.join(dirs.results, '世界书.html'),
    resultsBookJson: fsPort.join(dirs.results, '世界书.json'),
    resultsMindmapHtml: fsPort.join(dirs.results, '世界书思维导图.html'),
    resultsMindmapMd: fsPort.join(dirs.results, '世界书思维导图.md'),
    resultsMindmapJson: fsPort.join(dirs.results, '世界书思维导图.json'),
    resultsGraphHtml: fsPort.join(dirs.results, '知识图谱.html'),
    resultsEvolutionMd: fsPort.join(dirs.results, '演变时间线.md'),
    usage: fsPort.join(base.cwd, '使用说明.md'),
    features: base.features,
    codebook: base.codebook,
    layout: 'v2',
  }

  const context = {
    cwd: base.cwd,
    ports: { fs: fsPort, hash: hashPort, db: dbPort, pluginDb: pluginDbPort, workspace: workspacePort, runtime: runtimePort },
    config,
    paths,
    dirs,
    group: { gid: row.gid, name: row.name, dir: row.dir, row, autoBound },
    groupId: row.gid,
    sessionId: subject?.sessionId ?? null,
    db,
    storeExists,
    features,
    featuresExists,
    featuresBroken,
    mode,
    now,
    layout: 'v2',
    groupWarnings() {
      const warnings = []
      if (featuresBroken) warnings.push({ code: 'FEATURES_BROKEN', message: 'features.json 解析失败，已按默认开关运行。' })
      return warnings
    },
  }
  return context
}

/** 一次工具调用的完整入口：会话 → 主体 → 上下文。 */
export function contextForExec(exec, config = {}, { mode = 'rw', group = null, now } = {}) {
  const { id, cwd, parentSession } = sessionInfoOf(exec)
  const dataDir = config.dataDir
  const subject = withSubject({ sessionId: id, dataDir, cwd, parentSession })
  return createContext({ cwd: cwd ?? config.cwd, config, subject, group, mode, now })
}

/** 相对工作区的展示路径（回执/水印用）。 */
export function relPath(context, file) {
  return fsPort.relative(context.cwd, file).split(fsPort.sep).join('/')
}

/* ────────────── 会话主体与组绑定（2026-12-03 自 core/subject.mjs 并入） ──────────────
 * 为什么并入：本文件的 contextForExec() 每一步都在用 subject（会话 → 主体 → 组），
 * 而 subject 只有 108 行、三个调用点（context / panel 的 bind / 面板通道的 list），
 * 拆着放只会让「上下文」这件事分布在两个文件里。
 * 原设计说明见 docs/代码解析.md#src-core-subject。
 */
// 主体（会话）与组绑定表。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-core-subject


const BINDINGS_FILE = 'bindings.json'

const CACHE = new Map()

function bindingsFileOf(dataDir) {
  if (!dataDir) throw wbError(CODES.INTERNAL_ERROR, '缺少插件数据目录（ctx.dataDir）')
  return fsPort.join(dataDir, BINDINGS_FILE)
}

function loadRaw(dataDir) {
  const file = bindingsFileOf(dataDir)
  const hit = CACHE.get(file)
  if (hit) return hit
  let map = {}
  try {
    const parsed = JSON.parse(fsPort.readFileSync(file, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      map = Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'string' && v.trim()))
    }
  } catch {
    map = {}
  }
  CACHE.set(file, map)
  return map
}

function saveRaw(dataDir, map) {
  const file = bindingsFileOf(dataDir)
  fsPort.mkdirSync(fsPort.dirname(file), { recursive: true })
  fsPort.writeFileSync(file, JSON.stringify(map, null, 2) + '\n', 'utf8')
  CACHE.set(file, map)
  return map
}

export function listBindings(dataDir) {
  return { ...loadRaw(dataDir) }
}

export function bindSession(dataDir, sessionId, gid) {
  if (!sessionId) throw wbError(CODES.WORKSPACE_UNRESOLVED, '绑定需要可信的会话 id。')
  const map = { ...loadRaw(dataDir), [sessionId]: String(gid) }
  saveRaw(dataDir, map)
  try {
    const port = portOf('pluginDb')
    if (port?.openPluginDb) {
      const db = port.openPluginDb({ dataDir })
      try { port.setSessionGroup(db, { sessionId, groupId: String(gid) }) } finally { try { port.closePluginDb(db) } catch { /* ignore */ } }
    }
  } catch { /* 控制面不可用时保留 JSON 绑定 */ }
  return map[sessionId]
}

export function unbindSession(dataDir, sessionId) {
  const map = { ...loadRaw(dataDir) }
  delete map[sessionId]
  saveRaw(dataDir, map)
  try {
    const port = portOf('pluginDb')
    if (port?.openPluginDb) {
      const db = port.openPluginDb({ dataDir, roots: [dataDir] })
      try { port.setSessionGroup(db, { sessionId, groupId: null }) } finally { try { port.closePluginDb(db) } catch { /* ignore */ } }
    }
  } catch { /* ignore */ }
  return true
}

/**
 * 一个会话的授权主体。
 *
 * 工具侧：`exec.agent.session.header.id`（宿主可信，2.0 已实测见 `index.js:991`）。
 * 面板侧：宿主可信通道给的 sessionId；拿不到 → `WORKSPACE_UNRESOLVED`（不猜）。
 */
export function withSubject({ sessionId, dataDir, cwd = null, parentSession = null }) {
  if (!sessionId) {
    throw wbError(CODES.WORKSPACE_UNRESOLVED, '拿不到可信的会话 id，无法确定工作区与组。', {
      hint: '在面板里选一个工作区，或在会话里重试；插件不接受浏览器自报的 sessionId。',
    })
  }
  if (!dataDir) throw wbError(CODES.INTERNAL_ERROR, '缺少插件数据目录（ctx.dataDir）')
  // C7：绑定表也不能落在工作区里（agent 能改自己的组绑定）
  if (cwd) assertDataDirSafe({ dataDir, roots: [cwd], label: '会话绑定（bindings.json）' })

  /**
   * DSH 子代理会话没有自己的 worldbook 绑定；它继承父会话当前绑定的组。
   * 首次读取时把有效绑定落盘，后续嵌套子代理也能从直属父会话继承。
   * 绑定来源是宿主可信的 session header.parentSession，不接受工具参数伪造。
   */
  const boundGid = () => {
    const raw = loadRaw(dataDir)
    const own = raw[sessionId] ?? null
    if (own) return own
    const parentId = parentSession ? String(parentSession) : null
    if (!parentId || parentId === String(sessionId)) return null
    const inherited = raw[parentId] ?? null
    if (!inherited) return null
    try {
      saveRaw(dataDir, { ...raw, [sessionId]: inherited })
    } catch {
      /* 绑定落盘失败不阻断本次只读/写入；下次调用可重试继承 */
    }
    return inherited
  }

  // 为当前会话建立/刷新服务组映射；子代理通过 parentSession 归到父会话的服务组。
  // 这里只写插件数据目录的 service-groups.json，不动内容组、文件或条目。
  try {
    runtimePort.ensureServiceGroup({
      dataDir,
      cwd,
      sessionId,
      parentSession,
      contentGroup: boundGid(),
      role: null,
      name: null,
    })
  } catch {
    /* 服务组刷新失败不影响当前工具调用；下次会重试 */
  }

  return {
    sessionId,
    parentSession: parentSession ? String(parentSession) : null,
    dataDir,
    get boundGid() {
      return boundGid()
    },
    bind(gid) {
      return bindSession(dataDir, sessionId, gid)
    },
    unbind() {
      return unbindSession(dataDir, sessionId)
    },
    /** 跨组判定**优先于存在性**：命中他组一律 FORBIDDEN，不返 NOT_FOUND、不返空。 */
    assertGroup(gid, { options = [] } = {}) {
      const bound = boundGid()
      const target = gid ? String(gid) : bound
      if (!bound) {
        throw wbError(CODES.GROUP_REQUIRED, '这个会话还没绑定组。', {
          hint: '在面板刷新一次会自动对齐当前组；仍失败时重新打开面板或重启 DSH。',
          data: { options },
        })
      }
      if (!target) return bound
      if (target !== bound) {
        throw wbError(CODES.GROUP_FORBIDDEN, `本会话绑定的是组 ${bound}，不能访问组 ${target}。`, {
          hint: '换绑（面板「切换组」）或让另一个会话去处理那个组。',
          data: { bound, target },
        })
      }
      return bound
    },
  }
}
