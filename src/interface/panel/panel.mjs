// index.mjs —— 由以下模块合并而成（2026-11-27 结构收敛）：
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-server-index
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

import { createContext, relPath, bindSession, unbindSession, listBindings, withSubject, groupOptions, releaseGroup, listReleasedGroups } from '../../application/workspace/index.mjs'

import { revisionDetail, revisionHistory, prepareForRead, enhancementPagesOf } from '../../application/entries/index.mjs'
import { finalizePageDraft, pageDraftPaths, pageProfileDef, pageProfileDefs, pageRevisionHistory, validatePageDraft, auditEnhancementPages } from '../../application/pages/index.mjs'
import { auditForContext } from '../../application/diagnostics/index.mjs'
import { CODES, fail, ok, toReceipt, warn, wbError } from '../../kernel/index.mjs'
import { READONLY_PANEL_ACTIONS, CATEGORIES, PANEL_TOOL, TOOL_CATALOG, catalogByCategory } from '../../kernel/contracts/index.mjs'
import { buildTask, confirmSelection, importSources, pipelineStatus, progressOf, regroupSources, saveChecked, saveOnboarding, scanSources, statusPathsForContext, acknowledgeOptimizerSignal, latestOptimizerSignal, createCompleterGrant, BOOK_TEMPLATES, composePrompt, quickProductsOf, loadPanelSettings, promptLibrary, savePanelSettings } from '../../application/workflows/index.mjs'
import { latestDelegation, readExpertRecovery } from '../../application/experts/index.mjs'
import { precheckWorkspace, listDeclarations, decideDeclaration } from '../../application/sources/index.mjs'
import { invokeTool, activeExpertGroupIds } from '../tools/index.mjs'
import { PANEL_ACTIONS, shapeAction, PIPELINE_ALIASES, REAL_PHASES, actionCatalog, coreActionOf, docShape, docsTreeShape, exportShape, featuresShape, groupProductsOf, legacyGetPayload, mindmapTreeOf, phaseOf, productFilesOf, productsOf, statusShape, validateShape, versionOf, worldbookOf } from './actions.mjs'
import { adjudicateLedger, buildApplyPlan, buildApplyPreview, createApplyGrantFromLedger, executeApplyGrant, listPendingApplyRecovery } from '../../application/apply/index.mjs'
import { buildWorldbookMessage } from '../../domain/experts/index.mjs'
import { resolvePriceProfile } from '../../domain/sources/index.mjs'
import { portOf } from '../../ports/index.mjs'

const fsPort = portOf('fs')
const dbPort = portOf('db')
const dao = dbPort.dao
const { openStoreCached } = dbPort
const hostPort = portOf('host')
const hashPort = portOf('hash')
const RUNTIME_STATE = portOf('runtime').state
const { relativeToWorkspace, ensureWorkspaceV2, layoutBase, FEATURE_ORDER, readFeatures, writeFeatures } = fsPort
const { delegateCancel, delegateStart, accountBalanceInfo, inspectDshInfo, sessionModelInfo, usageTreeFromSessions } = hostPort


function pluginDbOf(context) {
  const port = context?.ports?.pluginDb
  if (!port?.openPluginDb) throw new Error('缺少插件数据库端口（context.ports.pluginDb）。')
  return port
}

/** 记录会话 CWD；CWD 变动时释放旧组绑定与旧任务书/勾选状态（控制面 DB 为权威）。 */
function syncPanelSessionState({ config, sessionId, cwd }) {
  const dataDir = config?.dataDir
  if (!dataDir || !sessionId || !cwd) return null
  let db = null
  try {
    const port = portOf('pluginDb')
    if (!port?.openPluginDb) return null
    db = port.openPluginDb({ dataDir, roots: [cwd] })
    const workspaceId = port.ensureWorkspace(db, { rootPath: cwd })
    const result = port.syncSessionState(db, { sessionId, cwd, workspaceId })
    if (result?.changed) {
      try { unbindSession(dataDir, sessionId) } catch { /* JSON 绑定释放失败不阻断 DB 记录 */ }
      try { port.upsertBinding(db, { sessionId, workspaceId, groupId: null }) } catch { /* ignore */ }
    } else if (result?.state && !result.state.groupId) {
      const legacyGid = listBindings(dataDir)?.[sessionId] ?? null
      if (legacyGid != null) {
        try {
          port.setSessionGroup(db, { sessionId, groupId: String(legacyGid) })
          result.state = port.getSessionState(db, { sessionId })
        } catch { /* ignore */ }
      }
    }
    if (result?.state && !result.changed && result.state.taskbookPath && result.state.taskbookSha256) {
      let currentSha = null
      try { currentSha = hashPort.sha256(fsPort.readFileSync(fsPort.resolve(cwd, result.state.taskbookPath))) } catch { /* 文件缺失也视为任务书过期 */ }
      if (currentSha !== result.state.taskbookSha256) {
        result.taskbookStale = {
          taskbookPath: result.state.taskbookPath,
          taskbookSha256: result.state.taskbookSha256,
          currentSha256: currentSha,
        }
        try {
          port.clearSessionTaskbook(db, { sessionId })
          result.state = port.getSessionState(db, { sessionId })
        } catch { /* ignore */ }
      }
    }
    return result
  } catch { return null }
  finally { if (db) { try { portOf('pluginDb').closePluginDb(db) } catch { /* ignore */ } } }
}

function readPanelSessionState({ config, sessionId, cwd = null }) {
  const dataDir = config?.dataDir
  if (!dataDir || !sessionId) return null
  let db = null
  try {
    const port = portOf('pluginDb')
    if (!port?.openPluginDb || typeof port.getSessionState !== 'function') return null
    db = port.openPluginDb({ dataDir, roots: cwd ? [cwd] : [] })
    return port.getSessionState(db, { sessionId })
  } catch { return null }
  finally { if (db) { try { portOf('pluginDb').closePluginDb(db) } catch { /* ignore */ } } }
}

/* ═══════════ 合并自 panel-api.mjs ═══════════ */

/** DSH 自配登录账号判定：仅显式白名单 provider + deepseekAccount.getBalance 可用时成立（fail-closed）。 */
const DSH_ACCOUNT_PROVIDERS = Object.freeze(['deepseek-account'])
function classifyModelAccount(provider, services) {
  const id = String(provider ?? '').trim().toLowerCase()
  if (!DSH_ACCOUNT_PROVIDERS.includes(id)) {
    return { kind: 'non-account', isDshAccount: false, provider: id, message: '非 DSH 账号令牌，按模型价目表估算' }
  }
  const svc = services?.deepseekAccount ?? null
  if (typeof svc?.getBalance !== 'function') {
    return { kind: 'unknown', isDshAccount: false, provider: id, available: false, message: 'deepseekAccount.getBalance 不可用，无法确认 DSH 账号令牌与余额' }
  }
  return { kind: 'dsh-account', isDshAccount: true, provider: id, available: true, message: 'DSH 自配登录账号' }
}

/** 面板流水线用的当前会话模型（宿主实时值优先，用于清单价格预览）。 */
async function pricingRouteOfSession({ agents, sessions, sessionId }) {
  let agent = null
  try { agent = agents?.get?.(sessionId) ?? null } catch { /* ignore */ }
  let session = agent?.session ?? null
  if (!session) {
    try {
      let value = sessions?.get?.(sessionId) ?? null
      if (value && typeof value.then === 'function') value = await value
      session = value ?? null
    } catch { /* ignore */ }
  }
  const info = sessionModelInfo(session)
  let selected = null
  try { selected = agent?.model?.current?.() ?? null } catch { /* ignore */ }
  // 优先 Agent 的待生效选择（刚切换、尚未发下一次请求时 requestHeader 仍是旧模型）；只取完整路由对。
  if (selected?.model && selected?.provider) return { model: selected.model, provider: selected.provider }
  if (info.model && info.provider) return { model: info.model, provider: info.provider }
  return { model: null, provider: null }
}

/**
 * GET 允许的**核心动作**（在 `coreActionOf` 之后判定，所以这里写的是 core 名）。
 * 以前有两张表：一张叫 READONLY（含 `features:get` / `groups:list` 这种永远匹配不到的名字，
 * 且从没被用过），另一张是判定处内联的数组 —— 现在只剩这一张。
 */
const READONLY = new Set(READONLY_PANEL_ACTIONS)

/**
 * 面板 Host 的 AI/余额/用量查询。
 * 只读 DSH 服务；DB 只记录快照/已出现的 usage，不阻断面板主流程。
 */
async function aiInfoAction({ context, config, agents, sessions, services, sessionId }) {
  const service = (name) => {
    try {
      return services?.[name] ?? null
    } catch {
      return null
    }
  }
  const agent = (() => {
    try { return agents?.get?.(sessionId) ?? null } catch { return null }
  })()
  const session = agent?.session ?? (() => {
    try {
      return (sessions?.list?.() ?? []).find((s) => String(s?.header?.id ?? s?.id ?? '') === String(sessionId)) ?? null
    } catch { return null }
  })()
  const liveSessions = (() => {
    try { return sessions?.list?.() ?? [] } catch { return [] }
  })()
  const info = await inspectDshInfo({
    session,
    sessions: liveSessions,
    modelController: service('modelController'),
    deepseekAccount: service('deepseekAccount'),
    tokenMeter: service('tokenMeter'),
    client: { version: '2.2.1', locale: 'zh-CN', timezoneOffsetSeconds: 28800 },
  })
  const usage = usageTreeFromSessions(liveSessions, sessionId)
  const latestRun = latestDelegation(config?.dataDir, sessionId)
  const latestRunId = latestRun?.runId ? String(latestRun.runId) : null
  const parsedRunStart = Date.parse(latestRun?.createdAt ?? latestRun?.at ?? '')
  const latestRunStart = Number.isFinite(parsedRunStart) ? parsedRunStart : null
  let dbRecorded = false
  let dbError = null
  try {
    if (config?.dataDir) {
      const db = pluginDbOf(context).openPluginDb({ dataDir: config.dataDir, roots: [context.cwd] })
      try {
        if (info.balance?.ok) {
          pluginDbOf(context).recordBalanceSnapshot(db, {
            currency: info.balance.currency,
            balance: info.balance.balance,
            bonus: info.balance.wallets,
            status: 'ok',
            queriedAt: new Date().toISOString(),
          })
        } else if (info.balance) {
          pluginDbOf(context).recordBalanceSnapshot(db, {
            status: info.balance.available ? 'unavailable' : 'unavailable',
            errorText: info.balance.error ?? 'unavailable',
            queriedAt: new Date().toISOString(),
          })
        }
        let runFinishedAt = null
        if (latestRunId) {
          try {
            const parsed = Date.parse(pluginDbOf(context).getRun(db, latestRunId)?.finished_at ?? '')
            if (Number.isFinite(parsed)) runFinishedAt = parsed
          } catch { /* 没有 runs 行时只按开始时间做 best-effort */ }
        }
        for (const part of usage.sessions ?? []) {
          for (const event of part.events ?? []) {
            const eventTime = Number(event.time)
            // 只为最近一次委托之后的 assistant 事件归因 run；更早的历史 usage 保持 run_id=NULL，避免错记。
            const attributedRun = latestRunId && latestRunStart !== null
              && Number.isFinite(eventTime) && eventTime > 0 && eventTime >= latestRunStart
              && (runFinishedAt === null || eventTime <= runFinishedAt)
              ? latestRunId
              : null
            pluginDbOf(context).recordUsageEvent(db, {
              runId: attributedRun,
              taskId: event.taskId ?? null,
              sessionId: event.sessionId,
              messageId: event.messageId,
              provider: event.provider,
              model: event.model,
              pricingModel: event.pricingModel ?? null,
              reasoningEffort: event.reasoningEffort,
              parentSessionId: event.parentSessionId ?? null,
              rootSessionId: event.rootSessionId ?? sessionId,
              role: event.role ?? (String(event.sessionId) === String(sessionId) ? 'parent' : 'child'),
              tier: event.tier ?? null,
              currency: event.currency ?? null,
              priceKnown: event.priceKnown === true,
              officialListPrice: event.officialListPrice === true,
              routeMatched: event.routeMatched === true ? true : event.routeMatched === false ? false : null,
              priceSource: event.priceSource ?? null,
              verifiedAt: event.verifiedAt ?? null,
              usage: event.usage,
              // 未知价目/缺时间的 fallback 数值不落成可汇总成本，避免把猜测混入账单。
              costEstimate: event.priceKnown === true ? event.cost : null,
              priceVersion: event.priceVersion,
              recordedAt: event.time ? new Date(event.time).toISOString() : undefined,
            })
          }
        }
        dbRecorded = true
      } finally {
        // 控制面 DB 连接按 profile/实例复用；这里短用后关闭，避免面板请求持有连接。
        try { pluginDbOf(context).closePluginDb(db) } catch { /* ignore */ }
      }
    }
  } catch (error) {
    dbError = String(error?.message ?? error)
  }
  let defaultModel = null
  let canSelectModel = false
  try {
    const defaultService = service('agentDefaultModel')
    defaultModel = typeof defaultService?.currentSelection === 'function' ? defaultService.currentSelection() : null
    canSelectModel = typeof defaultService?.saveSelection === 'function'
  } catch {
    defaultModel = null
    canSelectModel = false
  }
  let canSelectParentModel = false
  try {
    const currentAgent = agents?.get?.(sessionId) ?? null
    canSelectParentModel = typeof currentAgent?.model?.select === 'function'
  } catch { canSelectParentModel = false }
  let modelRoutes = null
  try { modelRoutes = loadPanelSettings(context.paths).settings?.modelRoutes ?? null } catch { modelRoutes = null }
  return {
    ok: true,
    sessionId,
    model: info.model,
    defaultModel,
    canSelectModel,
    canSelectParentModel,
    modelRoutes,
    catalog: info.catalog,
    balance: info.balance,
    usage: usage.totals,
    usageSessions: (usage.sessions ?? []).map((s) => ({ sessionId: s.sessionId, totals: s.totals })),
    available: info.available,
    dbRecorded,
    ...(dbError ? { dbWarning: dbError } : {}),
  }
}

function groupOptionsFor(context, { includeArchived = false } = {}) {
  return context.ports.workspace.groupOptionsV2(context, { includeArchived })
}

function recordDiagnostic(config, entry) {
  const dataDir = config?.dataDir
  if (!dataDir) return

  if (entry?.kind === 'pipeline' && entry?.core === 'progress') return
  try {
    fsPort.mkdirSync(dataDir, { recursive: true })
    const file = fsPort.join(dataDir, 'panel-diagnostics.jsonl')
    const line = JSON.stringify({ at: new Date().toISOString(), ...entry })
    let lines = []
    try {
      lines = fsPort.readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
    } catch {
      lines = []
    }
    lines.push(line)
    if (lines.length > 200) lines = lines.slice(-100)
    fsPort.writeFileSync(file, lines.join('\n') + '\n', 'utf8')
  } catch {

  }
}

function validDir(raw) {
  if (typeof raw !== 'string') return null
  let text = raw.trim()
  if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    text = text.slice(1, -1).trim()
  }
  if (!text) return null
  try {
    if (!fsPort.isAbsolute(text)) return null
    const abs = fsPort.resolve(text)
    return fsPort.existsSync(abs) && fsPort.statSync(abs).isDirectory() ? abs : null
  } catch {
    return null
  }
}

const SESSION_WORKSPACES = RUNTIME_STATE.sessionWorkspaces

function rememberSessionWorkspace(sessionId, cwd) {
  if (!sessionId || !cwd) return
  SESSION_WORKSPACES.set(sessionId, cwd)
  if (SESSION_WORKSPACES.size > 200) {
    const oldest = SESSION_WORKSPACES.keys().next().value
    if (oldest !== undefined) SESSION_WORKSPACES.delete(oldest)
  }
}

function knownWorkspaceDirs(config) {
  const out = new Set()
  for (const dir of config?.knownWorkspaces ?? []) if (dir) out.add(dir)
  const remembered = rememberedWorkspace(config)?.cwd
  if (remembered) out.add(remembered)
  for (const dir of SESSION_WORKSPACES.values()) out.add(dir)
  return out
}

function isTrustedWorkspace(dir, config) {
  if (knownWorkspaceDirs(config).has(dir)) return true
  try {
    const repo = fsPort.join(dir, config?.repoDir ?? '大肥鱼仓库')
    const studio = fsPort.join(dir, config?.studioDir ?? '大肥鱼工作室')
    return fsPort.existsSync(repo) || fsPort.existsSync(studio)
  } catch {
    return false
  }
}

function viewCandidatesOf(baseCwd, config) {
  const out = []
  const push = (dir) => {
    const full = validDir(dir)
    if (!full || out.includes(full)) return
    const repo = fsPort.join(full, config?.repoDir ?? '大肥鱼仓库')
    const studio = fsPort.join(full, config?.studioDir ?? '大肥鱼工作室')
    if (fsPort.existsSync(repo) || fsPort.existsSync(studio)) out.push(full)
  }
  push(baseCwd)
  const base = validDir(baseCwd)
  if (base) {
    try {
      for (const entry of fsPort.readdirSync(base, { withFileTypes: true })) {
        if (entry.isDirectory()) push(fsPort.join(base, entry.name))
      }
    } catch {

    }
  }
  for (const dir of config?.knownWorkspaces ?? []) push(dir)
  return out
}

async function resolveWorkspace({ body, config, sessions, hostBoundSessionId = null, workingDirectory = null } = {}) {
  // D1（DSH 0.4 现状）：/api/worldbook 的精确 Fetch 路由只拿到 Request，Host 不提供 per-request 会话绑定；
  // body.sessionId 只是“存活会话选择器”（sessions.get 验证存在），不是防盗凭证。这里不读取任何客户端可伪造的请求头。
  // hostBoundSessionId 仅保留给未来 Host 适配器注入；cwd/cwdExplicit/session-memo/last-built 都不参与工作区选择。
  const claimed = typeof body?.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : null
  const hostBound = typeof hostBoundSessionId === 'string' && hostBoundSessionId.trim() ? hostBoundSessionId.trim() : null
  const sessionId = hostBound ?? claimed
  const diagnosis = {
    sessionId,
    sessionsService: Boolean(sessions && typeof sessions.get === 'function'),
    sessionFound: false,
    sessionCwd: null,
    clientCwd: typeof body?.cwd === 'string' ? body.cwd : null,
    cwdExplicitIgnored: Boolean(body?.cwdExplicit),
    liveSessions: 0,
    candidates: [],
  }
  const session = sessionId ? await sessionOf(sessions, sessionId) : null
  diagnosis.sessionFound = Boolean(session)
  let remoteHost = null
  if (session && workingDirectory && typeof workingDirectory.host === 'function') {
    try { remoteHost = workingDirectory.host(session) ?? null } catch { remoteHost = null }
  }
  diagnosis.remoteHost = remoteHost ? (typeof remoteHost === 'string' ? remoteHost : (remoteHost.id ?? remoteHost.hostId ?? 'remote')) : null
  const fromSession = session && !remoteHost ? cwdOf(session, workingDirectory) : null
  diagnosis.sessionCwd = fromSession
  const actualId = session?.header?.id ?? session?.id ?? null
  const idMatches = Boolean(actualId) && Boolean(sessionId) && String(actualId) === String(sessionId)
  if (!session || !fromSession || !idMatches || remoteHost) {
    const live = liveSessionCwds(sessions, workingDirectory)
    diagnosis.liveSessions = live.length
    diagnosis.candidates = uniqueDirs([
      ...live.map((item) => item.cwd),
      config?.knownWorkspaces ?? [],
      ...candidateWorkspacesFromDisk(config),
    ])
    config?.log?.('warn', `[worldbook] 拒绝不可信面板身份。诊断：${JSON.stringify(diagnosis)}`)
    throw wbError(CODES.WORKSPACE_UNRESOLVED, '定位不到可信会话的工作区。', {
      hint: remoteHost
        ? '当前会话运行在远程执行主机上；本插件只支持本机工作区，拒绝把远程会话目录当作本机目录写入。'
        : '面板只接受宿主会话服务确认的当前会话 cwd；请求体里的 cwd / cwdExplicit / 未确认的 sessionId 都不能选择工作区。',
      data: diagnosis,
    })
  }
  rememberWorkspace(config, fromSession, sessionId)
  rememberSessionWorkspace(sessionId, fromSession)
  recordDiagnostic(config, { kind: 'workspace', source: 'session', workspace: fromSession, sessionId })
  const sessionState = syncPanelSessionState({ config, sessionId, cwd: fromSession })
  return { cwd: fromSession, source: 'session', sessionId, sessionState }
}

async function sessionOf(sessions, sessionId) {
  if (!sessions || typeof sessions.get !== 'function' || !sessionId) return null
  try {
    return (await sessions.get(sessionId)) ?? null
  } catch {
    return null
  }
}

function cwdOf(session, workingDirectory = null) {
  // DSH 0.4：header.cwd 只是创建会话时的项目目录；workingDirectory 投影才是生效目录（可被 workspace-root/change 改写）。
  // host(session) 非空代表远程执行主机，插件只支持本机工作区，由 resolveWorkspace 先行拒绝。
  if (workingDirectory && typeof workingDirectory.get === 'function') {
    try {
      const effective = validDir(workingDirectory.get(session) ?? null)
      if (effective) return effective
    } catch { /* 服务不可用或会话不支持时回退 header */ }
  }
  const candidates = [session?.header?.cwd, session?.cwd, session?.header?.workspace?.cwd, session?.workspace?.cwd, session?.header?.workdir]
  for (const candidate of candidates) {
    const dir = validDir(candidate ?? null)
    if (dir) return dir
  }
  return null
}

function liveSessionCwds(sessions, workingDirectory = null) {
  if (!sessions || typeof sessions.list !== 'function') return []
  try {
    const rows = sessions.list()
    if (!Array.isArray(rows)) return []
    return rows.map((session) => ({ id: session?.id ?? null, cwd: cwdOf(session, workingDirectory) })).filter((item) => item.cwd)
  } catch {
    return []
  }
}

function uniqueDirs(list) {
  const seen = new Set()
  const out = []
  for (const item of list ?? []) {
    const dir = validDir(item ?? null)
    if (!dir) continue
    const key = dir.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(dir)
  }
  return out
}

function candidateWorkspacesFromDisk(config) {
  const out = []
  try {
    const base = fsPort.join(fsPort.homedir(), '.dsh', 'sessions')
    if (!fsPort.existsSync(base)) return out
    for (const entry of fsPort.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('--')) continue
      const dir = decodeSessionDirName(entry.name)
      if (!dir) continue
      if (!fsPort.existsSync(dir)) continue

      if (!fsPort.existsSync(fsPort.join(dir, config.repoDir ?? '大肥鱼仓库')) && !fsPort.existsSync(fsPort.join(dir, config.studioDir ?? '大肥鱼工作室'))) continue
      out.push(dir)
    }
  } catch {

  }
  return out
}

function decodeSessionDirName(name) {
  try {
    let body = String(name)
    if (!body.startsWith('--')) return null
    body = body.slice(2)
    if (body.endsWith('--')) body = body.slice(0, -2)
    const parts = body.split('-').filter(Boolean)
    if (parts.length === 0) return null
    const drive = parts[0]
    if (!/^[A-Za-z]$/.test(drive)) return null

    const segments = parts.slice(1).map((segment) => segment.replace(/~([0-9A-Fa-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))))
    return `${drive}:\\${segments.join('\\')}`
  } catch {
    return null
  }
}

function lastWorkspaceFile(config) {
  const dataDir = config?.dataDir
  if (!dataDir) return null
  return fsPort.join(dataDir, 'last-workspace.json')
}

function rememberedWorkspace(config) {
  const file = lastWorkspaceFile(config)
  if (!file) return null
  try {
    const parsed = JSON.parse(fsPort.readFileSync(file, 'utf8'))
    const dir = validDir(parsed?.cwd ?? null)
    if (!dir) return null

    const repo = fsPort.join(dir, config.repoDir ?? '大肥鱼仓库')
    const studio = fsPort.join(dir, config.studioDir ?? '大肥鱼工作室')
    if (!fsPort.existsSync(repo) && !fsPort.existsSync(studio)) return null
    return { cwd: dir, at: parsed?.at ?? null }
  } catch {
    return null
  }
}

const LAST_WORKSPACE_MEMO = new Map()
const LAST_WORKSPACE_WRITE_THROTTLE_MS = 30_000
let LAST_WORKSPACE_WRITTEN_AT = 0

function rememberWorkspace(config, cwd, sessionId = null) {
  const file = lastWorkspaceFile(config)
  if (!file || !cwd) return
  const key = String(sessionId ?? 'default')
  const now = Date.now()
  const sameAsMemo = LAST_WORKSPACE_MEMO.get(key) === cwd
  if (sameAsMemo && now - LAST_WORKSPACE_WRITTEN_AT < LAST_WORKSPACE_WRITE_THROTTLE_MS) return
  try {
    fsPort.mkdirSync(fsPort.dirname(file), { recursive: true })
    const tmp = `${file}.tmp-${process.pid}`
    fsPort.writeFileSync(tmp, JSON.stringify({ cwd, at: new Date().toISOString() }, null, 2), 'utf8')
    fsPort.renameSync(tmp, file)
    LAST_WORKSPACE_MEMO.set(key, cwd)
    LAST_WORKSPACE_WRITTEN_AT = now
  } catch {

  }
}


/**
 * 保存面板设置（2026-12-05 用户裁决：**服务侧统一保存**）。
 *
 * 主存是工作区 `工作日志/settings.json`（+ 联动 `features.json`，工具与 agent 都读它），
 * 同时在插件数据目录写一份镜像 —— 以前那份镜像长期陈旧（12/3 的旧值），
 * agent 读到"全关"、而面板其实是开的，就是这里分叉出来的。
 */
function saveSettingsEverywhere(context, config, patch) {
  const saved = savePanelSettings(context.paths, patch)
  try {
    const dir = config?.dataDir
    if (dir && typeof dir === 'string' && dir.trim()) {
      const file = fsPort.join(dir, 'panel-settings.json')
      fsPort.mkdirSync(fsPort.dirname(file), { recursive: true })
      const tmp = `${file}.tmp-${process.pid}`
      fsPort.writeFileSync(tmp, `${JSON.stringify(saved.settings, null, 2)}\n`, 'utf8')
      fsPort.renameSync(tmp, file)
    }
  } catch {
    /* 镜像失败不影响主存：工作区那份才是权威 */
  }
  return saved
}

function buildContext({ cwd, body, request, config, mode = 'rw', trustedSessionId = null, autoAlign = true, allowUnbound = false }) {
  const sessionId = typeof trustedSessionId === 'string' && trustedSessionId.trim() ? trustedSessionId.trim() : null

  let subject = null
  if (sessionId) {
    try {
      subject = withSubject({ sessionId, dataDir: config.dataDir, cwd })
      RUNTIME_STATE.lastSubjectError = null
    } catch (error) {
      RUNTIME_STATE.lastSubjectError = String(error?.message ?? error)
      subject = null
    }
  }
  return createContext({ cwd, config, subject, group: body?.group ?? null, mode, autoAlign, allowUnbound })
}

function bundleVersionOf(config) {
  if (config.version) return config.version
  try {
    return JSON.parse(fsPort.readFileSync(fsPort.join(config.packageDir, 'package.json'), 'utf8')).version
  } catch {
    return '?'
  }
}

function productState(context) {
  const files = productFilesOf(context)
  const exists = (file) => {
    try {
      const stat = fsPort.statSync(file)
      return { exists: true, bytes: stat.size, at: new Date(stat.mtimeMs).toISOString() }
    } catch {
      return { exists: false }
    }
  }
  return {
    book: exists(files.bookHtml),
    bookJson: exists(files.bookJson),
    mindmap: exists(files.mindmapHtml),
    graph: exists(files.graphHtml),
    evolution: exists(files.evolutionMd),
  }
}

const LAST_NATIVE_AUDIT = new Map()

function maybeRecordNativeAudit(config, context, audit) {
  if (!audit?.available || !audit.high) return
  const key = String(context?.sessionId ?? 'default')
  const now = Date.now()
  if (now - (LAST_NATIVE_AUDIT.get(key) ?? 0) < 5 * 60 * 1000) return
  LAST_NATIVE_AUDIT.set(key, now)
  const counts = audit.counts ?? {}
  recordDiagnostic(config, {
    kind: 'native-audit',
    action: 'status',
    ok: true,
    workspace: context?.cwd ?? null,
    sessionId: context?.sessionId ?? null,
    managed: counts.managed ?? 0,
    read: counts.readManaged ?? 0,
    shell: counts.shellManaged ?? 0,
    threshold: audit.threshold,
    samples: (counts.samples ?? []).slice(0, 3),
  })
}

async function runAction(context, action, body, config, services = {}) {
  switch (action) {
    case 'modelSelect': {
      const provider = String(body?.provider ?? '').trim()
      const model = String(body?.model ?? '').trim()
      const scope = String(body?.scope ?? 'default').trim().toLowerCase() || 'default'
      const role = String(body?.role ?? '').trim() || null
      if (!provider || !model) throw wbError(CODES.INVALID_CONTENT, 'modelSelect 需要 provider 与 model。')
      if (!['default', 'parent', 'child'].includes(scope)) throw wbError(CODES.INVALID_CONTENT, `未知的 modelSelect scope：${scope}`)
      // 目录校验：saveSelection / agent.model.select 本身不校验目录；目录读取失败时 fail-closed。
      let catalog = null
      try {
        catalog = typeof services?.modelController?.catalog === 'function' ? await services.modelController.catalog() : null
      } catch (error) {
        throw wbError(CODES.AGENT_UNAVAILABLE, `模型目录读取失败，无法校验 ${provider}/${model}：${error?.message ?? error}`, {
          hint: '请稍后重试，或直接在 DSH 的模型设置里切换；本插件不在无法校验时写入模型选择。',
        })
      }
      if (!catalog || !Array.isArray(catalog.groups)) {
        throw wbError(CODES.AGENT_UNAVAILABLE, '当前无法读取 DSH 模型目录，已拒绝写入模型选择。', {
          hint: '确认 DSH 的 modelController.catalog 可用后再试。',
        })
      }
      let chosen = null
      for (const group of catalog.groups) {
        if (String(group?.id ?? '') !== provider) continue
        for (const item of Array.isArray(group.models) ? group.models : []) {
          if (String(item?.id ?? '') === model) chosen = item
        }
      }
      if (!chosen) throw wbError(CODES.INVALID_CONTENT, `模型不在当前 DSH 可路由目录：${provider}/${model}`)
      const effortOf = (prev) => body?.reasoningEffort ?? (prev?.provider === provider && prev?.model === model ? prev?.reasoningEffort : null) ?? chosen?.reasoning?.defaultEffort ?? null
      const routeOf = (selection) => ({ provider: selection.provider, model: selection.model, ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}) })
      const readRoutes = () => {
        let cur = {}
        try { cur = loadPanelSettings(context.paths).settings?.modelRoutes ?? {} } catch { cur = {} }
        return { parent: cur?.parent ?? null, child: cur?.child ?? null, childRoles: { ...(cur?.childRoles && typeof cur.childRoles === 'object' ? cur.childRoles : {}) } }
      }
      const decorate = async (result) => {
        const account = classifyModelAccount(provider, services)
        if (account.kind === 'dsh-account') {
          const balance = await accountBalanceInfo(services?.deepseekAccount ?? null, { version: '2.2.1', locale: 'zh-CN', timezoneOffsetSeconds: 28800 })
          const estimatePeak = Number(body?.estimatePeak)
          const estimateCurrency = String(body?.estimateCurrency ?? '')
          const amount = Number(balance?.balance)
          const currency = String(balance?.currency ?? '')
          let sufficiency
          if (!balance?.ok) sufficiency = { status: 'unavailable', message: `DSH 账号余额不可用：${balance?.error ?? '未登录或查询失败'}` }
          else if (!Number.isFinite(amount)) sufficiency = { status: 'unavailable', message: 'DSH 账号余额数值缺失，不能判断是否足够。' }
          else if (!Number.isFinite(estimatePeak) || estimatePeak <= 0 || !estimateCurrency) sufficiency = { status: 'no-estimate', message: `DSH 账号余额 ${amount.toFixed(2)} ${currency}；尚未有本次运行估算，暂时无法判断是否足以支撑本次运行。` }
          else if (currency.toUpperCase() !== estimateCurrency.toUpperCase()) sufficiency = { status: 'currency-mismatch', message: `DSH 账号余额币种 ${currency || '未知'} 与本次估算币种 ${estimateCurrency} 不一致，无法直接比较。` }
          else if (amount >= estimatePeak) sufficiency = { status: 'sufficient', message: `余额足够：DSH 账号余额 ${amount.toFixed(2)} ${currency} ≥ 本次运行估算上限 ${estimatePeak.toFixed(2)} ${estimateCurrency}。` }
          else sufficiency = { status: 'insufficient', message: `余额可能不足：DSH 账号余额 ${amount.toFixed(2)} ${currency} < 本次运行估算上限 ${estimatePeak.toFixed(2)} ${estimateCurrency}。建议充值或减少单次运行量。` }
          return { ...result, account, balance, sufficiency }
        }
        const profile = resolvePriceProfile({ model, provider })
        const known = profile.priceKnown !== false
        return {
          ...result,
          account,
          price: {
            priceKnown: known,
            model: profile.modelLabel ?? model,
            requestedModel: profile.requestedModel ?? model,
            currency: profile.currency ?? 'CNY',
            officialListPrice: profile.officialListPrice === true,
            routeMatched: profile.routeMatched ?? null,
            source: profile.source ?? null,
            verifiedAt: profile.verifiedAt ?? null,
            profile: known ? { miss: profile.miss, out: profile.out, hit: profile.hit ?? null, currency: profile.currency ?? 'CNY' } : null,
          },
        }
      }
      if (scope === 'default') {
        const defaultService = services?.agentDefaultModel ?? null
        if (typeof defaultService?.saveSelection !== 'function') {
          throw wbError(CODES.AGENT_UNAVAILABLE, '当前 DSH 没有提供模型选择接口（agentDefaultModel.saveSelection）。', {
            hint: '请在 DSH 的模型设置里切换；本插件只提供接口对接，不伪造保存成功。',
          })
        }
        const previous = (() => { try { return defaultService.currentSelection?.() ?? null } catch { return null } })()
        const same = previous?.provider === provider && previous?.model === model
        const reasoningEffort = effortOf(previous)
        const selection = { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) }
        await defaultService.saveSelection(selection)
        // saveSelection 缺 configEditor/fiber.entry 时会静默返回；读回确认，不能把 no-op 报成已保存。
        let saved = null
        try { saved = typeof defaultService.currentSelection === 'function' ? defaultService.currentSelection() : null } catch { saved = null }
        if (!saved || saved.provider !== provider || saved.model !== model) {
          throw wbError(CODES.AGENT_UNAVAILABLE, '默认模型没有保存成功：写入后读回的选择与请求不一致。', {
            hint: '当前宿主可能缺少配置编辑器；请检查 DSH 配置或在 DSH 模型设置里切换。',
          })
        }
        return decorate({ ok: true, scope, selection, changed: !same, source: 'agentDefaultModel.saveSelection', modelRoutes: readRoutes() })
      }
      if (scope === 'parent') {
        const agent = (() => { try { return services?.agents?.get?.(context.sessionId) ?? null } catch { return null } })()
        if (!agent || typeof agent.model?.select !== 'function') {
          throw wbError(CODES.AGENT_UNAVAILABLE, '当前会话没有可用的 Agent 模型切换接口（agent.model.select）。', {
            hint: '请先打开/激活当前会话；父会话模型切换会在下一个模型步骤生效，不改变 DSH 默认模型。',
          })
        }
        const previous = (() => { try { return agent.model.current?.() ?? null } catch { return null } })()
        const same = previous?.provider === provider && previous?.model === model
        const reasoningEffort = effortOf(previous)
        const selection = { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) }
        try { agent.model.select(selection) } catch (error) {
          throw wbError(CODES.AGENT_UNAVAILABLE, `父会话模型切换失败：${error?.message ?? error}`, { hint: '请在 DSH 会话栏切换模型，或稍后重试。' })
        }
        let current = null
        try { current = agent.model.current?.() ?? null } catch { current = null }
        if (!current || current.provider !== provider || current.model !== model) {
          throw wbError(CODES.AGENT_UNAVAILABLE, '父会话模型切换没有生效：读回的选择与请求不一致。', { hint: '父会话切换将在下一个模型步骤生效；请重试或直接在 DSH 会话栏切换。' })
        }
        const routes = readRoutes()
        routes.parent = routeOf(selection)
        try { savePanelSettings(context.paths, { modelRoutes: routes }) } catch { /* 路由持久化失败不否定 DSH 已切换 */ }
        return decorate({ ok: true, scope, selection, changed: !same, source: 'agent.model.select', modelRoutes: routes })
      }
      // scope === 'child'：校验并持久化子代理模型路由；有活动子代理 childId 时顺带调用 subagents.selectModel。
      const routes = readRoutes()
      const previousChild = role ? routes.childRoles[role] ?? null : routes.child ?? null
      const same = previousChild?.provider === provider && previousChild?.model === model
      const reasoningEffort = effortOf(previousChild)
      const selection = { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) }
      if (role) routes.childRoles[role] = routeOf(selection)
      else routes.child = routeOf(selection)
      let liveChild = null
      let liveError = null
      const childId = String(body?.childId ?? '').trim()
      if (childId && services?.subagents && typeof services.subagents.selectModel === 'function') {
        try {
          await services.subagents.selectModel(childId, selection, { kind: 'user' })
          liveChild = childId
        } catch (error) {
          liveError = String(error?.message ?? error)
        }
      }
      try { savePanelSettings(context.paths, { modelRoutes: routes }) } catch (error) {
        throw wbError(CODES.INTERNAL_ERROR, `子代理模型路由保存失败：${error?.message ?? error}`)
      }
      return decorate({ ok: true, scope, role, selection, changed: !same, source: 'modelRoutes.child', modelRoutes: routes, ...(liveChild ? { childId: liveChild } : {}), ...(liveError ? { liveError } : {}) })
    }
    case 'declarations': {
      if (body?.id && body?.decision) {
        const decided = decideDeclaration(context, { id: body.id, decision: body.decision, basis: body.basis ?? '' })
        return { ok: true, ...decided }
      }
      return { ok: true, ...listDeclarations(context, { path: body?.path ?? null }) }
    }
    case 'status': {
      const { paths, db, group, features } = context

      const counts = db ? dao.groupCounts(db, group.gid) : { entries: 0, topEntries: 0, deleted: 0, revisions: 0, relations: 0 }

      const nativeAudit = auditForContext(context)
        maybeRecordNativeAudit(config, context, nativeAudit)
        const latest = latestDelegation(config?.dataDir, context.sessionId ?? null)
        const statusExtras = statusPathsForContext(context)
        return {
        version: bundleVersionOf(config),
        workspace: paths.cwd,
        paths: {
          docs: relativeToWorkspace(paths, context.dirs.docs),
          results: relativeToWorkspace(paths, context.dirs.results),
          logs: relativeToWorkspace(paths, paths.logs),
          repo: relativeToWorkspace(paths, paths.repo),
        },
        group: { gid: group.gid, name: group.name, dir: group.dir ?? '' },
        groups: groupOptionsFor(context),
        counts,
        products: productState(context),
        features,
        featureOrder: FEATURE_ORDER,
        featuresFile: relativeToWorkspace(paths, paths.features),
        nativeAccess: nativeAudit?.available ? nativeAudit : { available: false, reason: nativeAudit?.reason ?? null },
          delegation: latest
          ? {
              runId: latest.runId ?? null,
              requestId: latest.requestId ?? null,
              sessionId: latest.sessionId ?? null,
              status: latest.status ?? null,
              summary: latest.summary ?? null,
              handoffPath: latest.handoffPath ?? null,
                taskPath: latest.taskPath ?? null,
                sourceKind: latest.sourceKind ?? null,
                tier: latest.tier ?? null,
                tierLabel: latest.tierLabel ?? null,
                expertsLabel: latest.expertsLabel ?? '',
                orchestration: latest.orchestration ?? 'message',
                childIds: Array.isArray(latest.childIds) ? latest.childIds : [],
                createdAt: latest.createdAt ?? null,
              canceledAt: latest.canceledAt ?? null,
             }
             : null,
        optimizerLedger: statusExtras.optimizerLedger,
        expertRecovery: (() => { try { const latestRun = latestDelegation(config?.dataDir, context.sessionId); return latestRun?.runId ? readExpertRecovery(context, latestRun.runId) : null } catch { return null } })(),
        releasedGroups: listReleasedGroups(context),
        quickProducts: quickProductsOf(context),
        declarations: listDeclarations(context),
        precheck: precheckWorkspace(context),
        applyRecovery: (() => { try { return listPendingApplyRecovery({ dataDir: config?.dataDir ?? null, cwd: context.cwd, ports: context.ports }) } catch { return [] } })(),
        optimizerSignal: latestOptimizerSignal({ dataDir: config?.dataDir ?? null, cwd: context.cwd }),
      }
    }
    case 'locate': {
      const { paths, group } = context
      // D1（部分收口）：locate 只返回可信上下文自己的绑定，绝不泄露全量 bindings。
      const allBindings = listBindings(config.dataDir)
      const ownBindings = {}
      if (context.sessionId && allBindings[context.sessionId] !== undefined) ownBindings[context.sessionId] = allBindings[context.sessionId]
      return {
        workspace: paths.cwd,
        group: { gid: group.gid, name: group.name },

        candidates: uniqueDirs([config.knownWorkspaces ?? [], rememberedWorkspace(config)?.cwd ?? null, ...candidateWorkspacesFromDisk(config)]),
        bound: context.sessionId ?? null,
        bindings: ownBindings,
      }
    }

    case 'list':

      return invokeTool(context, PANEL_TOOL.list, {
        mode: 'index',
        q: body.q ?? null,
        category: body.category ?? null,
        limit: body.limit ?? 200,
      })

    case 'read': {

      const key = body.sid ?? body.fileName ?? null
      const looksSid = typeof key === 'string' && /^[0-9A-Za-z]{6}$/.test(key)
      return invokeTool(context, PANEL_TOOL.read, {
        sid: looksSid ? key : (body.sid ?? null),
        name: looksSid ? (body.name ?? null) : (body.name ?? key),
        category: body.category ?? null,
        subPath: body.subPath ?? null,
        detail: body.detail ?? 'full',
        maxChars: Number(body.maxChars) > 0 ? Number(body.maxChars) : body.fileName ? 1e9 : 20000,
      })
    }

    case 'write':
      return invokeTool(context, PANEL_TOOL.write, {
        action: body.mode === 'create' ? 'create' : 'update',
        target: body.target ?? { sid: body.sid, name: body.name, category: body.category, subPath: body.subPath },
        markdown: body.markdown,
        mode: body.edit === 'section' ? 'section' : 'replace',
        anchor: body.anchor ?? null,
        baseRev: body.baseRev ?? null,
        reason: body.reason,
        actor: { actor: 'user', sessionId: context.sessionId ?? null, origin: 'refine' },
      })

    case 'delete':
      return invokeTool(context, PANEL_TOOL.delete, {
        sid: body.sid ?? null,
        name: body.name ?? null,
        category: body.category ?? null,
        baseRev: body.baseRev ?? null,
        force: body.force === true,
        hard: body.hard === true,
        reason: body.reason,
        actor: { actor: 'user', sessionId: context.sessionId ?? null },
      })

    case 'export': {
      const outDir = body.outDir ?? relativeToWorkspace(context.paths, context.dirs.results)
      if (body.kind === 'mindmap') return invokeTool(context, PANEL_TOOL.mindmap, { format: body.format ?? 'html', out: outDir })
      if (body.kind === 'graph') return invokeTool(context, PANEL_TOOL.graph, { action: 'export', out: outDir })
      const format = body.format ?? 'html'
      /**
       * 面板「重新生成世界书」一次出两份：**json 先落、html 再落**。
       *
       * 文档（AGENTS §5.5）一直这么写，但代码只出了 html —— 「给外部 AI 一份世界书.json」
       * 在面板上就没有路径，世界书页每次都得现派生。两份都走同一个 core，零额外 token。
       * 返回的仍是 html 的那份回执（面板按钮只关心"成品在哪"）。
       */
      if (format === 'html') {
        await invokeTool(context, PANEL_TOOL.export, { format: 'json', outDir, exclude: body.exclude ?? [] })
      }
      return invokeTool(context, PANEL_TOOL.export, { format, outDir, exclude: body.exclude ?? [] })
    }

    case 'page': {
      const pageId = String(body.pageId ?? '').trim()
      const pageAction = String(body.pageAction ?? 'list').trim()
      if (pageAction === 'list') return { ok: true, pages: enhancementPagesOf(context) }
      if (pageAction === 'audit') return auditEnhancementPages(context)
      if (!pageId) throw wbError(CODES.INVALID_CONTENT, 'page action 需要 pageId。')
      if (pageAction === 'validate') return validatePageDraft(context, pageId, { forFinalize: true })
      if (pageAction === 'finalize') {
        return finalizePageDraft(context, pageId, {
          finalizedBy: 'curator',
          notes: body.notes ?? '面板定稿',
          allowRevision: body.allowRevision === true,
        })
      }
      if (pageAction === 'setTemplate') {
        const paths = pageDraftPaths(context, pageId)
        if (!fsPort.existsSync(paths.file)) throw wbError(CODES.NOT_FOUND, `page draft 不存在：${paths.relFile}`)
        const key = String(body.templateKey ?? '').trim() || null
        if (key && !BOOK_TEMPLATES[key]) throw wbError(CODES.INVALID_CONTENT, `未知模板 key：${key}`)
        const draft = JSON.parse(fsPort.readFileSync(paths.file, 'utf8'))
        draft.template_key = key
        draft.updated_at = new Date().toISOString()
        const tmp = `${paths.file}.tmp-${process.pid}`
        fsPort.writeFileSync(tmp, `${JSON.stringify(draft, null, 2)}\n`, 'utf8')
        fsPort.renameSync(tmp, paths.file)
        return { ok: true, pageId, templateKey: key, draftPath: paths.relFile }
      }
      if (pageAction === 'setVisibility') {
        const paths = pageDraftPaths(context, pageId)
        if (!fsPort.existsSync(paths.file)) throw wbError(CODES.NOT_FOUND, `page draft 不存在：${paths.relFile}`)
        const draft = JSON.parse(fsPort.readFileSync(paths.file, 'utf8'))
        const def = pageProfileDef(context, draft.profile)
        const entryId = String(body.entryId ?? '').trim()
        const visibility = String(body.visibility ?? '').trim()
        if (!def) throw wbError(CODES.INVALID_CONTENT, `page profile 不受支持：${draft.profile}`)
        if (!entryId) throw wbError(CODES.INVALID_CONTENT, 'setVisibility 需要 entryId。')
        if (!def.visibility.includes(visibility)) throw wbError(CODES.INVALID_CONTENT, `visibility 不在 ${draft.profile} 允许范围：${visibility}`)
        const entry = (draft.entries ?? []).find((item) => String(item?.id ?? '') === entryId)
        if (!entry) throw wbError(CODES.NOT_FOUND, `page entry 不存在：${entryId}`)
        entry.visibility = visibility
        draft.updated_at = new Date().toISOString()
        const tmp = `${paths.file}.tmp-${process.pid}`
        fsPort.writeFileSync(tmp, `${JSON.stringify(draft, null, 2)}\n`, 'utf8')
        fsPort.renameSync(tmp, paths.file)
        return { ok: true, pageId, entryId, visibility }
      }
      if (pageAction === 'setEntryContent') {
        const paths = pageDraftPaths(context, pageId)
        if (!fsPort.existsSync(paths.file)) throw wbError(CODES.NOT_FOUND, `page draft 不存在：${paths.relFile}`)
        const draft = JSON.parse(fsPort.readFileSync(paths.file, 'utf8'))
        const entryId = String(body.entryId ?? '').trim()
        const entry = (draft.entries ?? []).find((item) => String(item?.id ?? '') === entryId)
        if (!entry) throw wbError(CODES.NOT_FOUND, `page entry 不存在：${entryId}`)
        const content = String(body.content ?? '').trim()
        if (!content) throw wbError(CODES.INVALID_CONTENT, 'page entry 正文不能为空。')
        entry.content = content
        if (body.title !== undefined) {
          const title = String(body.title ?? '').trim()
          if (!title) throw wbError(CODES.INVALID_CONTENT, 'page entry 标题不能为空。')
          entry.title = title
        }
        draft.updated_at = new Date().toISOString()
        const tmp = `${paths.file}.tmp-${process.pid}`
        fsPort.writeFileSync(tmp, `${JSON.stringify(draft, null, 2)}\n`, 'utf8')
        fsPort.renameSync(tmp, paths.file)
        return { ok: true, pageId, entryId }
      }
      if (pageAction === 'plan') {
        const runId = String(body.runId ?? '').trim()
        if (!runId) throw wbError(CODES.INVALID_CONTENT, 'page plan 需要 runId。')
        return planPageTask({
          dataDir: config?.dataDir ?? null,
          cwd: context.cwd,
          runId,
          pageId,
          profile: body.profile ?? null,
          baseRev: body.baseRev ?? null,
          templateKey: body.templateKey ?? null,
        })
      }
      if (pageAction === 'retryTask') {
        const runId = String(body.runId ?? '').trim()
        if (!runId) throw wbError(CODES.INVALID_CONTENT, 'page retryTask 需要 runId。')
        return retryPageTask({ dataDir: config?.dataDir ?? null, cwd: context.cwd, runId, taskId: body.taskId ?? null })
      }
      if (pageAction === 'requestBuild') {
        const runId = String(body.runId ?? '').trim()
        if (!runId) throw wbError(CODES.INVALID_CONTENT, 'page requestBuild 需要 runId。')
        const agent = services?.agents?.get?.(context.sessionId ?? null) ?? null
        if (!agent || typeof agent.followup !== 'function') {
          return { ok: false, spoken: false, reason: 'no-active-parent-agent' }
        }
        const message = buildWorldbookMessage({
          text: `用户请求启动增强页构建：page_id=${pageId}，runId=${runId}。请由 curator 调用 wb_expert_start({role:"enhancement-page-builder", pageId:"${pageId}", runId:"${runId}"})；builder 只写 page draft，不写基座。`,
          summary: `启动增强页 ${pageId}`,
          runId,
          taskId: 'enhancement-page',
          author: 'plugin',
        })
        agent.followup(message)
        return { ok: true, spoken: true, pageId, runId }
      }
      if (pageAction === 'revisions') return { ok: true, pageId, history: pageRevisionHistory(context, pageId) }
      throw wbError(CODES.INVALID_CONTENT, `未知 page action：${pageAction}`)
    }

    case 'applyPlan': {
      const ledgerPath = String(body.ledgerPath ?? '').trim()
      if (!ledgerPath) throw wbError(CODES.INVALID_CONTENT, 'applyPlan 需要 ledgerPath。')
      return buildApplyPreview({ context, ledgerPath, runId: body.runId ?? null })
    }

    case 'optimizerSignal': {
      const id = String(body.id ?? '').trim()
      if (!id) throw wbError(CODES.INVALID_CONTENT, 'optimizerSignal 需要 signal id。')
      return acknowledgeOptimizerSignal({
        dataDir: config?.dataDir ?? null,
        cwd: context.cwd,
        id,
        status: body.action === 'defer' ? 'deferred' : 'acknowledged',
      })
    }

    case 'applyGrant': {
      const ledgerPath = String(body.ledgerPath ?? '').trim()
      if (!ledgerPath) throw wbError(CODES.INVALID_CONTENT, 'applyGrant 需要 ledgerPath。')
      return createApplyGrantFromLedger({
        context,
        ledgerPath,
        runId: body.runId ?? null,
        sessionId: context.sessionId ?? null,
      })
    }

    case 'applyExecute': {
      const grantId = String(body.grantId ?? '').trim()
      if (!grantId) throw wbError(CODES.INVALID_CONTENT, 'applyExecute 需要 grantId。')
      return executeApplyGrant({ context, grantId, sessionId: context.sessionId ?? null })
    }

    case 'validate':
      return invokeTool(context, PANEL_TOOL.validate, { scope: body.scope ?? 'chapter', sid: body.sid ?? null, name: body.name ?? null, strictness: body.strictness ?? 'normal' })

    case 'migrate': {
      const { migrate } = portOf('migration')
      const lines = []
      let code = 2
      try {

        code = migrate(['--workspace', context.paths.cwd, ...(body.dryRun ? ['--dry-run'] : [])], { log: (line) => lines.push(String(line)) })
      } catch (error) {
        lines.push(`✗ 迁移中断：${error?.message ?? error}`)
        code = 1
      }
      return { ok: code === 0, code, lines, dryRun: Boolean(body.dryRun) }
    }

    case 'catalog':
      return { ok: true, categories: catalogByCategory(), order: CATEGORIES.map((item) => item.id), panelTool: PANEL_TOOL, tools: TOOL_CATALOG.map((entry) => ({ tool: entry.tool, category: entry.category, actions: entry.actions, feature: entry.feature })) }

    case 'features': {
      if (body.patch && typeof body.patch === 'object') {
        const before = readFeatures(context.paths.features).features
        const next = writeFeatures(context.paths.features, body.patch)

        const changed = []
        const rejected = []
        for (const [key, value] of Object.entries(body.patch)) {
          if (!FEATURE_ORDER.includes(key) || typeof value !== 'boolean') {
            rejected.push(key)
            continue
          }
          if (before[key] !== next[key]) changed.push(key)
        }
        return { features: next, changed, rejected, featuresFile: relativeToWorkspace(context.paths, context.paths.features) }
      }
      return { features: readFeatures(context.paths.features).features }
    }

    case 'revisions': {
      const sid = body.sid ?? body.fileName ?? null
      if (body.rev !== undefined && body.rev !== null) {
        return revisionDetail(context, { sid, name: body.name ?? null, category: body.category ?? null, rev: body.rev })
      }
      return revisionHistory(context, { sid, name: body.name ?? null, category: body.category ?? null })
    }

    case 'groups': {
      if (body.bind) {
        if (!context.sessionId) throw wbError(CODES.WORKSPACE_UNRESOLVED, '没有可信会话 id，不能绑定组。')
        const gid = String(body.bind)
        const options = groupOptionsFor(context, { includeArchived: true })
        if (!options.some((row) => row.gid === gid && !row.archived)) {
          throw wbError(CODES.NOT_FOUND, `组 ${gid} 不存在或已归档。`, { data: { options } })
        }
        bindSession(config.dataDir, context.sessionId, gid)
        return { bound: gid, groups: options }
      }

      if (body.create === true || (typeof body.create === 'string' && body.create.trim())) {

        const name = typeof body.create === 'string' ? body.create.trim() : ''
        const created = await invokeTool(context, PANEL_TOOL.groups, { action: 'create', name, dir: body.dir ?? null })
        return { created: created.created, groups: groupOptionsFor(context), note: created.note }
      }

      if (body.rename !== undefined) {
        const gid = String(body.rename)
        const name = String(body.name ?? '').trim()
        if (!gid || !name) throw wbError(CODES.INVALID_CONTENT, '重命名组需要 gid 与 name。')
        const renamed = await invokeTool(context, PANEL_TOOL.groups, { action: 'rename', gid, name })
        return { renamed, groups: groupOptionsFor(context), note: `已重命名为「${name}」。` }
      }

      if (body.archive) {
        const archived = await invokeTool(context, PANEL_TOOL.groups, {
          action: 'archive',
          gid: String(body.archive),

          reason: String(body.reason ?? '').trim() || '面板「删除组」：用户在面板确认归档',
        })
        return {
          archived: archived.archived,
          groups: groupOptionsFor(context),
          archivedGroups: groupOptionsFor(context, { includeArchived: true }),
          note: archived.note,
        }
      }
      if (body.release) {
        const releaseGid = String(body.release)
        if (activeExpertGroupIds().includes(releaseGid)) {
          throw wbError(CODES.EXPERT_UNAVAILABLE, `组 ${releaseGid} 正被专家子代理占用，暂时不能释放。`, {
            hint: '请等待专家完成并释放子代理（optimizer 可用 wb_expert_release 释放）后再释放组。',
            data: { gid: releaseGid, activeGroups: activeExpertGroupIds() },
          })
        }
        const released = releaseGroup({
          context,
          gid: releaseGid,
          reason: String(body.reason ?? '').trim() || '面板「释放组」：保留工作室产物并备份，仓库来源移到默认组',
        })
        return {
          ...released,
          groups: groupOptionsFor(context),
          archivedGroups: groupOptionsFor(context, { includeArchived: true }),
          releasedGroups: listReleasedGroups(context),
          note: '组已释放：仓库来源移到默认组；工作室产物保留原地并已打包备份；可稍后按重建清单恢复。',
        }
      }
      const listed = await invokeTool(context, PANEL_TOOL.groups, { action: 'list' })
      return {
        ...listed,

        groups: groupOptionsFor(context),
        allGroups: listed.groups,
        bound: context.boundGid ?? null,
      }
    }
    case 'adjudicate': {
      const adjudicated = adjudicateLedger({
        cwd: context.cwd,
        ledgerPath: body?.ledgerPath ?? context?.optimizerLedgerPath ?? null,
        decisions: body?.decisions ?? {},
        runId: body?.runId ?? null,
        sessionId: context.sessionId ?? null,
        agents: services.agents ?? null,
        context,
      })
      try {
        const db = pluginDbOf(context).openPluginDb({ dataDir: config?.dataDir, roots: [context.cwd] })
        try {
          for (const decision of Array.isArray(adjudicated?.decisions) ? adjudicated.decisions : []) {
            pluginDbOf(context).recordApproval(db, { kind: 'adjudication', runId: body?.runId ?? null, taskId: decision.id ?? null, decision: decision.option ?? 'unknown', note: decision.note ?? '', decidedBy: 'user' })
          }
          pluginDbOf(context).recordAuditEvent(db, { runId: body?.runId ?? null, sessionId: context.sessionId ?? null, actor: 'user', type: 'adjudication.confirmed', data: { count: adjudicated?.count ?? 0, ledgerPath: adjudicated?.ledgerPath ?? null } })
        } finally { pluginDbOf(context).closePluginDb(db) }
      } catch { /* 审批/审计落库失败不否定用户裁决 */ }
      return adjudicated
    }

    default:
      throw wbError(CODES.INVALID_CONTENT, `未知的面板动作：${action}`, {
        hint: `可用动作：${PANEL_ACTIONS.join(' / ')}。若这是刚更新插件后才有的动作：重启 DSH（或重载插件）让服务端重新加载；面板旧则硬刷新。`,
        data: { actions: PANEL_ACTIONS },
      })
  }
}

function queryOf(request) {
  const url = request?.url ?? request?.request?.url
  if (typeof url !== 'string') return {}
  try {
    return Object.fromEntries(new URL(url, 'http://localhost').searchParams.entries())
  } catch {
    return {}
  }
}

async function handlePanelRequest({ method = 'GET', body = {}, request = null, config, sessions = null, agents = null, hostMonitor = null, services = null, hostBoundSessionId = null } = {}) {
  // DSH 0.4 的 connection.fetch 精确路由只传 Request（无 peer/session）；index.js 显式传 null，面板只能选择存活会话。
  const trustedSessionId = typeof hostBoundSessionId === 'string' && hostBoundSessionId.trim() ? hostBoundSessionId.trim() : null
  const workingDirectory = services?.workingDirectory ?? null

  body = { ...queryOf(request), ...(body && typeof body === 'object' ? body : {}) }
  const verb = String(method || 'GET').toUpperCase()
  const raw = String(body?.action ?? '').trim()
  const warnings = []
  try {

    if (!raw) {

      const resolvedGet = await resolveWorkspace({ body, config, sessions, hostBoundSessionId: trustedSessionId, workingDirectory })
      const getContext = tolerantContext({ cwd: resolvedGet.cwd, body, request, config, trustedSessionId: resolvedGet.sessionId, autoAlign: !resolvedGet.sessionState?.changed, allowUnbound: Boolean(resolvedGet.sessionState?.changed) })
      const getWarnings = []
      if (resolvedGet.warning) getWarnings.push(warn('WORKSPACE_INFERRED', resolvedGet.warning))
      if (resolvedGet.sessionState?.changed) getWarnings.push(warn('SESSION_WORKSPACE_CHANGED', '检测到当前会话的工作区 CWD 已变化：旧组绑定、任务书指纹与清单勾选已释放。'))
      if (resolvedGet.sessionState?.taskbookStale) getWarnings.push(warn('TASKBOOK_CHANGED', '当前会话记录的任务书指纹与磁盘不一致，旧任务书状态已释放；请重新生成任务书。'))
      if (RUNTIME_STATE.lastSubjectError) {
        getWarnings.push(warn('BINDING_UNAVAILABLE', `会话绑定读写失败（${RUNTIME_STATE.lastSubjectError}）：本次按默认组 00 处理，组绑定功能暂不可用。`))
      }
      return {
        status: 200,
        body: {
          ...legacyGetPayload(getContext, config),
          workspaceSource: resolvedGet.source,
          sessionId: resolvedGet.sessionId,
          ...(resolvedGet.sessionState ? { sessionState: resolvedGet.sessionState } : {}),
          viewCandidates: viewCandidatesOf(resolvedGet.cwd, config),
          warnings: getWarnings,
        },
      }
    }

    const pipelineAction = PIPELINE_ALIASES[raw]
    if (pipelineAction) {
      if (verb === 'GET') throw wbError(CODES.INVALID_CONTENT, `${raw} 只能 POST（GET 通道是只读的）。`)
      const resolvedPipe = await resolveWorkspace({ body, config, sessions, hostBoundSessionId: trustedSessionId, workingDirectory })
      const pipeCwd = resolvedPipe.cwd
      if (resolvedPipe.source === 'client-cache') {
        warnings.push(warn('WORKSPACE_FROM_CACHE', '工作区来自面板缓存的 cwd（sessions 服务不可用或会话还没有 cwd）；切会话后需要面板重新取一次。'))
      }
      if (resolvedPipe.warning) warnings.push(warn('WORKSPACE_INFERRED', resolvedPipe.warning))
      if (resolvedPipe.sessionState?.changed) warnings.push(warn('SESSION_WORKSPACE_CHANGED', '检测到当前会话的工作区 CWD 已变化：旧组绑定、任务书指纹与清单勾选已释放。'))
      if (resolvedPipe.sessionState?.taskbookStale) warnings.push(warn('TASKBOOK_CHANGED', '当前会话记录的任务书指纹与磁盘不一致，旧任务书状态已释放；请重新生成任务书。'))
      /**
       * 面板流水线动作的 context **不接收 `body.group` 作为"要操作的组"**（2026-12-04 修）。
       *
       * 客户端 ② 执行区的下拉发的是 `{action:'task', group:'01'}`，含义是"这次任务书的目标组"。
       * 但 buildContext 会把它当成"本请求就在 01 里干活"，而会话还绑在 00 →
       * `assertGroup` 直接抛 `GROUP_FORBIDDEN: 本会话绑定的是组 00，不能访问组 01`，
       * 于是"选别的组执行"永远失败。真正的换绑由 `buildTask()` 自己做（它会 bindSession）。
       */
      const pipeBody =
        (pipelineAction === 'task' || pipelineAction === 'delegate' || pipelineAction === 'delegate_cancel') && body?.group
          ? { ...body, group: null }
          : body
      let pipeContext = buildContext({ cwd: pipeCwd, body: pipeBody, request, config, mode: 'rw', trustedSessionId: resolvedPipe.sessionId, autoAlign: !resolvedPipe.sessionState?.changed, allowUnbound: Boolean(resolvedPipe.sessionState?.changed) })
      let confirmRetargetFrom = null
      if (pipelineAction === 'confirm') {
        const target = (() => {
          try {
            const invPath = fsPort.join(pipeContext.paths.logs, '清单.json')
            if (!invPath || !fsPort.existsSync(invPath)) return null
            const inventory = JSON.parse(fsPort.readFileSync(invPath, 'utf8'))
            if (!Array.isArray(inventory?.entries)) return null
            const selected = Array.isArray(body?.selected) ? new Set(body.selected.map(String)) : null
            const chosen = inventory.entries.filter((entry) => entry && entry.selectable !== false && (selected ? selected.has(String(entry.id)) : entry.checked === true))
            if (chosen.length === 0) return null
            const ownerSets = chosen.map((entry) => {
              const owners = Array.isArray(entry.gids) && entry.gids.length > 0 ? entry.gids : [entry.gid]
              return [...new Set(owners.filter(Boolean).map(String))]
            })
            const owners = new Set(ownerSets.flat())
            if (owners.size !== 1) return null
            const targetGid = [...owners][0]
            if (!targetGid || targetGid === pipeContext.groupId) return null
            if (ownerSets.some((set) => set.includes(String(pipeContext.groupId)))) return null
            if (!pipeContext.sessionId || !config?.dataDir) return null
            return { targetGid, inventoryPath: invPath, inventoryText: fsPort.readFileSync(invPath, 'utf8') }
          } catch {
            return null
          }
        })()
        if (target) {
          const previousGid = pipeContext.groupId
          try {
            bindSession(config.dataDir, pipeContext.sessionId, target.targetGid)
            const targetContext = buildContext({ cwd: pipeCwd, body: { ...pipeBody, group: target.targetGid, sessionId: undefined, cwd: undefined }, request, config, mode: 'rw', trustedSessionId: resolvedPipe.sessionId })
            if (targetContext.groupId !== target.targetGid) throw wbError(CODES.GROUP_FORBIDDEN, `无法切换到目标组 ${target.targetGid}`)
            const targetInventoryPath = fsPort.join(targetContext.paths.logs, '清单.json')
            if (!fsPort.existsSync(targetInventoryPath)) {
              fsPort.mkdirSync(fsPort.dirname(targetInventoryPath), { recursive: true })
              fsPort.writeFileSync(targetInventoryPath, target.inventoryText, 'utf8')
            }
            pipeContext = targetContext
            confirmRetargetFrom = previousGid
          } catch (error) {
            try { bindSession(config.dataDir, pipeContext.sessionId, previousGid) } catch { /* best-effort restore */ }
            throw error
          }
        }
      }
      let scanInput = body
      if (pipelineAction === 'scan') {
        const route = await pricingRouteOfSession({ agents, sessions, sessionId: resolvedPipe.sessionId })
        const bodyModel = typeof body?.model === 'string' && body.model.trim() ? body.model.trim() : null
        const bodyProvider = typeof body?.provider === 'string' && body.provider.trim() ? body.provider.trim() : null
        const hostPair = route.model && route.provider ? { model: route.model, provider: route.provider } : null
        const bodyPair = bodyModel && bodyProvider ? { model: bodyModel, provider: bodyProvider } : null
        const pair = hostPair ?? bodyPair ?? { model: null, provider: null }
        scanInput = { ...(body ?? {}), ...pair }
      }
      const data =
        pipelineAction === 'scan'
          ? scanSources(pipeContext, scanInput)
          : pipelineAction === 'confirm'
            ? (() => {
                try {
                  return confirmSelection(pipeContext, {
                    ...(body ?? {}),
                    freezeManifest: body?.freezeManifest === true || activeExpertGroupIds().includes(String(pipeContext.groupId ?? '')),
                  })
                } catch (error) {
                  if (confirmRetargetFrom) {
                    try { bindSession(config.dataDir, resolvedPipe.sessionId, confirmRetargetFrom) } catch { /* best-effort restore */ }
                  }
                  throw error
                }
              })()
            : pipelineAction === 'task'
            ? buildTask(pipeContext, { ...body, manual: true })
              : pipelineAction === 'delegate'
              ? await delegateStart({ context: pipeContext, body, config, agents, hostMonitor })
                : pipelineAction === 'delegate_cancel'
                  ? delegateCancel({ context: pipeContext, body, config })
                  : pipelineAction === 'import'
                ? await importSources(pipeContext, body)
                : pipelineAction === 'check'
                  ? saveChecked(pipeContext, body)
                  : pipelineAction === 'regroup'
                    ? regroupSources(pipeContext, body)
                    : pipelineAction === 'onboarding'
                      ? saveOnboarding(pipeContext, body)
                  : pipelineAction === 'settings'
                    ? body?.patch && typeof body.patch === 'object'
                      ? { ok: true, ...saveSettingsEverywhere(pipeContext, config, body.patch) }
                      : { ok: true, ...loadPanelSettings(pipeContext.paths) }
                    : pipelineAction === 'progress'
                      ? progressOf(pipeContext)
                      : pipelineStatus(pipeContext)
      // 手动轨道（生成并复制指令）：不立即限制当前会话，先待命；用户把带轨道标记的指令粘贴回来后，
      // Host 在下一条 user/message 上激活本次档位的工具 mask，turn/end 后自动释放（见 host-monitor.armManual）。
      if (pipelineAction === 'task' && data && typeof data === 'object' && data.manualRunId && hostMonitor && typeof hostMonitor.armManual === 'function') {
        try {
          const sid = pipeContext.sessionId ?? resolvedPipe.sessionId ?? null
          const agent = sid && agents && typeof agents.get === 'function' ? agents.get(sid) : null
          if (agent) {
            const armed = hostMonitor.armManual({
              agent,
              sessionId: sid,
              runId: data.manualRunId,
              marker: data.manualRunId,
              mode: data.mode,
              experts: data.experts ?? null,
            })
            if (armed) data.manualArm = { sessionId: armed.sessionId, marker: armed.marker, armedAt: armed.armedAt }
          }
        } catch { /* 手动轨道待命失败不阻断任务书生成 */ }
      }
      if (pipelineAction === 'scan' && data && typeof data === 'object' && data.estimate) {
        try {
          const estimate = data.estimate
          const cost = estimate.cost ?? {}
          const dbEst = pluginDbOf(pipeContext).openPluginDb({ dataDir: config?.dataDir, roots: [pipeContext.cwd] })
          try {
            pluginDbOf(pipeContext).recordCostEstimate(dbEst, {
              runId: null, scenario: 'scan', provider: cost.provider ?? null, model: cost.model ?? null,
              reasoningEffort: cost.reasoningEffort ?? null,
              lowCny: cost.offpeak ?? null, highCny: cost.peak ?? null,
              priceVersion: cost.verifiedAt ?? cost.source ?? null,
              inputs: { counts: estimate.counts ?? null, priceKnown: cost.priceKnown === true, currency: cost.currency ?? null },
            })
          } finally { pluginDbOf(pipeContext).closePluginDb(dbEst) }
        } catch { /* 估算入库失败不阻断扫描 */ }
      }
      if (pipelineAction === 'settings' && body?.writeWorkspaceFile === true && data && data.ok !== false) {
        try {
          const savedSettings = data.settings ?? loadPanelSettings(pipeContext.paths).settings
          const workDir = pipeContext.paths.work ?? pipeContext.paths.logs
          if (!workDir) throw new Error('无法定位工作区目录（paths.work / paths.logs 均缺失）')
          const promptSettingsFile = fsPort.join(workDir, '提示词设置.json')
          const payload = {
            version: 1,
            savedAt: new Date().toISOString(),
            workspace: pipeContext.cwd,
            group: { gid: pipeContext.group.gid, name: pipeContext.group.name },
            prompt: savedSettings.prompt ?? '',
            promptTags: Array.isArray(savedSettings.promptTags) ? savedSettings.promptTags : [],
            defaultPrompt: promptLibrary().defaultPrompt,
            composedPrompt: composePrompt({ prompt: savedSettings.prompt, promptTags: savedSettings.promptTags }).text,
            note: '本文件由世界书面板「提示词 → 保存设置」生成，便于读取本轮保存的提示词；面板设置的权威存储仍是工作区的 settings.json。',
          }
          fsPort.mkdirSync(fsPort.dirname(promptSettingsFile), { recursive: true })
          const tmp = `${promptSettingsFile}.tmp-${process.pid}`
          fsPort.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
          fsPort.renameSync(tmp, promptSettingsFile)
          data.promptSettingsFile = relativeToWorkspace(pipeContext.paths, promptSettingsFile)
        } catch (error) {
          data.promptSettingsFileError = String(error?.message ?? error)
        }
      }
      if (resolvedPipe.sessionState && data && typeof data === 'object') data.sessionState = resolvedPipe.sessionState
      if (pipelineAction === 'settings' && body?.removeWorkspaceFile === true && data && data.ok !== false) {
        try {
          const workDir = pipeContext.paths.work ?? pipeContext.paths.logs
          if (workDir) {
            const promptSettingsFile = fsPort.join(workDir, '提示词设置.json')
            if (fsPort.existsSync(promptSettingsFile)) {
              fsPort.unlinkSync(promptSettingsFile)
              data.promptSettingsFileRemoved = relativeToWorkspace(pipeContext.paths, promptSettingsFile)
            }
          }
        } catch (error) {
          data.promptSettingsFileRemoveError = String(error?.message ?? error)
        }
      }
      if (pipelineAction === 'status' && hostMonitor && typeof hostMonitor.status === 'function') {
        try {
          data.hostMonitor = hostMonitor.status()
        } catch {
          /* 状态附加信息不能拖垮 status */
        }
      }
      if ((pipelineAction === 'status' || pipelineAction === 'progress') && data && typeof data === 'object') {
        try {
          const signal = latestOptimizerSignal({
            dataDir: config?.dataDir ?? null,
            cwd: pipeContext?.paths?.cwd ?? pipeContext?.cwd ?? null,
          })
          if (signal) data.optimizerSignal = signal
        } catch {
          /* 信号读取失败不拖垮 status/progress */
        }
      }
      recordDiagnostic(config, {
        kind: 'pipeline',
        action: raw,
        core: pipelineAction,
        ok: true,
        workspace: pipeCwd,
        workspaceSource: resolvedPipe.source,
        sessionId: resolvedPipe.sessionId,
        group: pipeContext.groupId,
      })
      return {
        status: 200,
        body: {
          ...ok(`panel:${raw}`, { ...data, action: raw, core: pipelineAction, readonly: false, workspaceSource: resolvedPipe.source, sessionId: resolvedPipe.sessionId }, {
            warnings: [...warnings, ...pipeContext.groupWarnings()],
          }),
          workspace: pipeCwd,
          result: { ok: true, ...data },
        },
      }
    }

    const action = coreActionOf(raw)
    if (!action) {
      throw wbError(CODES.INVALID_CONTENT, `未知的面板动作：${raw}`, {
        hint:
          `可用动作：${Object.keys(PIPELINE_ALIASES).join(' / ')} | ${PANEL_ACTIONS.join(' / ')}` +
          '（2.0 的旧动作名也认，见本文件的 LEGACY_TO_CORE 表）。' +
          '**如果这个动作是你刚更新插件后才有的**：面板（client.js）是读盘即新的，而插件服务端是宿主启动时加载的旧代码 —— 重启 DSH（或重载插件）后才会认；反之若面板是旧的，硬刷新一次。',
        data: { actions: [...Object.keys(PIPELINE_ALIASES), ...PANEL_ACTIONS] },
      })
    }
    const readonly = verb === 'GET'
    if (readonly && !READONLY.has(action)) {
      throw wbError(CODES.INVALID_CONTENT, `${raw} 只能 POST（GET 通道是只读的）。`, {
        hint: `GET 只认：${[...READONLY].join(' / ')}。`,
      })
    }

    const resolved = await resolveWorkspace({ body, config, sessions, hostBoundSessionId: trustedSessionId, workingDirectory })
    const cwd = resolved.cwd
    if (resolved.source === 'client-cache') {
      warnings.push(warn('WORKSPACE_FROM_CACHE', '工作区来自面板缓存的 cwd（sessions 服务不可用或会话还没有 cwd）；切会话后需要面板重新取一次。'))
    }
    if (resolved.warning) warnings.push(warn('WORKSPACE_INFERRED', resolved.warning))
    if (resolved.sessionState?.changed) warnings.push(warn('SESSION_WORKSPACE_CHANGED', '检测到当前会话的工作区 CWD 已变化：旧组绑定、任务书指纹与清单勾选已释放。'))
    if (resolved.sessionState?.taskbookStale) warnings.push(warn('TASKBOOK_CHANGED', '当前会话记录的任务书指纹与磁盘不一致，旧任务书状态已释放；请重新生成任务书。'))
    let initCreated = []

    /**
     * 建目录**只能在用户明确要求时发生**（2026-12-04 用户实测报障）。
     *
     * 以前 `status`（面板每次打开/刷新都会发）发现 studio 或 workbench 不在就**顺手建齐**，
     * 于是：用户把 `大肥鱼工作室/` 整个删掉 → 面板一打开，目录已经被偷偷建回来了 →
     * 回执 `ready=true` → 界面显示"工作区就绪"，用户**永远看不到「检查工作区」这个按钮**，
     * 也就没有再对齐工作区的入口。
     *
     * 现在的契约：
     *   · 普通 `status` = **只读体检**：报 `layout.ready` / `layout.missing`，一个字节都不写；
     *   · `status{init:true}`（= 面板的「检查工作区」，以及顶栏「刷新」）= 幂等建齐缺的目录。
     */
    const needsLayout = body?.init === true

    if (needsLayout && !readonly) {
      initCreated = ensureWorkspaceV2({ cwd, repoDir: config.repoDir, studioDir: config.studioDir }).created ?? []
    }

    /**
     * 目录不齐时**不能用 rw 模式开库**：`createContext` 在 rw 下会 openStore（建目录 + 建 .db），
     * 那就等于"只读体检"也把工作室建回来了。这里先用 layoutPaths 探一眼两个根目录，
     * 不齐就走 ro（库不存在就不打开），让普通 status 真正做到一个字节都不写。
     */
    const layoutPreOk = fsPort.existsSync(layoutBase({ cwd, repoDir: config.repoDir, studioDir: config.studioDir }).wb)
    const context = buildContext({ cwd, body, request, config, mode: readonly || !layoutPreOk ? 'ro' : 'rw', trustedSessionId: resolved.sessionId, autoAlign: !resolved.sessionState?.changed, allowUnbound: Boolean(resolved.sessionState?.changed) })
    if (readonly) prepareForRead(context, { level: 'read' })
    const translatedBody = body
    const data = action === 'ai_info'
      ? await aiInfoAction({ context, config, agents, sessions, services, sessionId: resolved.sessionId })
      : await runAction(context, action, translatedBody, config, { ...(services ?? {}), agents: agents ?? services?.agents ?? null })
    if (action === 'status' && hostMonitor && data && typeof data === 'object' && typeof hostMonitor.status === 'function') {
      try {
        data.hostMonitor = hostMonitor.status()
      } catch {
        /* 状态附加信息不能拖垮 status */
      }
    }

    if (initCreated.length) data.created = initCreated.map((file) => relativeToWorkspace(context.paths, file))
    if (action === 'status' && data && typeof data === 'object') {
      const currentSessionState = readPanelSessionState({ config, sessionId: resolved.sessionId, cwd })
      const baseState = currentSessionState ?? resolved.sessionState ?? null
      if (baseState) data.sessionState = {
        ...baseState,
        ...(resolved.sessionState?.changed ? { changed: true, previousCwd: resolved.sessionState.previousCwd } : {}),
        ...(resolved.sessionState?.taskbookStale ? { taskbookStale: resolved.sessionState.taskbookStale } : {}),
      }
    }
    const result = shapeAction(action, data, context, translatedBody)

    if (result && typeof result === 'object') result.workspaceSource = resolved.source
    recordDiagnostic(config, {
      kind: 'action',
      action: raw,
      core: action,
      ok: true,
      workspace: cwd,
      workspaceSource: resolved.source,
      sessionId: resolved.sessionId,
      group: context.groupId,
      phase: result?.phase ?? null,
      ready: result?.ready ?? null,
      created: result?.created?.length ?? 0,
    })
    return {
      status: 200,
      body: {
        ...ok(`panel:${raw}`, { ...data, action: raw, core: action, readonly, workspaceSource: resolved.source, sessionId: resolved.sessionId }, {
          warnings: [...warnings, ...context.groupWarnings()],
        }),
        workspace: cwd,
        result,
      },
    }
  } catch (error) {
    const receipt = toReceipt(`panel:${raw || 'unknown'}`, error)
    const code = error?.code
    recordDiagnostic(config, {
      kind: 'error',
      action: raw || '(snapshot)',
      ok: false,
      code: code ?? 'INTERNAL_ERROR',
      message: receipt.message,
      hint: receipt.hint ?? '',
      data: error?.data ?? null,
    })
    const status = code === CODES.WORKSPACE_UNRESOLVED ? 400 : code === CODES.GROUP_REQUIRED || code === CODES.GROUP_FORBIDDEN ? 403 : 200
    return {
      status,
      body: {
        ...receipt,
        warnings: [...warnings, ...(receipt.warnings ?? [])],

        result: {
          ok: false,
          error: receipt.message,
          code: code ?? 'INTERNAL_ERROR',
          hint: receipt.hint ?? '',
          errors: [receipt.message],
        },
      },
    }
  }
}

function tolerantContext({ cwd, body, request, config, trustedSessionId = null, autoAlign = true, allowUnbound = false }) {
  try {
    return buildContext({ cwd, body, request, config, mode: 'rw', trustedSessionId, autoAlign, allowUnbound })
  } catch (error) {
    if (error?.code === CODES.GROUP_REQUIRED) {
      return buildContext({ cwd, body: { ...body, group: null }, request: {}, config, mode: 'rw', trustedSessionId, autoAlign, allowUnbound })
    }
    throw error
  }
}

export { FEATURE_ORDER, PANEL_ACTIONS, PIPELINE_ALIASES, READONLY, REAL_PHASES, actionCatalog, coreActionOf, decodeSessionDirName, docShape, docsTreeShape, exportShape, fail, featuresShape, groupProductsOf, handlePanelRequest, legacyGetPayload, mindmapTreeOf, openStoreCached, phaseOf, productFilesOf, productsOf, relPath, relativeToWorkspace, statusShape, validateShape, versionOf, worldbookOf }
